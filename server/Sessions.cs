using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.WebUtilities;

internal sealed class Session
{
    public readonly SemaphoreSlim Gate = new(1);
    public readonly string Csrf = Sessions.RandomId();
    public string Authorization = "";
    public string? Refresh;
    public string? Subject;
    public DateTimeOffset Expires = DateTimeOffset.MaxValue;
    public DateTimeOffset RenewAt;
    public volatile bool Invalid;
}

internal sealed class CookieStore<T>(string name, TimeSpan lifetime, int limit, TimeProvider clock) where T : class
{
    private readonly Dictionary<string, (T Value, DateTimeOffset Until)> entries = new();
    private DateTimeOffset nextSweep;

    public T? Read(HttpContext ctx, bool remove = false)
    {
        if (ctx.Request.Cookies[name] is not string id) return null;
        lock (entries)
        {
            if (!entries.TryGetValue(id, out var item)) return null;
            if (remove || item.Until <= clock.GetUtcNow()) entries.Remove(id);
            return item.Until > clock.GetUtcNow() ? item.Value : null;
        }
    }

    public void Issue(HttpContext ctx, T item)
    {
        Read(ctx, remove: true);
        var now = clock.GetUtcNow();
        string id = Sessions.RandomId();
        lock (entries)
        {
            if (now >= nextSweep)
            {
                foreach (var key in entries.Where(e => e.Value.Until <= now).Select(e => e.Key).ToArray())
                    entries.Remove(key);
                nextSweep = now.AddMinutes(1);
            }
            if (entries.Count >= limit) throw new BadHttpRequestException("Session capacity reached", 503);
            entries.Add(id, (item, now + lifetime));
        }
        ctx.Response.Cookies.Append(name, id, Sessions.Cookie(now + lifetime));
    }

    public void Clear(HttpContext ctx)
    {
        Read(ctx, remove: true);
        ctx.Response.Cookies.Delete(name, Sessions.Cookie());
    }
}

internal sealed class Sessions(Settings config, TimeProvider clock, HttpClient http, OidcClient oidc)
{
    private const string Reauth = "__Host-openagent-reauth";
    private readonly CookieStore<Session> sessions = new("__Host-openagent", TimeSpan.FromHours(8), 10000, clock);
    private readonly CookieStore<LoginFlow> flows = new("__Host-openagent-login", TimeSpan.FromMinutes(5), 2000, clock);
    internal static string RandomId() => WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
    internal static CookieOptions Cookie(DateTimeOffset? expires = null) => new()
    {
        Secure = true, HttpOnly = true, SameSite = SameSiteMode.Lax, Path = "/", Expires = expires
    };

    private IResult Describe(Session? session) => Results.Json(new
    {
        mode = config.Basic ? "Basic" : "JwtBearer", authenticated = session != null, csrf = session?.Csrf
    });

