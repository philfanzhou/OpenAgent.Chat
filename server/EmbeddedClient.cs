using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

internal sealed class EmbeddedClient
{
    private const string Prefix = "/internal/embedded/v1/";
    internal required string Scope { get; init; }
    private readonly string endpoint;
    private readonly string issuer;
    private readonly string clientId;
    private readonly AuthenticationHeaderValue basic;
    private readonly Func<HttpClient> create;
    private readonly SemaphoreSlim keyLock = new(1);
    private IList<SecurityKey>? keys;
    private DateTimeOffset loaded;

    internal EmbeddedClient(string endpoint, string issuer, string clientId, string secret, Func<HttpClient> create)
    {
        foreach (string value in new[] { endpoint, issuer })
            if (!Uri.TryCreate(value, UriKind.Absolute, out var url) || url.Scheme != "https"
                || url.UserInfo + url.Fragment + url.Query != "" || url.AbsolutePath != "/")
                throw new InvalidOperationException("A fixed HTTPS identity origin is required.");
        if (string.IsNullOrWhiteSpace(clientId) || string.IsNullOrWhiteSpace(secret))
            throw new InvalidOperationException("Missing confidential client registration.");
        this.endpoint = endpoint.TrimEnd('/');
        this.issuer = issuer;
        this.clientId = clientId;
        this.create = create;
        basic = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes(
            WebUtility.UrlEncode(clientId) + ":" + WebUtility.UrlEncode(secret))));
    }

    internal sealed record Attempt(string Transaction, string Step, string Verifier, string Nonce,
        string CloseSecret, string[] Actions)
    {
        public override string ToString() => nameof(Attempt);
    }

    internal sealed record Tokens(string Access, string Refresh, string Subject, string Sid,
        DateTime Expires, string Name, string Method, string[] Roles)
    {
        public override string ToString() => nameof(Tokens);
    }

    internal static string RandomValue() => WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
    internal static string Hash(string value) => WebEncoders.Base64UrlEncode(SHA256.HashData(Encoding.UTF8.GetBytes(value)));

    private static string Read(JsonElement data, string key) =>
        data.ValueKind == JsonValueKind.Object && data.TryGetProperty(key, out var v)
        && v.ValueKind == JsonValueKind.String && v.GetString() is { Length: > 0 } s
            ? s : throw new InvalidDataException("Unexpected identity response.");

    private async Task<JsonElement> SendAsync(string path, HttpContent content, CancellationToken ct)
    {
        using var http = create();
        using var message = new HttpRequestMessage(HttpMethod.Post, endpoint + path) { Content = content };
        message.Headers.Authorization = basic;
        using var response = await http.SendAsync(message, ct);
        if (response.StatusCode == HttpStatusCode.BadRequest) throw new RejectedException();
        if (path == Prefix + "close" && response.StatusCode == HttpStatusCode.NoContent) return default;
        if (response.StatusCode != HttpStatusCode.OK) throw new HttpRequestException("Identity service unavailable.");
        return await response.Content.ReadFromJsonAsync<JsonElement>(ct);
    }

    internal sealed class RejectedException : Exception;

    internal async Task<Attempt> StartAsync(bool handoff, CancellationToken ct)
    {
        var verifier = RandomValue();
        var nonce = RandomValue();
        var secret = RandomValue();
        var fields = new Dictionary<string, string>
        {
            ["scope"] = Scope, ["nonce"] = nonce,
            ["code_challenge_method"] = "S256", ["code_challenge"] = Hash(verifier),
            ["close_challenge"] = Hash(secret)
        };
        if (handoff) fields.Add("action", "handoff");
        var data = await SendAsync(Prefix + "start", JsonContent.Create(fields), ct);
        return new Attempt(Read(data, "transaction"), Read(data, "step"), verifier, nonce, secret,
            data.GetProperty("actions").Deserialize<string[]>() ?? []);
    }

    internal Task<JsonElement> ContinueAsync(Attempt state, string action, Dictionary<string, string> fields,
        CancellationToken ct)
    {
        if (!state.Actions.Contains(action, StringComparer.Ordinal)) throw new RejectedException();
        fields.Add("transaction", state.Transaction);
        fields.Add("step", state.Step);
        fields.Add("action", action);
        return SendAsync(Prefix + "continue", JsonContent.Create(fields), ct);
    }

    internal async Task CloseAsync(string transaction, string secret, CancellationToken ct) =>
        _ = await SendAsync(Prefix + "close", JsonContent.Create(new { transaction, close_secret = secret }), ct);

    internal async Task<Tokens> ExchangeAsync(Attempt state, JsonElement step, CancellationToken ct)
    {
        if (Read(step, "status") != "authorized" || Read(step, "transaction") != state.Transaction)
            throw new RejectedException();
        var data = await SendAsync(Prefix + "exchange", JsonContent.Create(new
        {
            transaction = state.Transaction, code_verifier = state.Verifier,
            interaction_code = Read(step, "interaction_code")
        }), ct);
        return await ValidateAsync(data, state.Nonce, null, ct);
    }

    internal async Task<Tokens> RefreshAsync(Tokens previous, CancellationToken ct)
    {
        var data = await SendAsync("/oauth2/token", new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "refresh_token", ["refresh_token"] = previous.Refresh
        }), ct);
        return await ValidateAsync(data, null, previous, ct);
    }

    private async Task<IList<SecurityKey>> KeysAsync(string kid, CancellationToken ct)
    {
        await keyLock.WaitAsync(ct);
        try
        {
            var age = DateTimeOffset.UtcNow - loaded;
            if (keys != null && age < TimeSpan.FromMinutes(5)
                && (keys.Any(k => k.KeyId == kid) || age < TimeSpan.FromSeconds(10))) return keys;
            using var http = create();
            var body = await http.GetStringAsync(endpoint + "/.well-known/jwks.json", ct);
            keys = new JsonWebKeySet(body).GetSigningKeys();
            loaded = DateTimeOffset.UtcNow;
            return keys;
        }
        finally { keyLock.Release(); }
    }

    private async Task<JsonWebToken> ValidateJwtAsync(string raw, string type, CancellationToken ct)
    {
        if (raw.Length > 8192 || !raw.Contains('.')) throw new RejectedException();
        var handler = new JsonWebTokenHandler { MapInboundClaims = false };
        if (!handler.CanReadToken(raw) || handler.ReadJsonWebToken(raw).Kid is not { Length: > 0 } kid)
            throw new RejectedException();
        var result = await handler.ValidateTokenAsync(raw, new TokenValidationParameters
        {
            ValidateIssuerSigningKey = true, RequireSignedTokens = true, ValidAlgorithms = [SecurityAlgorithms.RsaSha256],
            IssuerSigningKeys = await KeysAsync(kid, ct), ValidIssuer = issuer, ValidAudience = clientId,
            ValidTypes = [type], ClockSkew = TimeSpan.FromSeconds(15), IgnoreTrailingSlashWhenValidatingAudience = false,
            TryAllIssuerSigningKeys = false
        });
        if (!result.IsValid || result.SecurityToken is not JsonWebToken token
            || !token.Audiences.SequenceEqual([clientId]) || !Guid.TryParse(token.Subject, out _)
            || token.IssuedAt == DateTime.MinValue || token.IssuedAt > DateTime.UtcNow.AddSeconds(15)
            || token.ValidTo <= DateTime.UtcNow || !token.TryGetPayloadValue<string>("sid", out var sid)
            || !Guid.TryParse(sid, out _)) throw new RejectedException();
        return token;
    }

    private async Task<Tokens> ValidateAsync(JsonElement data, string? nonce, Tokens? previous, CancellationToken ct)
    {
        var raw = Read(data, "access_token");
        var access = await ValidateJwtAsync(raw, "at+jwt", ct);
        var identity = await ValidateJwtAsync(Read(data, "id_token"), "JWT", ct);
        string? Claim(JsonWebToken token, string name) =>
            token.TryGetPayloadValue<string>(name, out var value) ? value : null;
        var sid = Claim(access, "sid")!;
        if (Read(data, "token_type") != "Bearer" || Claim(access, "client_id") != clientId
            || identity.Subject != access.Subject || Claim(identity, "sid") != sid || Claim(identity, "nonce") != nonce
            || identity.Claims.Any(c => c.Type == "azp") && Claim(identity, "azp") != clientId || access.Claims.Any(c => c.Type == "act")
            || previous != null && (previous.Subject != access.Subject || previous.Sid != sid))
            throw new RejectedException();
        return new Tokens(raw, Read(data, "refresh_token"), access.Subject, sid, access.ValidTo,
            Claim(identity, "name") ?? Claim(access, "name") ?? access.Subject, Claim(access, "auth_method") ?? "",
            access.Claims.Where(c => c.Type == "role").Select(c => c.Value).ToArray());
    }
}
