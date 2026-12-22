using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http.Features;

internal static class ContextProxy
{
    public static string[] Parse(string? value)
    {
        var providers = (value ?? "").Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        if (providers.Length > 16) throw new InvalidOperationException("Too many context providers");
        return providers.Select(raw =>
        {
            if (!Uri.TryCreate(raw, UriKind.Absolute, out var url) || url.UserInfo + url.Query + url.Fragment != ""
                || !(url.Scheme == "https" || url.Scheme == "http" && url.IsLoopback))
                throw new InvalidOperationException("Invalid OPENAGENT_CHAT_CONTEXT_PROVIDER");
            return url.AbsoluteUri.TrimEnd('/');
        }).Distinct().ToArray();
    }

    private const string Id = @"[a-zA-Z0-9_-]{1,128}";

    private static bool Allowed(string method, string path) => method switch
    {
        "GET" => path == "" || Regex.IsMatch(path,
            $@"\A/{Id}(/conversations(/{Id}(/stream)?)?|/files/{Id}/download)?\z"),
        "POST" => Regex.IsMatch(path, $@"\A/{Id}/(activate|chat(/stream)?|files|conversations/{Id}/cancel)\z"),
        "DELETE" => Regex.IsMatch(path, $@"\A/{Id}/conversations/{Id}\z"),
        _ => false
    };

    public static async Task<IResult> ForwardAsync(HttpContext ctx, Settings config, Session session, HttpClient http)
    {
        var req = ctx.Request;
        string raw = ctx.Features.Get<IHttpRequestFeature>()!.RawTarget.Split('?')[0];
        var match = Regex.Match(raw, @"\A/api/v1/contexts/([0-9]{1,2})(/.*)?\z");
        if (!match.Success || !int.TryParse(match.Groups[1].Value, out int index) || index >= config.Providers.Length
            || session.Subject == null || session.Context?.StartsWith("active-", StringComparison.Ordinal) != true)
            return Results.NotFound();
        string path = match.Groups[2].Value;
        if (!Allowed(req.Method, path)
            || req.Query.Any(q => q.Key is not ("keyword" or "skip" or "conversationId") || q.Value.Count != 1))
            return Results.NotFound();

        using var message = new HttpRequestMessage(new(req.Method), config.Providers[index] + "/contexts" + path
            + QueryString.Create(req.Query));
        message.Headers.Add("X-Context-Issuer", config.Issuer.TrimEnd('/'));
        message.Headers.Add("X-Context-Subject", session.Subject);
        message.Headers.Add("X-Context-Browser", Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(session.Context))));
        if (path != "")
        {
            string revision = req.Headers["X-Context-Revision"].ToString();
            if (!Regex.IsMatch(revision, $@"\A{Id}\z")) return Results.Conflict();
            message.Headers.Add("X-Context-Revision", revision);
        }
        if (req.Method == "POST" && req.ContentType is { } contentType)
        {
            message.Content = new StreamContent(req.Body);
            message.Content.Headers.ContentLength = req.ContentLength;
            message.Content.Headers.Add("Content-Type", contentType);
        }
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted);
        deadline.CancelAfter(path == "" ? TimeSpan.FromSeconds(8) : TimeSpan.FromMinutes(5));
        using var response = await http.SendAsync(message, HttpCompletionOption.ResponseHeadersRead, deadline.Token);
        int status = (int)response.StatusCode;
        // Provider expiry never signs out the independent personal session.
        if (status is 401 or 403)
            return Results.StatusCode(410);
        if (status == 204) return Results.NoContent();
        if (status != 200) return Results.StatusCode(status is 400 or 404 or 409 or 410 or 413 or 429 ? status : 502);
        string? type = response.Content.Headers.ContentType?.MediaType;
        if (type is not ("application/json" or "text/event-stream" or "application/octet-stream"))
            return Results.StatusCode(502);
        ctx.Response.ContentType = type;
        if (type == "application/octet-stream") ctx.Response.Headers.ContentDisposition = "attachment";
        ctx.Response.Headers["X-Accel-Buffering"] = "no";
        await response.Content.CopyToAsync(ctx.Response.Body, deadline.Token);
        return Results.Empty;
    }
}
