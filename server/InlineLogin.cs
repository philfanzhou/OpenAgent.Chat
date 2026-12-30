using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;

internal sealed partial class Sessions
{
    private sealed record Attempt(string Proof, EmbeddedClient.Attempt State);
    private sealed record Step(string Action, string? Username, string? Password, string? Phone, string? Otp);
    private readonly CookieStore<Attempt> attempts = new("__Host-openagent-attempt", TimeSpan.FromMinutes(5),
        config.LoginFlowCapacity, clock, replaceOldest: true);

    private static IResult InlineDescription(Session? session) => Results.Json(new
    {
        mode = "JwtBearer", loginMode = "Inline", authenticated = session != null, csrf = session?.Csrf,
        autoLogin = false, monitorSession = true
    });

    private IResult Challenge(HttpContext ctx, EmbeddedClient.Attempt state)
    {
        string[] actions = state.Actions.Where(a => a is "password" or "send_sms" or "verify_sms").ToArray();
        if (actions.Length == 0) return Results.StatusCode(503);
        var attempt = new Attempt(RandomId(), state);
        attempts.Issue(ctx, attempt);
        return Results.Json(new { proof = attempt.Proof, actions });
    }

    private async Task<IResult> InlineAsync(HttpContext ctx, CancellationToken ct)
    {
        var client = grants!.Client;
        var req = ctx.Request;
        if (req.Path == "/auth/inline/start")
            return Challenge(ctx, await client.StartAsync(false, ct));
        if (req.Path != "/auth/inline/cancel" && req.Path != "/auth/inline/continue") return Results.NotFound();
        var attempt = attempts.Read(ctx);
        if (attempt == null || req.Headers["X-OpenAgent-Attempt"] != attempt.Proof ||
            attempts.Read(ctx, remove: true) != attempt) return Results.StatusCode(403);
        var state = attempt.State;
        if (req.Path == "/auth/inline/cancel")
        {
            await client.CloseAsync(state.Transaction, state.CloseSecret, ct);
            return Results.NoContent();
        }
        if (!req.HasJsonContentType()) return Results.StatusCode(415);
        if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limits)
            limits.MaxRequestBodySize = 8192;
        Step? step;
        try { step = await req.ReadFromJsonAsync<Step>(ct); }
        catch (JsonException) { return Results.BadRequest(); }
        if (step == null) return Results.BadRequest();
        try
        {
            Dictionary<string, string> fields = step.Action switch
            {
                "password" when step.Username != null && step.Password != null =>
                    new() { ["username"] = step.Username, ["password"] = step.Password },
                "send_sms" when step.Phone != null => new() { ["phone"] = step.Phone },
                "verify_sms" when step.Otp != null => new() { ["otp"] = step.Otp },
                _ => throw new EmbeddedClient.RejectedException()
            };
            var next = await client.ContinueAsync(state, step.Action, fields, ct);
            if (next.GetProperty("status").GetString() == "challenge")
                return Challenge(ctx, state with
                {
                    Step = next.GetProperty("step").GetString() ?? throw new EmbeddedClient.RejectedException(),
                    Actions = next.GetProperty("actions").Deserialize<string[]>() ?? []
                });
            var session = new Session { Grant = grants.Reserve(state) };
            try
            {
                await AdmitAsync(session, await client.ExchangeAsync(state, next, ct), ct);
                ct.ThrowIfCancellationRequested();
                ctx.RequestAborted.ThrowIfCancellationRequested();
                sessions.Issue(ctx, session);
                return InlineDescription(session);
            }
            catch
            {
                grants.Release(session.Grant);
                await grants.CloseAsync(session.Grant, CancellationToken.None);
                throw;
            }
        }
        catch (EmbeddedClient.RejectedException) { return Results.Unauthorized(); }
        catch (RoleDeniedException) { return Results.StatusCode(403); }
    }

    private async Task AdmitAsync(Session session, EmbeddedClient.Tokens tokens, CancellationToken ct)
    {
        if (config.RequiredRole is { } role && !tokens.Roles.Contains(role)) throw new RoleDeniedException();
        using var request = new HttpRequestMessage(HttpMethod.Get, config.Router + "/api/v1/agent/me");
        request.Headers.Authorization = new("Bearer", tokens.Access);
        using var response = await http.SendAsync(request, ct);
        if (response.StatusCode is System.Net.HttpStatusCode.Forbidden or System.Net.HttpStatusCode.Unauthorized)
            throw new RoleDeniedException();
        response.EnsureSuccessStatusCode();
        var identity = await response.Content.ReadFromJsonAsync<BasicIdentity>(ct);
        if (identity is not { IsAuthenticated: true } || identity.UserId != tokens.Subject ||
            string.IsNullOrWhiteSpace(identity.TenantId) || session.Tenant != null && session.Tenant != identity.TenantId)
            throw new RoleDeniedException();
        session.Tokens = tokens;
        session.Tenant = identity.TenantId;
        session.Subject = tokens.Subject;
        session.Authorization = "Bearer " + tokens.Access;
        session.Refresh = tokens.Refresh;
        session.Expires = tokens.Expires;
        session.RenewAt = session.Expires.AddSeconds(-30);
    }
}