    public async Task<IResult> HandleAsync(HttpContext ctx, RouterProxy router)
    {
        var req = ctx.Request;
        var path = req.Path.Value;
        if (req.Path.StartsWithSegments("/api/v1/share")) return await router.ForwardAsync(ctx, null, null);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        if (!config.Basic && path == "/auth/callback" && req.Method == "GET")
            return await CallbackAsync(ctx, timeout.Token);
        if (req.Headers["X-OpenAgent-Request"] != "1" ||
            ((req.Method is not ("GET" or "HEAD") || req.Headers.ContainsKey("Origin")) && req.Headers.Origin != config.Origin))
            return Results.StatusCode(403);

        var session = sessions.Read(ctx);
        if (session?.Invalid == true) session = null;
        if (path == "/auth/session" && req.Method == "GET") return Describe(session);
        if (config.Basic && path == "/auth/login/password" && req.Method == "POST")
            return await PasswordAsync(ctx, timeout.Token);
        if (!config.Basic && path == "/auth/login" && req.Method == "POST")
        {
            var flow = new LoginFlow(RandomId(), RandomId(), RandomId());
            string url = await oidc.BeginAsync(flow, req.Cookies.ContainsKey(Reauth), timeout.Token);
            flows.Issue(ctx, flow);
            return Results.Json(new { url });
        }

        if (session == null || req.Headers["X-CSRF-Token"] != session.Csrf) return Results.Unauthorized();
        string authorization;
        await session.Gate.WaitAsync(ctx.RequestAborted);
        try
        {
            if (session.Invalid || sessions.Read(ctx) != session) return Results.Unauthorized();
            if (path == "/auth/logout" && req.Method == "POST")
            {
                session.Invalid = true;
                sessions.Clear(ctx);
                flows.Clear(ctx);
                string? url = null;
                if (!config.Basic)
                {
                    ctx.Response.Cookies.Append(Reauth, "1", Cookie());
                    try { url = await oidc.LogoutAsync(session, timeout.Token); }
                    catch { /* Local logout succeeds even when the provider is offline. */ }
                }
                return Results.Json(new { url });
            }
            if (session.Refresh != null && clock.GetUtcNow() >= session.RenewAt)
            {
                try { await oidc.ExchangeAsync(session, null, null, timeout.Token); }
                catch { session.Invalid = true; }
            }
            if (session.Invalid || session.Expires <= clock.GetUtcNow() || sessions.Read(ctx) != session)
            {
                sessions.Clear(ctx);
                return Results.Unauthorized();
            }
            authorization = session.Authorization;
        }
        finally { session.Gate.Release(); }
        return await router.ForwardAsync(ctx, session, authorization);
    }

    private async Task<IResult> CallbackAsync(HttpContext ctx, CancellationToken ct)
    {
        var flow = flows.Read(ctx, remove: true);
        flows.Clear(ctx);
        var query = ctx.Request.Query;
        ctx.Response.StatusCode = 303;
        ctx.Response.Headers.Location = "/?loginError=1#/login";
        if (flow == null || query["state"] != flow.State || query["code"].Count != 1 ||
            query.ContainsKey("error") || query.ContainsKey("iss") && query["iss"] != config.Issuer)
            return Results.Empty;
        var session = new Session();
        try { await oidc.ExchangeAsync(session, flow, query["code"], ct); }
        catch { return Results.Empty; }
        sessions.Issue(ctx, session);
        ctx.Response.Cookies.Delete(Reauth, Cookie());
        ctx.Response.Headers.Location = "/#/workspace";
        return Results.Empty;
    }

    private sealed record Credentials(string Username, string Password);

    private async Task<IResult> PasswordAsync(HttpContext ctx, CancellationToken ct)
    {
        if (!ctx.Request.HasJsonContentType()) return Results.StatusCode(415);
        if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limits)
            limits.MaxRequestBodySize = 8192;
        var input = await ctx.Request.ReadFromJsonAsync<Credentials>(ct);
        if (input == null || string.IsNullOrWhiteSpace(input.Username) || input.Username.Contains(':')
            || string.IsNullOrEmpty(input.Password)) return Results.BadRequest();
        string pair = Convert.ToBase64String(Encoding.UTF8.GetBytes(input.Username + ":" + input.Password));
        using var request = new HttpRequestMessage(HttpMethod.Get, config.Router + "/api/v1/agent/me");
        request.Headers.Authorization = new("Basic", pair);
        using var response = await http.SendAsync(request, ct);
        if (!response.IsSuccessStatusCode)
        {
            if (response.Headers.RetryAfter != null) ctx.Response.Headers.RetryAfter = response.Headers.RetryAfter.ToString();
            return Results.StatusCode((int)response.StatusCode >= 400 ? (int)response.StatusCode : 502);
        }
        var identity = await response.Content.ReadFromJsonAsync<JsonElement>(ct);
        if (!identity.GetProperty("isAuthenticated").GetBoolean() || identity.GetProperty("userId").GetString() != input.Username)
            return Results.Unauthorized();
        var session = new Session { Authorization = "Basic " + pair };
        sessions.Issue(ctx, session);
        return Describe(session);
    }
}
