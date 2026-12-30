using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;

internal sealed record LoginFlow(string State, string Nonce, string Verifier, string? Context, bool Silent);

internal sealed class TokenEndpointException(string error) : Exception
{
    public string Error { get; } = error;
}

internal sealed class IdentityMismatchException : Exception { }
internal sealed class RoleDeniedException : Exception { }

internal sealed class OidcClient(Settings settings, HttpClient client, TimeProvider clock)
{
    private readonly ConfigurationManager<OpenIdConnectConfiguration>? discovery = settings.Basic ? null :
        new(settings.Issuer.TrimEnd('/') + "/.well-known/openid-configuration",
            new OpenIdConnectConfigurationRetriever(),
            new HttpDocumentRetriever(client) { RequireHttps = settings.Issuer.StartsWith("https:") });
    private string Callback => settings.Origin + "/auth/callback";

    private async Task<OpenIdConnectConfiguration> Metadata(CancellationToken ct)
    {
        var data = await discovery!.GetConfigurationAsync(ct);
        if (data.Issuer != settings.Issuer) throw new InvalidOperationException("Unexpected issuer");
        foreach (string? endpoint in new[] { data.AuthorizationEndpoint, data.TokenEndpoint,
                     data.RevocationEndpoint, data.EndSessionEndpoint })
        {
            if (string.IsNullOrEmpty(endpoint)) continue;
            var url = new Uri(endpoint);
            if (url.Scheme != "https" && !(url.Scheme == "http" && url.IsLoopback && settings.Issuer.StartsWith("http:")))
                throw new InvalidOperationException("Invalid identity endpoint");
        }
        return data;
    }

    public async Task<string> BeginAsync(LoginFlow flow, bool reauthenticate, CancellationToken ct)
    {
        var data = await Metadata(ct);
        var fields = new Dictionary<string, string?>
        {
            ["client_id"] = settings.ClientId, ["redirect_uri"] = Callback, ["response_type"] = "code",
            ["scope"] = settings.Scope, ["state"] = flow.State, ["nonce"] = flow.Nonce,
            ["code_challenge_method"] = "S256",
            ["code_challenge"] = WebEncoders.Base64UrlEncode(SHA256.HashData(Encoding.ASCII.GetBytes(flow.Verifier)))
        };
        if (reauthenticate) fields["prompt"] = "login";
        else if (flow.Silent) fields["prompt"] = "none";
        return QueryHelpers.AddQueryString(data.AuthorizationEndpoint, fields);
    }

    private async Task<HttpResponseMessage> PostAsync(string url, Dictionary<string, string> fields, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, url);
        if (string.IsNullOrEmpty(settings.Secret)) fields["client_id"] = settings.ClientId;
        else
        {
            string pair = WebUtility.UrlEncode(settings.ClientId) + ":" + WebUtility.UrlEncode(settings.Secret);
            request.Headers.Authorization = new("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes(pair)));
        }
        request.Content = new FormUrlEncodedContent(fields);
        return await client.SendAsync(request, ct);
    }

    private async Task<TokenValidationResult> ValidateAsync(string token, OpenIdConnectConfiguration data, bool accessToken)
    {
        var validation = await new JsonWebTokenHandler().ValidateTokenAsync(token,
            new TokenValidationParameters
            {
                ValidIssuer = settings.Issuer, ValidAudience = settings.ClientId,
                IssuerSigningKeys = data.SigningKeys, ClockSkew = TimeSpan.FromSeconds(60),
                ValidTypes = accessToken ? ["at+jwt", "application/at+jwt"] : null,
                ValidAlgorithms = ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512"]
            });
        if (!validation.IsValid)
        {
            if (validation.Exception is SecurityTokenSignatureKeyNotFoundException) discovery!.RequestRefresh();
            throw new IdentityMismatchException();
        }
        return validation;
    }

