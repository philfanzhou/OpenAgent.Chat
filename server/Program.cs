if (args is ["--health-check"])
{
    using var probe = new HttpClient { Timeout = TimeSpan.FromSeconds(3) };
    await probe.GetStringAsync("http://127.0.0.1:8080/health/live");
    return;
}

await ChatHost.Build(args, TimeProvider.System).RunAsync();

public static class ChatHost
{
    private static void ReadLocalEnvironment()
    {
        // dotnet run starts in server/. Keep process values and existing local overrides first.
        foreach (string file in new[] { "../.env.local", "../.env" })
        {
            if (!File.Exists(file)) continue;
            foreach (string line in File.ReadLines(file))
            {
                string[] pair = line.Trim().Split('=', 2);
                if (pair.Length != 2 || pair[0].StartsWith('#')) continue;
                string key = pair[0].Trim();
                if (key.Length == 0 || Environment.GetEnvironmentVariable(key) != null) continue;
                if (file == "../.env" && !key.StartsWith("OPENAGENT_CHAT_", StringComparison.Ordinal)
                    && key != "OPENAGENT_ALLOW_INSECURE_TLS") continue;
                Environment.SetEnvironmentVariable(key, pair[1].Trim().Trim('"', (char)39));
            }
        }
    }

    public static WebApplication Build(string[] args, TimeProvider clock)
    {
        if (args is ["--local"])
        {
            ReadLocalEnvironment();
            args = [];
        }
        var builder = WebApplication.CreateBuilder(args);
        if (Directory.Exists("../dist") && !Directory.Exists("wwwroot"))
            builder.Environment.WebRootFileProvider = new Microsoft.Extensions.FileProviders.PhysicalFileProvider(
                Path.GetFullPath("../dist"));
        var config = Settings.Read(builder.Configuration, builder.Environment.IsDevelopment());
        // Request logs must not record authorization codes or the callback query.
        builder.Logging.AddFilter("Microsoft.AspNetCore", LogLevel.Warning);
        builder.WebHost.UseUrls(builder.Environment.IsDevelopment()
            ? config.Origin : "http://0.0.0.0:8080");
        builder.WebHost.ConfigureKestrel(k =>
        {
            k.Limits.MaxRequestBodySize = 110 * 1024 * 1024;
            if (builder.Environment.IsDevelopment() && builder.Configuration["OPENAGENT_CHAT_TLS_CERT"] is string cert)
                k.ConfigureHttpsDefaults(o => o.ServerCertificate =
                    System.Security.Cryptography.X509Certificates.X509Certificate2.CreateFromPemFile(cert, builder.Configuration["OPENAGENT_CHAT_TLS_KEY"]));
        });
        builder.Services.AddSingleton(clock);
        builder.Services.AddSingleton(config);
        builder.Services.AddSingleton<OidcClient>();
        if (config.Inline)
        {
            builder.Logging.AddFilter("System.Net.Http.HttpClient.identity", LogLevel.Warning);
            builder.Services.AddHttpClient("identity", c => c.Timeout = TimeSpan.FromSeconds(8))
                .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
                {
                    AllowAutoRedirect = false, UseCookies = false, PooledConnectionLifetime = TimeSpan.FromMinutes(5)
                });
            builder.Services.AddSingleton<InlineGrants>();
            builder.Services.AddHostedService(sp => sp.GetRequiredService<InlineGrants>());
        }
        builder.Services.AddSingleton<Sessions>();
        builder.Services.AddHostedService<SessionCleanup>();
        builder.Services.AddSingleton<RouterProxy>();
        builder.Services.AddSingleton(services =>
        {
            var handler = new SocketsHttpHandler
            {
                UseCookies = false, AllowAutoRedirect = false, PooledConnectionLifetime = TimeSpan.FromMinutes(5)
            };
            if (config.AllowInsecureTls)
            {
                services.GetRequiredService<ILogger<HttpClient>>().LogWarning(
                    "OPENAGENT_ALLOW_INSECURE_TLS is enabled. Outbound HTTPS certificates will not be verified.");
                handler.SslOptions.RemoteCertificateValidationCallback = static (_, _, _, _) => true;
            }
            return new HttpClient(handler) { Timeout = Timeout.InfiniteTimeSpan };
        });
        var app = builder.Build();
        var sessions = app.Services.GetRequiredService<Sessions>();
        var router = app.Services.GetRequiredService<RouterProxy>();
        app.Use(async (ctx, next) =>
        {
            var headers = ctx.Response.Headers;
            headers.XContentTypeOptions = "nosniff";
            headers.XFrameOptions = "SAMEORIGIN";
            headers["Referrer-Policy"] = "same-origin";
            var request = ctx.Request;
            if (request.Path == "/health/live" && request.Method == "GET")
            {
                await ctx.Response.WriteAsync("OK");
                return;
            }
            if (!new[] { "/api", "/auth", "/health", "/ready" }.Any(p => request.Path.StartsWithSegments(p)))
            {
                await next();
                return;
            }
            headers.CacheControl = "no-store";
            headers["Referrer-Policy"] = "no-referrer";
            headers.ContentSecurityPolicy = "default-src 'none'; sandbox";
            try
            {
                var result = await sessions.HandleAsync(ctx, router);
                await result.ExecuteAsync(ctx);
            }
            catch (OperationCanceledException) when (ctx.RequestAborted.IsCancellationRequested) { ctx.Abort(); }
            catch (Exception ex)
            {
                if (ctx.Response.HasStarted) ctx.Abort();
                else ctx.Response.StatusCode = ex switch
                {
                    BadHttpRequestException bad => bad.StatusCode,
                    System.Text.Json.JsonException when request.Path == "/auth/login/password" => 400,
                    _ => 502
                };
            }
        });
        app.UseStaticFiles(new StaticFileOptions
        {
            OnPrepareResponse = c => c.Context.Response.Headers.CacheControl =
                c.Context.Request.Path.StartsWithSegments("/assets")
                && !c.File.Name.EndsWith(".html", StringComparison.OrdinalIgnoreCase)
                    ? "public,max-age=31536000,immutable" : "no-store"
        });
        app.MapFallbackToFile("index.html", new StaticFileOptions
        {
            OnPrepareResponse = c => c.Context.Response.Headers.CacheControl = "no-store"
        });
        return app;
    }
}

