using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.IO;
using System.Text;
using System.Text.Json.Nodes;

namespace DndDesktop.Services;

public sealed class ApiException : Exception
{
    public int Status { get; }
    public string? Code { get; }
    public JsonObject? Payload { get; }

    public ApiException(int status, string message, string? code = null, JsonObject? payload = null) : base(message)
    {
        Status = status;
        Code = code;
        Payload = payload;
    }
}


public sealed class DndApiClient : IDisposable
{
    private readonly HttpClient _http;

    public string BaseUrl { get; }
    public string? Token { get; private set; }
    public JsonObject? User { get; private set; }
    public JsonArray Rooms { get; private set; } = new();
    public string? RoomId { get; private set; }
    public string? Role { get; private set; }
    public string? CharacterId { get; private set; }

    public DndApiClient(string baseUrl)
    {
        BaseUrl = baseUrl.TrimEnd('/');
        var handler = new SocketsHttpHandler
        {
            UseProxy = false,
            ConnectTimeout = TimeSpan.FromSeconds(7),
            PooledConnectionLifetime = TimeSpan.FromMinutes(2)
        };
        _http = new HttpClient(handler)
        {
            BaseAddress = new Uri(BaseUrl + "/"),
            Timeout = TimeSpan.FromSeconds(25)
        };
    }

    public async Task<JsonObject> SendAsync(HttpMethod method, string path, JsonNode? body = null, bool authorized = true, CancellationToken ct = default)
    {
        using var request = new HttpRequestMessage(method, path.TrimStart('/'));
        if (body != null)
            request.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        if (authorized && !string.IsNullOrEmpty(Token))
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Token);

        HttpResponseMessage response;
        try
        {
            response = await _http.SendAsync(request, HttpCompletionOption.ResponseContentRead, ct).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw new ApiException(0, "Сервер не ответил вовремя. Проверьте Tailscale и доступность устройства с сервером.");
        }
        catch (HttpRequestException ex)
        {
            throw new ApiException(0, "Нет связи с сервером: " + Friendly(ex));
        }

        string text;
        try
        {
            text = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is HttpRequestException or IOException or OperationCanceledException)
        {
            throw new ApiException(0, "Соединение с сервером прервалось при получении ответа.");
        }

        JsonNode? node = null;
        if (!string.IsNullOrWhiteSpace(text))
        {
            try { node = JsonNode.Parse(text); }
            catch { node = null; }
        }

        if (!response.IsSuccessStatusCode)
        {
            var payload = node as JsonObject;
            var message = Jx.S(payload?["error"], $"Сервер ответил HTTP {(int)response.StatusCode}.");
            throw new ApiException((int)response.StatusCode, message, Jx.S(payload?["code"]) is { Length: > 0 } code ? code : null, payload);
        }

