using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;

internal sealed partial class Sessions
{
    private sealed record Attempt(string Proof, EmbeddedClient.Attempt State);
    private sealed record Step(string Action, string? Username, string? Password, string? Phone, string? Otp);
    private readonly CookieStore<Attempt> attempts = new("__Host-openagent-attempt", TimeSpan.FromMinutes(5),
        config.LoginFlowCapacity, clock, replaceOldest: true);

    private static IResult InlineDescription(Session? session, bool available = false) => Results.Json(new
    {
        mode = "JwtBearer", loginMode = "Inline", authenticated = session != null, csrf = session?.Csrf,
        autoLogin = false, monitorSession = true, handoff = available, linked = session?.Link != null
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
        {
            if (grants.Sso != null && req.Headers["X-OpenAgent-Handoff"] == "1")
                return await HandoffAsync(ctx, ct);
            return Challenge(ctx, await client.StartAsync(false, ct));
        }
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
            return await CompleteAsync(ctx, state, next, null, null, ct);
        }
        catch (EmbeddedClient.RejectedException) { return Results.Unauthorized(); }
        catch (RoleDeniedException) { return Results.StatusCode(403); }
    }

    private bool CanHandoff(HttpRequest req) =>
        grants?.Sso is { } sso && sso.Site(req) is { } site && req.Cookies[Reauth] != site && sso.Candidates(req).Any();

    private async Task<IResult> HandoffAsync(HttpContext ctx, CancellationToken ct)
    {
        if (!CanHandoff(ctx.Request) || ctx.Request.Headers["Sec-Fetch-Site"] != "same-origin")
            return InlineDescription(null);
        var source = grants!.Sso!;
        var client = grants.Client;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct, ctx.RequestAborted);
        timeout.CancelAfter(TimeSpan.FromSeconds(6));
        var token = timeout.Token;
        foreach (var binding in source.Candidates(ctx.Request))
        {
            try
            {
                // A browser may hold both original and derived sessions. Never chain a derived grant.
                var state = await client.StartAsync(true, token);
                var approval = await source.AskAsync(binding, state.Transaction, token);
                if (approval == null)
                {
                    await client.CloseAsync(state.Transaction, state.CloseSecret, token);
                    continue;
                }
                var step = await client.ContinueAsync(state, "accept_handoff", new() { ["ticket"] = approval.Ticket! }, token);
                return await CompleteAsync(ctx, state, step, binding, approval.Subject, token);
            }
            catch (EmbeddedClient.RejectedException) { continue; }
            catch (RoleDeniedException) { break; }
            catch (Exception e) when (e is HttpRequestException or OperationCanceledException or JsonException or InvalidDataException)
            {
                break;
            }
        }
        return InlineDescription(null);
    }

    private async Task<IResult> CompleteAsync(HttpContext ctx, EmbeddedClient.Attempt state, JsonElement next,
        Handoff.Binding? binding, string? expected, CancellationToken ct)
    {
        var session = new Session { Grant = grants!.Reserve(state), Link = binding };
        try
        {
            var pair = await grants.Client.ExchangeAsync(state, next, ct);
            if (binding != null && pair.Subject != expected) throw new RoleDeniedException();
            await AdmitAsync(session, pair, ct);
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
