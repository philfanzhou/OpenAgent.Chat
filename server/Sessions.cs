using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.WebUtilities;

internal sealed class Session
{
    public readonly SemaphoreSlim Gate = new(1);
    public readonly string Csrf = Sessions.RandomId();
    public string Authorization = "";
    public string? Refresh;
    public string? Subject;
    public string? LogoutHint;
    public string? Context;
    public DateTimeOffset Expires = DateTimeOffset.MaxValue;
    public DateTimeOffset RenewAt;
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
            bool expired = item.Until <= clock.GetUtcNow();
            if (remove || expired) entries.Remove(id);
            return expired ? null : item.Value;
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

    public T? Clear(HttpContext ctx)
    {
        ctx.Response.Cookies.Delete(name, Sessions.Cookie());
        return Read(ctx, remove: true);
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

    // Optional same-origin invalidation marker. Never use its value to identify a user.
    private string? Generation(HttpRequest req) => config.AutoLogin || config.Providers.Length > 0 ? req.Cookies["__Host-browser-context"] : null;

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
        var generation = Generation(req);
        if (session != null && session.Context != generation)
        {
            sessions.Clear(ctx);
            session = null;
        }
        var active = generation?.StartsWith("active-", StringComparison.Ordinal) == true;
        var signedOut = req.Cookies.TryGetValue(Reauth, out var last) && (!active || generation == last);
        var blocked = signedOut || (generation != null && !active);
        if (path == "/auth/session" && req.Method == "GET")
        {
            if (config.Providers.Length > 0 && session?.Subject != null && active)
                return Results.Json(new
                {
                    mode = "JwtBearer", authenticated = true, csrf = session.Csrf,
                    autoLogin = config.AutoLogin && !blocked, monitorSession = true,
                    contextProviders = config.Providers.Length
                });
            if (!config.AutoLogin) return Describe(session);
            return Results.Json(new
            {
                mode = "JwtBearer", authenticated = session != null, csrf = session?.Csrf,
                autoLogin = !blocked, monitorSession = true
            });
        }
        if (config.Basic && path == "/auth/login/password" && req.Method == "POST")
            return await PasswordAsync(ctx, timeout.Token);
        if (!config.Basic && path == "/auth/login" && req.Method == "POST")
        {
            var silent = req.Query["silent"] == "1";
            if (silent && (!config.AutoLogin || blocked)) return Results.StatusCode(403);
            var flow = new LoginFlow(RandomId(), RandomId(), RandomId(), generation, silent);
            string url = await oidc.BeginAsync(flow, blocked, timeout.Token);
            flows.Issue(ctx, flow);
            return Results.Json(new { url });
        }

        if (session == null || req.Headers["X-CSRF-Token"] != session.Csrf) return Results.Unauthorized();
        string authorization;
        await session.Gate.WaitAsync(ctx.RequestAborted);
        try
        {
            if (sessions.Read(ctx) != session) return Results.Unauthorized();
            if (path == "/auth/logout" && req.Method == "POST")
            {
                sessions.Clear(ctx);
                flows.Clear(ctx);
                string? url = null;
                if (!config.Basic)
                {
                    ctx.Response.Cookies.Append(Reauth, generation ?? "1", Cookie());
                    try { url = await oidc.LogoutAsync(session, timeout.Token); }
                    catch { /* Local logout succeeds even when the provider is offline. */ }
                }
                return Results.Json(new { url });
            }
            if (session.Refresh != null && clock.GetUtcNow() >= session.RenewAt)
            {
                try { await oidc.ExchangeAsync(session, null, null, timeout.Token); }
                catch
                {
                    sessions.Clear(ctx);
                    return Results.Unauthorized();
                }
            }
            if (session.Expires <= clock.GetUtcNow() || sessions.Read(ctx) != session)
            {
                sessions.Clear(ctx);
                return Results.Unauthorized();
            }
            authorization = session.Authorization;
        }
        finally { session.Gate.Release(); }
        if (req.Path.StartsWithSegments("/api/v1/contexts"))
            return await ContextProxy.ForwardAsync(ctx, config, session, http);
        // A late 401 for an older access token must not remove a renewed session.
        async Task<bool> InvalidateAsync()
        {
            await session.Gate.WaitAsync(CancellationToken.None);
            try
            {
                if (session.Authorization != authorization) return false;
                sessions.Read(ctx, remove: true);
                return true;
            }
            finally { session.Gate.Release(); }
        }
        return await router.ForwardAsync(ctx, authorization, InvalidateAsync);
    }

    private async Task<IResult> CallbackAsync(HttpContext ctx, CancellationToken ct)
    {
        var flow = flows.Clear(ctx);
        var query = ctx.Request.Query;
        ctx.Response.StatusCode = 303;
        ctx.Response.Headers.Location = "/?loginError=1#/login";
        if (flow?.Silent == true) ctx.Response.Headers.Location = "/?silentDone=1#/login";
        if (flow == null || flow.Context != Generation(ctx.Request) || query["state"].Count != 1 || query["state"] != flow.State || query["code"].Count != 1 ||
            query.ContainsKey("error") || (config.RequireIssuer || query.ContainsKey("iss"))
                && (query["iss"].Count != 1 || query["iss"] != config.Issuer))
            return Results.Empty;
        var session = new Session { Context = flow.Context };
        try { await oidc.ExchangeAsync(session, flow, query["code"], ct); }
        catch { return Results.Empty; }
        sessions.Issue(ctx, session);
        ctx.Response.Cookies.Delete(Reauth, Cookie());
        ctx.Response.Headers.Location = "/#/workspace";
        return Results.Empty;
    }

    private sealed record Credentials(string Username, string Password);
    // Return only the workspace identity, never the upstream claims or credentials.
    private sealed record BasicIdentity(bool IsAuthenticated, string UserId, string? Username,
        string? Email, string? TenantId, string[] Roles, string[] Groups, string[] Audience, bool CanManageAgentRoles,
        bool CanManageSettings, string? InitialAdministrator);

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
        var identity = await response.Content.ReadFromJsonAsync<BasicIdentity>(ct);
        if (identity is not { IsAuthenticated: true } || identity.UserId != input.Username)
            return Results.Unauthorized();
        var session = new Session { Authorization = "Basic " + pair };
        sessions.Issue(ctx, session);
        return Results.Json(new { mode = "Basic", authenticated = true, csrf = session.Csrf, user = identity });
    }
}