    public async Task ExchangeAsync(Session session, LoginFlow? flow, string? code, CancellationToken ct)
    {
        OpenIdConnectConfiguration data;
        try { data = await Metadata(ct); }
        catch { throw new TokenEndpointException("discovery"); }
        var fields = flow == null
            ? new Dictionary<string, string> { ["grant_type"] = "refresh_token", ["refresh_token"] = session.Refresh! }
            : new Dictionary<string, string> { ["grant_type"] = "authorization_code", ["code"] = code!,
                ["code_verifier"] = flow.Verifier, ["redirect_uri"] = Callback };
        using var response = await SendTokenAsync(data.TokenEndpoint, fields, ct);
        var result = await response.Content.ReadFromJsonAsync<JsonElement>(ct);
        if (!response.IsSuccessStatusCode)
        {
            if (result.TryGetProperty("error", out var error) && error.GetString() is string reason &&
                reason is "invalid_grant" or "access_denied" or "invalid_client" or "temporarily_unavailable" or "server_error")
                throw new TokenEndpointException(reason);
            throw new InvalidOperationException("Unknown token response");
        }
        string? access = result.GetProperty("access_token").GetString();
        if (string.IsNullOrEmpty(access) || !string.Equals(result.GetProperty("token_type").GetString(),
            "Bearer", StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("Invalid access token");
        if (flow != null || result.TryGetProperty("id_token", out _))
        {
            var validation = await ValidateAsync(result.GetProperty("id_token").GetString()!, data, false);
            var jwt = (JsonWebToken)validation.SecurityToken;
            string? azp = validation.ClaimsIdentity.FindFirst("azp")?.Value;
            if (string.IsNullOrEmpty(jwt.Subject) || !jwt.TryGetPayloadValue<long>("iat", out _)
                || (flow != null && validation.ClaimsIdentity.FindFirst("nonce")?.Value != flow.Nonce)
                || ((azp != null || jwt.Audiences.Count() > 1) && azp != settings.ClientId)
                || (session.Subject != null && jwt.Subject != session.Subject))
                throw new IdentityMismatchException();
            session.Subject = jwt.Subject;
            if (settings.LogoutHint) session.LogoutHint = jwt.EncodedToken;
        }
        var now = clock.GetUtcNow();
        bool known = result.TryGetProperty("expires_in", out var lifetime);
        int seconds = known ? lifetime.GetInt32() : 0;
        if (known && seconds <= 0) throw new InvalidOperationException("Expired access token");
        var expires = known ? now.AddSeconds(seconds) : DateTimeOffset.MaxValue;
        if (settings.RequiredRole is { } role)
        {
            // A refresh can drop access even when the provider omits a new ID token.
            var validation = await ValidateAsync(access, data, true);
            var jwt = (JsonWebToken)validation.SecurityToken;
            if (string.IsNullOrEmpty(jwt.Subject) || jwt.Subject != session.Subject || jwt.ValidTo <= now.UtcDateTime)
                throw new IdentityMismatchException();
            if (!jwt.Claims.Any(c => c.Type == "role" && c.Value == role))
                throw new RoleDeniedException();
            if (jwt.ValidTo < expires.UtcDateTime) expires = jwt.ValidTo;
        }
        var replacement = result.TryGetProperty("refresh_token", out var refresh) ? refresh.GetString() : null;
        if (replacement == "") throw new InvalidOperationException("Empty refresh token");
        if (result.TryGetProperty("refresh_expires_in", out var ttl))
            session.RefreshExpires = ttl.GetInt32() > 0 ? now.AddSeconds(ttl.GetInt32()) : null;
        else if (replacement != null && replacement != session.Refresh)
            session.RefreshExpires = null;
        session.Refresh = replacement ?? session.Refresh;
        session.Expires = expires;
        session.RenewAt = expires == DateTimeOffset.MaxValue ? now.AddMinutes(5)
            : expires.AddSeconds(-Math.Min(60, (expires - now).TotalSeconds / 5));
        session.Authorization = "Bearer " + access;
    }

    private async Task<HttpResponseMessage> SendTokenAsync(string endpoint, Dictionary<string, string> fields, CancellationToken ct)
    {
        try { return await PostAsync(endpoint, fields, ct); }
        catch (HttpRequestException ex) when (ex.HttpRequestError is HttpRequestError.NameResolutionError
            or HttpRequestError.SecureConnectionError || ex.InnerException is System.Net.Sockets.SocketException
            { SocketErrorCode: System.Net.Sockets.SocketError.ConnectionRefused })
        {
            throw new TokenEndpointException("unreachable");
        }
    }

    public async Task<string?> LogoutAsync(Session session, CancellationToken ct)
    {
        var data = await Metadata(ct);
        if (session.Refresh != null && !string.IsNullOrEmpty(data.RevocationEndpoint))
        {
            using var response = await PostAsync(data.RevocationEndpoint,
                new() { ["token"] = session.Refresh, ["token_type_hint"] = "refresh_token" }, ct);
        }
        // A workspace shared with a host application owns only its own grant.
        return (settings.Providers.Length > 0 && session.Context?.StartsWith("active-", StringComparison.Ordinal) == true)
            || string.IsNullOrEmpty(data.EndSessionEndpoint) ? null :
            QueryHelpers.AddQueryString(data.EndSessionEndpoint, new Dictionary<string, string?>
            {
                [settings.LogoutHint ? "id_token_hint" : "client_id"] = settings.LogoutHint ? session.LogoutHint : settings.ClientId,
                ["post_logout_redirect_uri"] = settings.Origin + "/"
            });
    }
}