internal sealed record Settings(string Origin, string Router, bool Basic, string Issuer, string ClientId, string? Secret, string Scope, bool LogoutHint = false, bool RequireIssuer = false, bool AutoLogin = false)
{
    public bool Inline { get; init; }
    public bool AllowInsecureTls { get; init; }
    public int LoginFlowCapacity { get; init; }
    public string? RequiredRole { get; init; }

    public static Settings Read(IConfiguration env, bool dev)
    {
        Uri Endpoint(string name, string? fallback = null)
        {
            if (!Uri.TryCreate(env[name] ?? fallback, UriKind.Absolute, out var url)
                || url.UserInfo + url.Query + url.Fragment != ""
                || !(url.Scheme == "https" || url.Scheme == "http" && (name == "OPENAGENT_CHAT_ROUTER_URL" || url.IsLoopback)))
                throw new InvalidOperationException($"Invalid {name}");
            return url;
        }
        var origin = Endpoint("OPENAGENT_CHAT_PUBLIC_ORIGIN", dev ? "http://localhost:5173" : null);
        var router = Endpoint("OPENAGENT_CHAT_ROUTER_URL", dev ? "http://127.0.0.1:5001" : null);
        if (origin.AbsolutePath != "/") throw new InvalidOperationException("Invalid OPENAGENT_CHAT_PUBLIC_ORIGIN");
        bool basic = env["OPENAGENT_CHAT_AUTH_MODE"]?.Trim().ToLowerInvariant() switch
        {
            "basic" => true,
            "jwtbearer" => false,
            _ => throw new InvalidOperationException("Invalid OPENAGENT_CHAT_AUTH_MODE: expected Basic or JwtBearer")
        };
        bool inline = env["OPENAGENT_CHAT_LOGIN_MODE"]?.Trim().ToLowerInvariant() switch
        {
            null or "" or "redirect" => false,
            "inline" when !basic => true,
            _ => throw new InvalidOperationException("Invalid OPENAGENT_CHAT_LOGIN_MODE for this authentication mode")
        };
        string scope = env["OPENAGENT_CHAT_OIDC_SCOPES"] ?? (inline ? "openid profile offline_access" : "openid profile email");
        string client = env["OPENAGENT_CHAT_OIDC_CLIENT_ID"] ?? "";
        string issuer = basic ? "" : Endpoint("OPENAGENT_CHAT_OIDC_ISSUER").OriginalString;
        if (!basic && (string.IsNullOrWhiteSpace(client) || !scope.Split(' ').Contains("openid")
            || issuer.Contains("/.well-known/"))) throw new InvalidOperationException("Invalid OIDC settings");
        int capacity = env.GetValue("OPENAGENT_CHAT_LOGIN_FLOW_CAPACITY", 2000);
        string? role = env["OPENAGENT_CHAT_OIDC_REQUIRED_ROLE"]?.Trim();
        if (!string.IsNullOrEmpty(role) && basic)
            throw new InvalidOperationException("OPENAGENT_CHAT_OIDC_REQUIRED_ROLE requires JwtBearer");
        if (capacity <= 0) throw new InvalidOperationException("Invalid OPENAGENT_CHAT_LOGIN_FLOW_CAPACITY");
        return new(origin.GetLeftPart(UriPartial.Authority), router.AbsoluteUri.TrimEnd('/'), basic,
            issuer, client, env["OPENAGENT_CHAT_OIDC_CLIENT_SECRET"], scope,
            env.GetValue<bool>("OPENAGENT_CHAT_OIDC_LOGOUT_HINT"),
            env.GetValue<bool>("OPENAGENT_CHAT_OIDC_REQUIRE_RESPONSE_ISSUER"),
            !basic && !inline && env.GetValue<bool>("OPENAGENT_CHAT_OIDC_AUTO_LOGIN"))
        {
            AllowInsecureTls = env["OPENAGENT_ALLOW_INSECURE_TLS"]?.Trim().ToLowerInvariant() switch
            {
                null or "" or "0" or "false" or "no" or "off" => false,
                "1" or "true" or "yes" or "on" => true,
                _ => throw new InvalidOperationException("Invalid OPENAGENT_ALLOW_INSECURE_TLS")
            },
            Inline = inline,
            LoginFlowCapacity = capacity,
            RequiredRole = string.IsNullOrEmpty(role) ? null : role
        };
    }
}
