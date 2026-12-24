using System.Globalization;
using System.Net.Http;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace DndDesktop.Services;

public sealed record ServerProbeResult(bool Ok, string Message, int Rooms = 0);


public static class ServerProbe
{
    public const int DefaultServerPort = 5080;

    public static bool TryNormalize(string? input, out string baseUrl, out string error)
    {
        baseUrl = "";
        error = "";
        var text = (input ?? "").Trim();
        if (text.Length == 0)
        {
            error = "Введите адрес сервера.";
            return false;
        }
        if (text.Length > 300)
        {
            error = "Слишком длинный адрес сервера.";
            return false;
        }
        if (!Regex.IsMatch(text, @"^[a-zA-Z][a-zA-Z0-9+.-]*://"))
            text = "http://" + text;

        if (!Uri.TryCreate(text, UriKind.Absolute, out var uri) ||
            (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps) ||
            string.IsNullOrWhiteSpace(uri.Host))
        {
            error = "Адрес должен быть вида http://100.64.0.10:5080 или https://имя-сервера.";
            return false;
        }
        if (!string.IsNullOrEmpty(uri.UserInfo))
        {
            error = "Логин и пароль в адресе указывать не нужно — они вводятся в игре.";
            return false;
        }
        if (!string.IsNullOrEmpty(uri.Query) || !string.IsNullOrEmpty(uri.Fragment))
        {
            error = "Укажите только адрес и порт сервера, без параметров и якорей.";
            return false;
        }
        if (uri.AbsolutePath != "/" && uri.AbsolutePath.Length != 0)
        {
            error = "Укажите только адрес и порт сервера, без пути к странице.";
            return false;
        }

        var afterScheme = text[(text.IndexOf("://", StringComparison.Ordinal) + 3)..];
        var slash = afterScheme.IndexOf('/');
        var authority = slash >= 0 ? afterScheme[..slash] : afterScheme;
        var explicitPort = authority.StartsWith('[')
            ? authority.IndexOf("]:", StringComparison.Ordinal) >= 0
            : authority.Contains(':');

        try
        {
            var builder = new UriBuilder(uri);
            if (!explicitPort && uri.Scheme == Uri.UriSchemeHttp) builder.Port = DefaultServerPort;
            builder.Path = "/";
            builder.Query = "";
            builder.Fragment = "";
            baseUrl = builder.Uri.GetLeftPart(UriPartial.Authority);
            return true;
        }
        catch
        {
            error = "Не удалось разобрать адрес сервера.";
            return false;
        }
    }

    public static async Task<ServerProbeResult> CheckAsync(string baseUrl, CancellationToken cancellationToken = default)
    {
        try
        {
            using var handler = new SocketsHttpHandler
            {
                UseProxy = false,
                ConnectTimeout = TimeSpan.FromSeconds(5),
                PooledConnectionLifetime = TimeSpan.FromMinutes(2)
            };
            using var client = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(9) };
            using var response = await client.GetAsync(baseUrl + "/api/health", cancellationToken);
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            if (!response.IsSuccessStatusCode)
                return new ServerProbeResult(false, $"Сервер ответил HTTP {(int)response.StatusCode}. Проверьте, что это DndServerApp.");

            using var doc = JsonDocument.Parse(body);
            var root = doc.RootElement;
            var ok = root.TryGetProperty("ok", out var okEl) && okEl.ValueKind == JsonValueKind.True;
            var dbOk = root.TryGetProperty("db", out var dbEl) && dbEl.GetString() == "ok";
            if (!ok || !dbOk)
                return new ServerProbeResult(false, "Сервер ответил, но база данных недоступна или ответ неполный.");

            var rooms = root.TryGetProperty("rooms", out var roomsEl) && roomsEl.TryGetInt32(out var n) ? n : 0;
            return new ServerProbeResult(true,
                $"Сервер доступен. База данных SQLite работает. Комнат на сервере: {rooms.ToString(CultureInfo.InvariantCulture)}.", rooms);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return new ServerProbeResult(false, "Сервер не ответил за 9 секунд. Проверьте адрес, Tailscale и брандмауэр.");
        }
        catch (HttpRequestException ex)
        {
            return new ServerProbeResult(false, "Не удалось связаться с сервером: " + FriendlySocketError(ex));
        }
        catch (JsonException)
        {
            return new ServerProbeResult(false, "По этому адресу отвечает не DndServerApp (неожиданный формат /api/health).");
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return new ServerProbeResult(false, "Ошибка подключения: " + ex.Message);
        }
    }

    private static string FriendlySocketError(HttpRequestException ex)
    {
        var text = ex.Message;
        if (text.Contains("refused", StringComparison.OrdinalIgnoreCase) ||
            text.Contains("отказано", StringComparison.OrdinalIgnoreCase) ||
            text.Contains("actively refused", StringComparison.OrdinalIgnoreCase))
            return "сервер отклонил подключение (порт закрыт или сервер не запущен).";
        if (text.Contains("No such host", StringComparison.OrdinalIgnoreCase) ||
            text.Contains("не удалось найти", StringComparison.OrdinalIgnoreCase) ||
            text.Contains("host", StringComparison.OrdinalIgnoreCase) && text.Contains("unknown", StringComparison.OrdinalIgnoreCase))
            return "адрес не найден. Проверьте имя устройства или IP в Tailscale.";
        return ex.InnerException?.Message ?? ex.Message;
    }
}
