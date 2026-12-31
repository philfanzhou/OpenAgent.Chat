using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.WebUtilities;

internal sealed class Session
{
    public readonly SemaphoreSlim Gate = new(1);
    public readonly string Csrf = Sessions.RandomId();
    public string Authorization = "";
    public Guid Grant;
    public Handoff.Binding? Link;
    public EmbeddedClient.Tokens? Tokens;
    public string? Tenant;
    public string? Refresh;
    public string? Subject;
    public string? LogoutHint;
    public string? Context;
    public DateTimeOffset Expires = DateTimeOffset.MaxValue;
    public DateTimeOffset RenewAt;
    public DateTimeOffset? RefreshExpires;
    public DateTimeOffset RetryAt;
    public bool InvalidClient;
    public long Version;
}

internal sealed class CookieStore<T>(string name, TimeSpan lifetime, int limit, TimeProvider clock, bool replaceOldest = false, Action<T>? removed = null) where T : class
{
    private readonly Dictionary<string, (T Value, DateTimeOffset Until)> entries = new();
    public void Sweep()
    {
        lock (entries)
        {
            var now = clock.GetUtcNow();
            foreach (var key in entries.Where(e => e.Value.Until <= now).Select(e => e.Key).ToArray())
                if (entries.Remove(key, out var entry)) removed?.Invoke(entry.Value);
        }
    }

    // Keep the opaque id stable for concurrent tabs. A late response cannot recreate a cleared entry.
    public void Touch(HttpContext ctx, T value)
    {
        if (ctx.Request.Cookies[name] is not string id) return;
        lock (entries)
        {
            var now = clock.GetUtcNow();
            if (!entries.TryGetValue(id, out var entry) || entry.Value != value || entry.Until <= now) return;
            entries[id] = (value, now + lifetime);
            ctx.Response.Cookies.Append(name, id, Sessions.Cookie(now + lifetime));
        }
    }