        return node as JsonObject ?? new JsonObject();
    }

    private static string Friendly(HttpRequestException ex)
    {
        var detail = ex.InnerException?.Message ?? ex.Message;
        if (detail.Contains("refused", StringComparison.OrdinalIgnoreCase) ||
            detail.Contains("отверг", StringComparison.OrdinalIgnoreCase) ||
            detail.Contains("отказано", StringComparison.OrdinalIgnoreCase))
            return "компьютер с сервером недоступен (порт закрыт или сервер остановлен).";
        return detail;
    }

    private void SetToken(JsonObject response)
    {
        var token = Jx.S(response["token"]);
        if (token.Length > 0) Token = token;
        if (response["user"] is JsonObject user) User = (JsonObject)user.DeepClone();
        if (response["rooms"] is JsonArray rooms) Rooms = (JsonArray)rooms.DeepClone();
        if (response["session"] is JsonObject session) ApplySession(session);
    }

    public void ApplySession(JsonObject? session)
    {
        if (session == null)
        {
            RoomId = null;
            Role = null;
            CharacterId = null;
            return;
        }
        RoomId = Jx.S(session["roomId"]) is { Length: > 0 } rid ? rid : null;
        Role = Jx.S(session["role"]) is { Length: > 0 } role ? role : null;
        CharacterId = Jx.S(session["characterId"]) is { Length: > 0 } cid ? cid : null;
    }

    public async Task<JsonObject> LoginAsync(string username, string password)
    {
        var response = await SendAsync(HttpMethod.Post, "api/auth/login",
            new JsonObject { ["username"] = username, ["password"] = password }, authorized: false);
        SetToken(response);
        return await RefreshMeAsync() ?? response;
    }

    public async Task<JsonObject> DemoPlayerAsync()
    {
        var response = await SendAsync(HttpMethod.Post, "api/auth/demo",
            new JsonObject { ["role"] = "player" }, authorized: false);
        SetToken(response);
        return await RefreshMeAsync() ?? response;
    }

    public async Task<JsonObject> RegisterAsync(string username, string password, string displayName)
    {
        var response = await SendAsync(HttpMethod.Post, "api/auth/register",
            new JsonObject { ["username"] = username, ["password"] = password, ["displayName"] = displayName }, authorized: false);
        SetToken(response);
        return await RefreshMeAsync() ?? response;
    }

    public async Task<JsonObject?> RefreshMeAsync()
    {
        if (string.IsNullOrEmpty(Token)) return null;
        var me = await SendAsync(HttpMethod.Get, "api/auth/me");
        if (!Jx.B(me["authenticated"]))
        {
            Token = null;
            User = null;
            Rooms = new JsonArray();
            ApplySession(null);
            return null;
        }
        if (me["user"] is JsonObject user) User = (JsonObject)user.DeepClone();
        Rooms = me["rooms"] is JsonArray rooms ? (JsonArray)rooms.DeepClone() : new JsonArray();
        ApplySession(me["session"] as JsonObject);
        return me;
    }

    public async Task LogoutAsync()
    {
        try
        {
            if (!string.IsNullOrEmpty(Token))
                await SendAsync(HttpMethod.Post, "api/auth/logout", new JsonObject());
        }
        catch
        {

        }
        Token = null;
        User = null;
        Rooms = new JsonArray();
        ApplySession(null);
    }

    public async Task<JsonObject> JoinRoomAsync(string inviteCode) =>
        await SendAsync(HttpMethod.Post, "api/rooms/join", new JsonObject { ["inviteCode"] = inviteCode });

    public async Task<JsonObject> ChoosePlayerRoleAsync(string roomId, string? characterId = null)
    {
        var body = new JsonObject { ["role"] = "player" };
        if (!string.IsNullOrWhiteSpace(characterId)) body["characterId"] = characterId;
        var response = await SendAsync(HttpMethod.Post, $"api/rooms/{Uri.EscapeDataString(roomId)}/role", body);
        if (response["session"] is JsonObject session) ApplySession(session);
        else if (!Jx.B(response["needsCharacter"]))
        {
            ApplySession(new JsonObject
            {
                ["roomId"] = roomId,
                ["role"] = "player",
                ["characterId"] = Jx.S(response["characterId"]) is { Length: > 0 } cid ? cid : null
            });
        }
        return response;
    }

    public async Task<JsonObject> CreateCharacterAsync(string roomId, string name, string className, string race)
    {
        var response = await SendAsync(HttpMethod.Post, $"api/rooms/{Uri.EscapeDataString(roomId)}/characters",
            new JsonObject { ["name"] = name, ["className"] = className, ["race"] = race });
        return Jx.O(response["character"] is JsonObject ch ? ch : response);
    }

    public async Task<JsonObject> GetStateAsync(string roomId, CancellationToken ct = default) =>
        await SendAsync(HttpMethod.Get, $"api/rooms/{Uri.EscapeDataString(roomId)}/state", ct: ct);

    public async Task<JsonObject> SaveStateAsync(string roomId, JsonObject state, int version, CancellationToken ct = default) =>
        await SendAsync(HttpMethod.Put, $"api/rooms/{Uri.EscapeDataString(roomId)}/state",
            new JsonObject { ["state"] = state, ["version"] = version }, ct: ct);

    public async Task<JsonObject> BuyAsync(string roomId, string shopId, string itemId, int qty, CancellationToken ct = default) =>
        await SendAsync(HttpMethod.Post, $"api/rooms/{Uri.EscapeDataString(roomId)}/buy",
            new JsonObject { ["shopId"] = shopId, ["itemId"] = itemId, ["qty"] = qty }, ct: ct);

    public async Task<JsonObject> RollDiceAsync(string roomId, string formula, string kind = "other", string label = "", CancellationToken ct = default) =>
        await SendAsync(HttpMethod.Post, $"api/rooms/{Uri.EscapeDataString(roomId)}/dice/roll",
            new JsonObject { ["formula"] = formula, ["kind"] = kind, ["label"] = label }, ct: ct);

    public async Task<JsonArray> ChangelogAsync(string roomId, int limit = 100, CancellationToken ct = default)
    {
        var res = await SendAsync(HttpMethod.Get, $"api/rooms/{Uri.EscapeDataString(roomId)}/changelog?limit={limit}", ct: ct);
        return Jx.A(res["entries"]);
    }

    public void Dispose()
    {
        _http.Dispose();
    }
}
