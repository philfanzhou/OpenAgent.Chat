using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

// One writer per persistent directory. Only the close capability survives process restart.
internal sealed class InlineGrants : BackgroundService
{
    private readonly string directory;
    private readonly byte[] key, purpose;
    private readonly FileStream owner;
    private readonly ILogger<InlineGrants> logger;
    private readonly ConcurrentDictionary<Guid, byte> active = new();
    private readonly SemaphoreSlim drain = new(1);
    internal EmbeddedClient Client { get; }
    internal Handoff? Sso { get; }

    public InlineGrants(Settings settings, IConfiguration env, IHttpClientFactory factory, ILogger<InlineGrants> logger)
    {
        this.logger = logger;
        if (settings.AllowInsecureTls || !settings.Origin.StartsWith("https://") ||
            !settings.Scope.Split(' ').Contains("offline_access"))
            throw new InvalidOperationException("Inline requires verified HTTPS and offline_access.");
        Client = new(env["OPENAGENT_CHAT_EMBEDDED_BASE_URL"] is { Length: > 0 } endpoint ? endpoint : settings.Issuer,
            settings.Issuer, settings.ClientId, settings.Secret!, () => factory.CreateClient("identity"))
            { Scope = settings.Scope };
        if (env.GetValue<bool>("OPENAGENT_CHAT_SSO_ENABLED"))
            Sso = new Handoff(env, settings.ClientId, factory);
        directory = env["OPENAGENT_CHAT_GRANT_DIRECTORY"] ?? "";
        key = Convert.FromBase64String(env["OPENAGENT_CHAT_GRANT_KEY"] ?? "");
        if (key.Length != 32 || !Path.IsPathFullyQualified(directory))
            throw new InvalidOperationException("A persistent grant directory and 32-byte grant key are required.");
        purpose = Encoding.UTF8.GetBytes(settings.Issuer + "\n" + settings.ClientId);
        Directory.CreateDirectory(directory);
        owner = new(Path.Combine(directory, "owner.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        foreach (var file in Directory.EnumerateFiles(directory, "*.grant")) Read(file);
    }

    private sealed record Closure(string Transaction, string Secret)
    {
        public override string ToString() => nameof(Closure);
    }

    private Closure Read(string file)
    {
        var blob = File.ReadAllBytes(file);
        byte[] data = new byte[blob.Length - 28];
        using var aes = new AesGcm(key, 16);
        aes.Decrypt(blob.AsSpan(0, 12), blob.AsSpan(28), blob.AsSpan(12, 16), data, purpose);
        return JsonSerializer.Deserialize<Closure>(data) ?? throw new InvalidDataException();
    }

    internal Guid Reserve(EmbeddedClient.Attempt attempt)
    {
        var id = Guid.NewGuid();
        var path = Path.Combine(directory, id + ".grant");
        var data = JsonSerializer.SerializeToUtf8Bytes(new Closure(attempt.Transaction, attempt.CloseSecret));
        var blob = new byte[28 + data.Length];
        RandomNumberGenerator.Fill(blob.AsSpan(0, 12));
        using var aes = new AesGcm(key, 16);
        aes.Encrypt(blob.AsSpan(0, 12), data, blob.AsSpan(28), blob.AsSpan(12, 16), purpose);
        using (var file = new FileStream(path + ".pending", FileMode.CreateNew, FileAccess.Write, FileShare.None))
        {
            file.Write(blob);
            file.Flush(true);
        }
        active.TryAdd(id, 0);
        try { File.Move(path + ".pending", path); }
        catch { Release(id); throw; }
        return id;
    }

    internal void Release(Guid id) => active.TryRemove(id, out _);

    internal async Task CloseAsync(Guid id, CancellationToken ct)
    {
        await drain.WaitAsync(ct);
        try
        {
            var file = Path.Combine(directory, id + ".grant");
            if (active.ContainsKey(id) || !File.Exists(file)) return;
            var closure = Read(file);
            await Client.CloseAsync(closure.Transaction, closure.Secret, ct);
            File.Delete(file);
        }
        catch (Exception)
        {
            logger.LogWarning("Identity closure pending. Will retry.");
        }
        finally { drain.Release(); }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30));
        do
        {
            foreach (var path in Directory.EnumerateFiles(directory, "*.grant"))
                if (Guid.TryParse(Path.GetFileNameWithoutExtension(path), out var id) && !active.ContainsKey(id))
                    await CloseAsync(id, stoppingToken);
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    public override void Dispose()
    {
        owner.Dispose();
        base.Dispose();
    }
}
