using System.Net;
using System.Security.Cryptography;
using System.Text.Json;

// Optional, same-origin session sources. Only digests travel to the configured private endpoint.
internal sealed class Handoff
{
    internal sealed class Source
    {
        internal required Uri Endpoint { get; init; }
        internal required string Cookie { get; init; }
        internal required byte[] Key { get; init; }
    }

    internal sealed record Binding(Source Source, string Browser, string Site)
    {
        public override string ToString() => nameof(Binding);
    }

    internal sealed record Approval(string? Ticket, string Subject)
    {
        public override string ToString() => nameof(Approval);
    }

    private readonly Source[] sources;
    private readonly string siteCookie;
    private readonly string clientId;
    private readonly IHttpClientFactory factory;

    internal Handoff(IConfiguration env, string clientId, IHttpClientFactory factory)
    {
        this.clientId = clientId;
        this.factory = factory;
        siteCookie = CookieName(env["OPENAGENT_CHAT_SSO_SITE_COOKIE"]);
        sources = env.GetSection("OPENAGENT_CHAT_SSO_SOURCES").GetChildren().Select(s =>
        {
            var key = Convert.FromBase64String(s["KEY"] ?? "");
            if (key.Length != 32 || !Uri.TryCreate(s["ENDPOINT"], UriKind.Absolute, out var url)
                || url.Scheme != "https" || url.UserInfo + url.Fragment + url.Query != "")
                throw new InvalidOperationException("SSO sources require private HTTPS endpoints and 32-byte keys.");
            return new Source { Endpoint = url, Cookie = CookieName(s["COOKIE"]), Key = key };
        }).ToArray();
        if (sources.Length is < 1 or > 8 || sources.Select(s => s.Cookie).Append(siteCookie).Distinct().Count() != sources.Length + 1
            || sources.Select(s => Convert.ToBase64String(s.Key)).Distinct().Count() != sources.Length)
            throw new InvalidOperationException("Configure distinct SSO source cookies and keys.");
    }

    private static string CookieName(string? name) =>
        name is { Length: > 7 } && name.StartsWith("__Host-", StringComparison.Ordinal)
            ? name : throw new InvalidOperationException("SSO requires host-only secure cookies.");

    private static string? Digest(HttpRequest req, string name) =>
        req.Cookies[name] is { Length: 43 } value && value.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_')
            ? EmbeddedClient.Hash(value) : null;

    internal string? Site(HttpRequest req) => Digest(req, siteCookie);

    internal IEnumerable<Binding> Candidates(HttpRequest req)
    {
        if (Site(req) is not string site) yield break;
        foreach (var source in sources)
            if (Digest(req, source.Cookie) is string browser) yield return new Binding(source, browser, site);
    }

    internal async Task<bool> ActiveAsync(HttpRequest request, Binding binding, string? subject, CancellationToken ct)
    {
        if (subject == null || !Candidates(request).Contains(binding)) return false;
        try { return (await AskAsync(binding, null, ct))?.Subject == subject; }
        catch (Exception e) when (e is HttpRequestException or OperationCanceledException or JsonException or InvalidDataException)
        {
            // Fail closed for this linked session without taking down independent sign-in.
            return false;
        }
    }

    internal async Task<Approval?> AskAsync(Binding binding, string? reference, CancellationToken ct)
    {
        var source = binding.Source;
        var bytes = JsonSerializer.SerializeToUtf8Bytes(new
        {
            target = clientId, browser = binding.Browser, site = binding.Site,
            reference, time = DateTimeOffset.UtcNow.ToUnixTimeSeconds()
        });
        using var request = new HttpRequestMessage(HttpMethod.Post, source.Endpoint);
        request.Content = new ByteArrayContent(bytes);
        request.Content.Headers.ContentType = new("application/json");
        request.Headers.Add("X-SSO-Proof", Convert.ToBase64String(HMACSHA256.HashData(source.Key, bytes)));
        using var http = factory.CreateClient("identity");
        http.MaxResponseContentBufferSize = 4096;
        using var response = await http.SendAsync(request, ct);
        if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden) return null;
        if (response.StatusCode != HttpStatusCode.OK) throw new HttpRequestException("SSO source unavailable.");
        var result = await response.Content.ReadFromJsonAsync<Approval>(ct);
        if (result == null || !Guid.TryParse(result.Subject, out _) ||
            (reference == null ? result.Ticket != null : result.Ticket?.Length != 43))
            throw new InvalidDataException("Invalid SSO approval.");
        return result;
    }
}
