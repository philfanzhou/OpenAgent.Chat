using Microsoft.AspNetCore.Http.Features;

internal sealed class RouterProxy(Settings config, HttpClient client)
{
    private static readonly string[] RequestHeaders = ["Accept", "Range", "If-Range", "If-Match",
        "If-None-Match", "X-Trace-Id", "X-Conversation-Id", "Last-Event-ID"];
    private static readonly string[] ResponseHeaders = ["Content-Type", "Content-Length", "Content-Disposition",
        "Content-Encoding", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified", "Retry-After",
        "X-Trace-Id", "X-OpenAgent-Selected-Agent-Id"];

    public async Task<IResult> ForwardAsync(HttpContext ctx, Session? session, string? authorization)
    {
        var request = ctx.Request;
        string target = ctx.Features.Get<IHttpRequestFeature>()!.RawTarget;
        string path = target.Split('?')[0];
        if (session == null)
        {
            if (!path.StartsWith("/api/v1/share/", StringComparison.Ordinal) ||
                !Guid.TryParseExact(path["/api/v1/share/".Length..], "D", out _)) return Results.NotFound();
            if (request.Method != "GET") return Results.StatusCode(405);
        }
        else if (!(path.StartsWith("/api/v1/agent/", StringComparison.Ordinal)
            || path.StartsWith("/api/v1/admin/", StringComparison.Ordinal)
            || path is "/health" or "/ready" or "/health/report")) return Results.NotFound();
        if (path.Contains('\\') || path.Split('/').Any(x => Uri.UnescapeDataString(x) is "." or ".."))
            return Results.NotFound();
        if (request.Method is not ("GET" or "HEAD" or "POST" or "PUT" or "PATCH" or "DELETE"))
            return Results.StatusCode(405);

        using var message = new HttpRequestMessage(new(request.Method), config.Router + target);
        if (authorization != null) message.Headers.Add("Authorization", authorization);
        foreach (var name in RequestHeaders)
            if (request.Headers.TryGetValue(name, out var value)) message.Headers.TryAddWithoutValidation(name, value.ToArray());
        if (ctx.Features.Get<IHttpRequestBodyDetectionFeature>()?.CanHaveBody == true)
        {
            message.Content = new StreamContent(request.Body);
            message.Content.Headers.ContentLength = request.ContentLength;
            if (request.ContentType != null) message.Content.Headers.TryAddWithoutValidation("Content-Type", request.ContentType);
        }
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted);
        timeout.CancelAfter(TimeSpan.FromMinutes(10));
        using var response = await client.SendAsync(message, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
        if (session != null && (int)response.StatusCode == 401)
        {
            await session.Gate.WaitAsync(ctx.RequestAborted);
            try
            {
                if (session.Authorization != authorization)
                    return Results.Conflict(new { title = "登录凭据已更新，请重试本次操作。" });
                session.Invalid = true;
            }
            finally { session.Gate.Release(); }
        }
        ctx.Response.StatusCode = (int)response.StatusCode;
        ctx.Response.Headers["X-Accel-Buffering"] = "no";
        foreach (var name in ResponseHeaders)
            if (response.Headers.TryGetValues(name, out var values) || response.Content.Headers.TryGetValues(name, out values))
                ctx.Response.Headers[name] = values.ToArray();
        await ctx.Response.StartAsync(ctx.RequestAborted);
        if (request.Method != "HEAD")
        {
            await using var body = await response.Content.ReadAsStreamAsync(ctx.RequestAborted);
            byte[] buffer = new byte[32768];
            while (true)
            {
                timeout.CancelAfter(TimeSpan.FromMinutes(10));
                int count = await body.ReadAsync(buffer, timeout.Token);
                if (count == 0) break;
                await ctx.Response.Body.WriteAsync(buffer.AsMemory(0, count), timeout.Token);
            }
        }
        return Results.Empty;
    }
}