    public T? Read(HttpContext ctx, bool remove = false)
    {
        if (ctx.Request.Cookies[name] is not string id) return null;
        lock (entries)
        {
            if (!entries.TryGetValue(id, out var item)) return null;
            bool expired = item.Until <= clock.GetUtcNow();
            if (remove || expired)
            {
                entries.Remove(id);
                removed?.Invoke(item.Value);
            }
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
            if (entries.Count >= limit) Sweep();
            if (entries.Count >= limit)
            {
                // Pending logins have a fixed lifetime. Only they may displace an older attempt.
                if (!replaceOldest) throw new BadHttpRequestException("Session capacity reached", 503);
                entries.Remove(entries.MinBy(pair => pair.Value.Until).Key);
            }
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

internal sealed partial class Sessions(Settings config, TimeProvider clock, HttpClient http, OidcClient oidc, InlineGrants? grants = null)
{
    private const string Reauth = "__Host-openagent-reauth";
    private readonly CookieStore<Session> sessions = new("__Host-openagent", TimeSpan.FromHours(8), 10000, clock,
        removed: session => grants?.Release(session.Grant));
    private readonly CookieStore<LoginFlow> flows = new("__Host-openagent-login", TimeSpan.FromMinutes(5), config.LoginFlowCapacity, clock, replaceOldest: true);
    internal void Sweep()
    {
        sessions.Sweep();
        flows.Sweep();
        attempts.Sweep();
    }

    internal static string RandomId() => WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
    internal static CookieOptions Cookie(DateTimeOffset? expires = null) => new()
    {
        Secure = true, HttpOnly = true, SameSite = SameSiteMode.Lax, Path = "/", Expires = expires
    };

    // Optional same-origin invalidation marker. Never use its value to identify a user.
    private string? Generation(HttpRequest req) => config.AutoLogin ? req.Cookies["__Host-browser-context"] : null;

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
        if (!config.Basic && !config.Inline && path == "/auth/callback" && req.Method == "GET")
            return await CallbackAsync(ctx, timeout.Token);
        if (req.Headers["X-OpenAgent-Request"] != "1" ||
            ((req.Method is not ("GET" or "HEAD") || req.Headers.ContainsKey("Origin")) && req.Headers.Origin != config.Origin))
            return Results.StatusCode(403);

        var session = sessions.Read(ctx);
        if (session?.Link is { } link && path != "/auth/logout")
        {
            var source = grants!.Sso!;
            if (!await source.ActiveAsync(req, link, session.Subject, timeout.Token))
            {
                // Evict even if an older cookie pair is replayed after a source logout.
                sessions.Read(ctx, remove: true);
                session = null;
            }
        }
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
            if (session != null)
            {
                await session.Gate.WaitAsync(ctx.RequestAborted);
                var current = session;
                try
                {
                    if (sessions.Read(ctx) != current || (current.Expires <= clock.GetUtcNow() &&
                        (current.Refresh == null || current.RefreshExpires <= clock.GetUtcNow())))
                        session = null;
                }
                finally { current.Gate.Release(); }
            }
            if (config.Inline)
            {
                if (session == null) sessions.Read(ctx, remove: true);
                return InlineDescription(session, session == null && CanHandoff(req));
            }
            if (!config.AutoLogin) return Describe(session);
            return Results.Json(new
            {
                mode = "JwtBearer", authenticated = session != null, csrf = session?.Csrf,
                autoLogin = !blocked, monitorSession = true
            });
        }
        if (config.Inline && req.Method == "POST" && req.Path.StartsWithSegments("/auth/inline"))
            return session == null ? await InlineAsync(ctx, timeout.Token) : Results.Conflict();
        if (config.Basic && path == "/auth/login/password" && req.Method == "POST")
            return await PasswordAsync(ctx, timeout.Token);
        if (!config.Basic && !config.Inline && path == "/auth/login" && req.Method == "POST")
        {
            var silent = req.Query["silent"] == "1";
            if (silent && (!config.AutoLogin || blocked)) return Results.StatusCode(403);
            var flow = new LoginFlow(RandomId(), RandomId(), RandomId(), generation, silent);
            string url = await oidc.BeginAsync(flow, blocked, timeout.Token);
            flows.Issue(ctx, flow);
            return Results.Json(new { url });
        }

        if (session == null || req.Headers["X-CSRF-Token"] != session.Csrf) return Results.Unauthorized();
        if (path == "/auth/logout" && req.Method == "POST")
        {
            // Close admission before waiting for any in-flight rotation. Revoke its latest result.
            sessions.Clear(ctx);
            flows.Clear(ctx);
            string? url = null;
            if (!config.Basic)
            {
                ctx.Response.Cookies.Append(Reauth, grants?.Sso?.Site(req) ?? generation ?? "1", Cookie());
                await session.Gate.WaitAsync();
                try
                {
                    using var revoke = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                    if (grants != null) await grants.CloseAsync(session.Grant, revoke.Token);
                    else url = await oidc.LogoutAsync(session, revoke.Token);
                }
                catch { /* Local logout succeeds even when the provider is offline. */ }
                finally { session.Gate.Release(); }
            }
            return Results.Json(new { url });
        }

        bool activity = req.Path.StartsWithSegments("/api/v1") && req.Headers["X-OpenAgent-Background"] != "1";
        string authorization;
        long version;
        await session.Gate.WaitAsync(ctx.RequestAborted);
        try
        {
            if (sessions.Read(ctx) != session) return Results.Unauthorized();
            if (activity && session.Refresh != null && clock.GetUtcNow() >= session.RenewAt)
            {
                var failure = await RenewAsync(ctx, session);
                if (failure != null) return failure;
            }
            if (sessions.Read(ctx) != session) return Results.Unauthorized();
            if (session.Expires <= clock.GetUtcNow())
            {
                if (!activity && session.Refresh != null) return Results.StatusCode(503);
                sessions.Read(ctx, remove: true);
                return Results.Unauthorized();
            }
            authorization = session.Authorization;
            version = session.Version;
        }
        finally { session.Gate.Release(); }
        if (activity)
        {
            ctx.Response.OnStarting(() =>
            {
                if (ctx.Response.StatusCode is >= 200 and < 300) sessions.Touch(ctx, session);
                return Task.CompletedTask;
            });
        }
        // A late 401 for an older access token must not remove a renewed session.
        async Task<bool> InvalidateAsync()
        {
            await session.Gate.WaitAsync(CancellationToken.None);
            try
            {
                if (session.Version != version) return false;
                sessions.Read(ctx, remove: true);
                return true;
            }
            finally { session.Gate.Release(); }
        }
        return await router.ForwardAsync(ctx, authorization, InvalidateAsync);
    }

    // Called only while holding this session's gate. Client cancellation must not lose a rotated token.
    private async Task<IResult?> RenewAsync(HttpContext ctx, Session session)
    {
        var now = clock.GetUtcNow();
        if (session.RefreshExpires <= now)
        {
            session.Refresh = null;
            return null;
        }
        if (now >= session.RetryAt)
        {
            session.InvalidClient = false;
            using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            try
            {
                if (session.Tokens != null)
                {
                    try
                    {
                        var tokens = await grants!.Client.RefreshAsync(session.Tokens, deadline.Token);
                        await AdmitAsync(session, tokens, deadline.Token);
                    }
                    catch
                    {
                        sessions.Read(ctx, remove: true);
                        return Results.Unauthorized();
                    }
                }
                else await oidc.ExchangeAsync(session, null, null, deadline.Token);
                session.Version++;
                return null;
            }
            catch (TokenEndpointException ex) when (ex.Error is "invalid_grant" or "access_denied")
            {
                sessions.Read(ctx, remove: true);
                return Results.Unauthorized();
            }
            catch (TokenEndpointException ex) when (ex.Error == "invalid_client")
            {
                session.InvalidClient = true;
                session.RetryAt = now.AddSeconds(30);
                return Results.Json(new { title = "身份提供方拒绝了客户端配置，请联系管理员。" }, statusCode: 503);
            }
            catch (TokenEndpointException)
            {
                session.RetryAt = now.AddSeconds(5);
            }
            catch (Exception ex) when (ex is IdentityMismatchException or RoleDeniedException)
            {
                sessions.Read(ctx, remove: true);
                return Results.Unauthorized();
            }
            catch
            {
                // The issuer may already have consumed this credential. Never replay it.
                session.Refresh = null;
                return null;
            }
        }
        if (!session.InvalidClient && session.Expires > clock.GetUtcNow()) return null;
        ctx.Response.Headers.RetryAfter = "5";
        return Results.Json(new { title = "登录服务暂时不可用，请稍后重试。" }, statusCode: 503);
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
        catch (RoleDeniedException)
        {
            sessions.Clear(ctx);
            // Force account selection on the next attempt, including after silent SSO.
            ctx.Response.Cookies.Append(Reauth, flow.Context ?? "1", Cookie());
            ctx.Response.Headers.Location = "/?loginError=denied#/login";
            return Results.Empty;
        }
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

internal sealed class SessionCleanup(Sessions sessions) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        while (await timer.WaitForNextTickAsync(stoppingToken)) sessions.Sweep();
    }
}
