using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using Microsoft.Extensions.FileProviders;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.UseUrls("http://localhost:5080");
builder.Services.AddCors(options =>
    options.AddDefaultPolicy(policy => policy.AllowAnyOrigin().AllowAnyHeader().AllowAnyMethod()));
var app = builder.Build();

Db.Init();
GameApi.EnsureDefaults();
app.UseCors();
app.UseWebSockets();

// Отдаём файлы сайта с того же адреса, чтобы HTML мог обращаться к /api без CORS.
var siteDir = Path.GetFullPath(Path.Combine(builder.Environment.ContentRootPath, "..", "dnd site"));
if (Directory.Exists(siteDir))
{
    var siteFiles = new PhysicalFileProvider(siteDir);
    app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = siteFiles, DefaultFileNames = new List<string> { "Site.html" } });
    app.UseStaticFiles(new StaticFileOptions { FileProvider = siteFiles });
    Console.WriteLine("[site] http://localhost:5080/ -> " + siteDir);
}
else
{
    Console.WriteLine("[site] папка не найдена: " + siteDir);
}

app.MapGet("/api/ping", () => Results.Json(new { ok = true, now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }));
app.MapGet("/api/db/tables", () => Results.Json(Db.Tables()));
GameApi.Map(app);

app.MapPost("/api/rooms", (CreateRoomRequest r) =>
{
    var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    var userId = Guid.NewGuid().ToString();
    var roomId = Guid.NewGuid().ToString();
    var invite = Random.Shared.Next(100000, 1000000).ToString();
    var token = Guid.NewGuid().ToString();

    using var con = Db.Open();
    using var tx = con.BeginTransaction();

    using (var cmd = con.CreateCommand())
    {
        cmd.CommandText = "INSERT INTO users (id, username, created_at) VALUES ($id, $name, $now)";
        cmd.Parameters.AddWithValue("$id", userId);
        cmd.Parameters.AddWithValue("$name", r.MasterName);
        cmd.Parameters.AddWithValue("$now", now);
        cmd.ExecuteNonQuery();
    }
    using (var cmd = con.CreateCommand())
    {
        cmd.CommandText = @"INSERT INTO rooms (id, master_id, name, mode, invite_code, game_day, settings_json, created_at)
                            VALUES ($id, $master, $name, $mode, $invite, 1, '{}', $now)";
        cmd.Parameters.AddWithValue("$id", roomId);
        cmd.Parameters.AddWithValue("$master", userId);
        cmd.Parameters.AddWithValue("$name", r.RoomName);
        cmd.Parameters.AddWithValue("$mode", r.Mode);
        cmd.Parameters.AddWithValue("$invite", invite);
        cmd.Parameters.AddWithValue("$now", now);
        cmd.ExecuteNonQuery();
    }
    using (var cmd = con.CreateCommand())
    {
        cmd.CommandText = "INSERT INTO room_members (room_id, user_id, role) VALUES ($room, $user, 'master')";
        cmd.Parameters.AddWithValue("$room", roomId);
        cmd.Parameters.AddWithValue("$user", userId);
        cmd.ExecuteNonQuery();
    }
    tx.Commit();

    Sessions.All.TryAdd(token, new Session(userId, roomId, "master"));
    return Results.Json(new { room_id = roomId, invite_code = invite, master_token = token });
});

app.Map("/ws", async (HttpContext ctx) =>
{
    if (!ctx.WebSockets.IsWebSocketRequest) { ctx.Response.StatusCode = 400; return; }
    var room = ctx.Request.Query["room"].ToString();
    var ws = await ctx.WebSockets.AcceptWebSocketAsync();
    WsHub.Join(room, ws);
    var buf = new byte[4096];
    while (ws.State == WebSocketState.Open)
    {
        var res = await ws.ReceiveAsync(buf, CancellationToken.None);
        if (res.MessageType == WebSocketMessageType.Close) break;
        // сюда позже встанет разбор клиентских intents (move/attack/end_turn...)
    }
    WsHub.Leave(room, ws);
});

if (!Console.IsInputRedirected) _ = Task.Run(() => ConsoleLoop(app));
app.Run();

void ConsoleLoop(WebApplication host)
{
    Console.WriteLine("Консоль: tables | rooms | exit");
    while (true)
    {
        var line = Console.ReadLine();
        if (line == null) { Thread.Sleep(500); continue; }
        switch (line.Trim())
        {
            case "tables":
                foreach (var t in Db.Tables()) Console.WriteLine("  " + t);
                break;
            case "rooms":
                using (var con = Db.Open())
                using (var cmd = con.CreateCommand())
                {
                    cmd.CommandText = "SELECT name, mode, game_day, invite_code FROM rooms";
                    using var rd = cmd.ExecuteReader();
                    while (rd.Read())
                        Console.WriteLine($"  {rd.GetString(0)} [{rd.GetString(1)}] day={rd.GetInt32(2)} code={rd.GetString(3)}");
                }
                break;
            case "exit":
                host.StopAsync().GetAwaiter().GetResult();
                return;
        }
    }
}

record CreateRoomRequest(string MasterName, string RoomName, string Mode);
record Session(string UserId, string RoomId, string Role);

static class Sessions
{
    public static readonly ConcurrentDictionary<string, Session> All = new();
}

static class WsHub
{
    private static readonly ConcurrentDictionary<string, ConcurrentBag<WebSocket>> Rooms = new();
    public static void Join(string room, WebSocket ws) => Rooms.GetOrAdd(room, _ => new()).Add(ws);
    public static void Leave(string room, WebSocket ws) { /* для скелета не критично */ }
    public static async Task Broadcast(string room, string json)
    {
        if (!Rooms.TryGetValue(room, out var socks)) return;
        var bytes = Encoding.UTF8.GetBytes(json);
        foreach (var ws in socks)
            if (ws.State == WebSocketState.Open)
                await ws.SendAsync(bytes, WebSocketMessageType.Text, true, CancellationToken.None);
    }
}
