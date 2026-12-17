var clock = new TestClock();
await using var app = ChatHost.Build(args, clock);
app.Urls.Clear();
app.Urls.Add("http://127.0.0.1:0");
await app.StartAsync();
Console.WriteLine("LISTEN " + app.Urls.Single());
while (await Console.In.ReadLineAsync() is string command)
{
    clock.Advance(int.Parse(command));
    Console.WriteLine("ADVANCED");
}
await app.StopAsync();

sealed class TestClock : TimeProvider
{
    private int seconds;
    public void Advance(int delta) => Interlocked.Add(ref seconds, delta);
    public override DateTimeOffset GetUtcNow() => DateTimeOffset.UtcNow.AddSeconds(Volatile.Read(ref seconds));
}
