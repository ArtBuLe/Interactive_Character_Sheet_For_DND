using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Data.Sqlite;

/// <summary>Пароли (PBKDF2-SHA256), токены/cookie-сессии, выбор активной комнаты и DTO пользователя/комнаты.</summary>
public static class Auth
{
    public const string CookieName = "dnd_session";
    public const long SessionTtlMs = 30L * 24 * 3600 * 1000;
    public const int Pbkdf2Iterations = 100_000;

    public static string HashPassword(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var hash = Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(password), salt, Pbkdf2Iterations, HashAlgorithmName.SHA256, 32);
        return Convert.ToBase64String(salt) + "$" + Convert.ToBase64String(hash);
    }

    public static bool VerifyPassword(string password, string? stored)
    {
        if (string.IsNullOrEmpty(stored)) return false;
        var parts = stored.Split('$');
        if (parts.Length != 2) return false;
        try
        {
            var salt = Convert.FromBase64String(parts[0]);
            var expected = Convert.FromBase64String(parts[1]);
            var actual = Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(password), salt, Pbkdf2Iterations, HashAlgorithmName.SHA256, expected.Length);
            return CryptographicOperations.FixedTimeEquals(actual, expected);
        }
        catch { return false; }
    }

    public static string NewToken() => Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();

    public static void SetSessionCookie(HttpContext ctx, string token, long expiresAt)
    {
        ctx.Response.Cookies.Append(CookieName, token, new CookieOptions
        {
            HttpOnly = true,
            SameSite = SameSiteMode.Lax,
            Path = "/",
            Expires = DateTimeOffset.FromUnixTimeMilliseconds(expiresAt),
            IsEssential = true,
            Secure = false
        });
    }

    public static void ClearSessionCookie(HttpContext ctx)
    {
        ctx.Response.Cookies.Delete(CookieName, new CookieOptions
        {
            HttpOnly = true,
            SameSite = SameSiteMode.Lax,
            Path = "/",
            Secure = false
        });
    }

    public static string? GetToken(HttpContext ctx)
    {
        var auth = ctx.Request.Headers.Authorization.ToString();
        if (!string.IsNullOrWhiteSpace(auth))
        {
            var a = auth.Trim();
            if (a.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
            {
                var t = a.Substring(7).Trim();
                if (t.Length > 0) return t;
            }
        }
        var c = ctx.Request.Cookies[CookieName];
        return string.IsNullOrWhiteSpace(c) ? null : c.Trim();
    }

    public static AuthSession? TryGetSession(HttpContext ctx)
    {
        var token = GetToken(ctx);
        if (token == null) return null;
        using var con = Db.Open();
        return LoadSession(con, token);
    }

    public static AuthSession LoadSession(SqliteConnection con, string token)
    {
        AuthSession? s = null;
        using (var cmd = con.CreateCommand())
        {
            cmd.CommandText = @"SELECT s.token, s.user_id, s.room_id, s.character_id, s.role, s.expires_at,
                                       u.username, COALESCE(NULLIF(u.display_name, ''), u.username), COALESCE(u.role_hint, 'player')
                                FROM auth_sessions s JOIN users u ON u.id = s.user_id WHERE s.token = $t";
            cmd.Parameters.AddWithValue("$t", token);
            using var rd = cmd.ExecuteReader();
            if (rd.Read())
            {
                s = new AuthSession
                {
                    Token = rd.GetString(0), UserId = rd.GetString(1),
                    RoomId = rd.IsDBNull(2) ? null : rd.GetString(2),
                    CharacterId = rd.IsDBNull(3) ? null : rd.GetString(3),
                    Role = rd.IsDBNull(4) ? null : rd.GetString(4),
                    ExpiresAt = rd.GetInt64(5),
                    Username = rd.GetString(6), DisplayName = rd.GetString(7), RoleHint = rd.GetString(8)
                };
            }
        }
        if (s == null) return null;
        if (s.ExpiresAt < Db.NowMs())
        {
            using var del = con.CreateCommand();
            del.CommandText = "DELETE FROM auth_sessions WHERE token = $t";
            del.Parameters.AddWithValue("$t", token);
            del.ExecuteNonQuery();
            return null;
        }
        // Сессия могла устареть по членству/роли — приводим к фактическому состоянию комнаты.
        if (!string.IsNullOrEmpty(s.RoomId))
        {
            var actual = Db.GetRoomRole(con, s.RoomId!, s.UserId);
            if (actual == null)
            {
                s.RoomId = null; s.Role = null; s.CharacterId = null;
                Db.SetSessionRoom(con, s.Token, null, null, null);
            }
            else
            {
                s.Role = actual;
                if (actual == "master") s.CharacterId = null;
            }
        }
        return s;
    }

    public static AuthSession Require(HttpContext ctx)
    {
        return TryGetSession(ctx) ?? throw new ApiException(401, "Требуется вход. Войдите в игру.");
    }

    public static string CreateSession(SqliteConnection con, string userId, string? roomId, string? role, string? characterId)
    {
        var token = NewToken();
        long now = Db.NowMs();
        long expires = now + SessionTtlMs;
        using (var clean = con.CreateCommand())
        {
            clean.CommandText = "DELETE FROM auth_sessions WHERE expires_at < $now";
            clean.Parameters.AddWithValue("$now", now);
            clean.ExecuteNonQuery();
        }
        using (var cmd = con.CreateCommand())
        {
            cmd.CommandText = @"INSERT INTO auth_sessions (token, user_id, room_id, character_id, role, created_at, expires_at)
                                VALUES ($t, $u, $r, $c, $role, $now, $exp)";
            cmd.Parameters.AddWithValue("$t", token);
            cmd.Parameters.AddWithValue("$u", userId);
            cmd.Parameters.AddWithValue("$r", (object?)roomId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$c", (object?)characterId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$role", (object?)role ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$now", now);
            cmd.Parameters.AddWithValue("$exp", expires);
            cmd.ExecuteNonQuery();
        }
        return token;
    }

    public static JsonObject UserJson(UserRec u) => new()
    {
        ["id"] = u.Id, ["username"] = u.Username,
        ["displayName"] = u.DisplayName.Length > 0 ? u.DisplayName : u.Username,
        ["role"] = u.RoleHint
    };

    public static JsonObject SessionJson(string roomId, string role, string? characterId, string userId, string username) => new()
    {
        ["roomId"] = roomId, ["role"] = role,
        ["characterId"] = characterId == null ? null : JsonValue.Create(characterId),
        ["userId"] = userId, ["username"] = username
    };

    public static JsonObject SessionJson(AuthSession s, string roomId, string role, string? characterId) =>
        SessionJson(roomId, role, characterId, s.UserId, s.Username);

    /// <summary>Выбор активной комнаты при логине: прошлая сессия → демо-комната → первая доступная.</summary>
    public static (string? RoomId, string? Role, string? CharacterId) AutoPick(SqliteConnection con, UserRec user)
    {
        // 1) прошлая живая сессия с комнатой
        try
        {
            using var cmd = con.CreateCommand();
            cmd.CommandText = @"SELECT room_id, character_id FROM auth_sessions
                                WHERE user_id = $u AND room_id IS NOT NULL AND expires_at > $now
                                ORDER BY created_at DESC, rowid DESC LIMIT 1";
            cmd.Parameters.AddWithValue("$u", user.Id);
            cmd.Parameters.AddWithValue("$now", Db.NowMs());
            using var rd = cmd.ExecuteReader();
            if (rd.Read())
            {
                var rid = rd.GetString(0);
                var actual = Db.GetRoomRole(con, rid, user.Id);
                if (actual != null)
                {
                    var prevChar = rd.IsDBNull(1) ? null : rd.GetString(1);
                    var room = Db.GetRoom(con, rid)!;
                    string? cid = null;
                    if (actual == "player")
                    {
                        var st = StateService.LoadState(con, room).State;
                        cid = StateService.ResolveOwnChar(st, user.Id, prevChar);
                    }
                    return (rid, actual, cid);
                }
            }
        }
        catch { }

        // 2) доступные комнаты: демо-кампания в приоритете
        var rooms = Db.ListUserRooms(con, user.Id);
        var pick = rooms.FirstOrDefault(r => r.Id == "demo-campaign") ?? rooms.FirstOrDefault();
        if (pick == null) return (null, null, null);
        string? characterId = null;
        if (pick.Role == "player")
        {
            var st = StateService.LoadState(con, pick).State;
            characterId = StateService.ResolveOwnChar(st, user.Id, null);
        }
        return (pick.Id, pick.Role, characterId);
    }

    private static string HpBand(JsonObject c)
    {
        long cur = J.L(c["hpCur"], 0), max = J.L(c["hpMax"], 0);
        if (cur <= 0) return "при смерти";
        if (max <= 0) return "ранен";
        return cur >= max ? "цел" : "ранен";
    }

    /// <summary>DTO комнаты для лобби: inviteCode — только мастеру.</summary>
    public static JsonObject BuildRoomJson(SqliteConnection con, RoomRec room, string userId, string role)
    {
        var st = StateService.LoadState(con, room, createIfMissing: false).State;
        var charsOut = new JsonArray();
        var nameCache = new Dictionary<string, string>();
        foreach (var c in J.Arr(st["chars"]).OfType<JsonObject>())
        {
            var o = new JsonObject();
            foreach (var k in new[] { "id", "name", "race", "cls", "subclass", "level", "portrait", "img", "ownerId", "conditions" })
                if (c.ContainsKey(k)) o[k] = c[k]?.DeepClone();
            o["hpBand"] = HpBand(c);
            long cur = J.L(c["hpCur"], 0), max = J.L(c["hpMax"], 0);
            o["hpApproxPct"] = max > 0 ? (int)Math.Round(Math.Clamp((double)cur / max, 0, 1) * 100, MidpointRounding.AwayFromZero) : 0;
            var owner = J.S(c["ownerId"], "");
            if (owner.Length > 0)
            {
                if (!nameCache.TryGetValue(owner, out var dn)) { dn = Db.UserDisplayName(con, owner); nameCache[owner] = dn; }
                if (dn.Length > 0) o["ownerName"] = dn;
            }
            charsOut.Add(o);
        }
        var gameDay = Math.Max(1, J.L(st["gameDay"], room.GameDay));
        var j = new JsonObject
        {
            ["id"] = room.Id,
            ["name"] = room.Name,
            ["mode"] = room.Mode,
            ["system"] = room.System,
            ["description"] = room.Description,
            ["gameDay"] = gameDay,
            ["role"] = role,
            ["isOwner"] = room.MasterId == userId,
            ["joined"] = role == "master" || role == "player",
            ["masterId"] = room.MasterId,
            ["characters"] = charsOut,
            ["charactersCount"] = charsOut.Count,
            ["masterName"] = room.MasterName
        };
        if (role == "master") j["inviteCode"] = room.InviteCode;
        return j;
    }

    public static JsonArray BuildRooms(SqliteConnection con, string userId)
    {
        var arr = new JsonArray();
        foreach (var room in Db.ListAllRooms(con, userId))
        {
            try { arr.Add(BuildRoomJson(con, room, userId, room.Role)); }
            catch (Exception ex) { Console.Error.WriteLine("[rooms] не удалось собрать комнату " + room.Id + ": " + ex.Message); }
        }
        return arr;
    }
}

public sealed class AuthSession
{
    public string Token { get; set; } = "";
    public string UserId { get; set; } = "";
    public string Username { get; set; } = "";
    public string DisplayName { get; set; } = "";
    public string RoleHint { get; set; } = "player";
    public string? RoomId { get; set; }
    public string? Role { get; set; }
    public string? CharacterId { get; set; }
    public long ExpiresAt { get; set; }
}

/// <summary>Чтение JSON-тела запроса с единым форматом ошибок.</summary>
public static class ApiBody
{
    public static async Task<JsonObject?> ReadOptionalAsync(HttpContext ctx)
    {
        using var reader = new StreamReader(ctx.Request.Body, Encoding.UTF8);
        var text = await reader.ReadToEndAsync();
        if (string.IsNullOrWhiteSpace(text)) return null;
        JsonNode? node;
        try { node = JsonNode.Parse(text); }
        catch (JsonException) { throw new ApiException(400, "Некорректный JSON в теле запроса."); }
        if (node == null) return null;
        if (node is not JsonObject obj) throw new ApiException(400, "Тело запроса должно быть JSON-объектом.");
        return obj;
    }

    public static async Task<JsonObject> ReadAsync(HttpContext ctx)
    {
        var obj = await ReadOptionalAsync(ctx);
        if (obj == null) throw new ApiException(400, "Пустое тело запроса: ожидается JSON-объект.");
        return obj;
    }
}

/// <summary>Маршруты аутентификации, комнат, входа и создания персонажа.</summary>
public static class AuthApi
{
    public static void Map(WebApplication app)
    {
        // ВАЖНО: у обработчика не должно быть сигнатуры RequestDelegate (HttpContext) -> Task,
        // иначе Minimal API выберет перегрузку RequestDelegate и потеряет возвращаемый IResult.
        // Дополнительный параметр CancellationToken гарантирует выбор перегрузки Delegate/RequestHandler.
        app.MapPost("/api/auth/demo", (HttpContext ctx, CancellationToken ct) => Demo(ctx));
        app.MapPost("/api/auth/login", (HttpContext ctx, CancellationToken ct) => Login(ctx));
        app.MapPost("/api/auth/register", (HttpContext ctx, CancellationToken ct) => Register(ctx));
        app.MapPost("/api/auth/logout", (HttpContext ctx, CancellationToken ct) => Logout(ctx));
        app.MapGet("/api/auth/me", (HttpContext ctx, CancellationToken ct) => Me(ctx));
        app.MapPost("/api/rooms", (HttpContext ctx, CancellationToken ct) => CreateRoom(ctx));
        app.MapPost("/api/rooms/join", (HttpContext ctx, CancellationToken ct) => JoinRoom(ctx));
        app.MapPost("/api/rooms/{roomId}/enter", (HttpContext ctx, string roomId, CancellationToken ct) => EnterRoom(ctx, roomId));
        app.MapPost("/api/rooms/{roomId}/role", (HttpContext ctx, string roomId, CancellationToken ct) => ChooseRole(ctx, roomId));
        app.MapPost("/api/rooms/{roomId}/characters", (HttpContext ctx, string roomId, CancellationToken ct) => CreateCharacter(ctx, roomId));
    }

    private static IResult Json(JsonObject o) => Results.Json(o, J.Opts);

    private static async Task<IResult> Demo(HttpContext ctx)
    {
        var body = await ApiBody.ReadAsync(ctx);
        var role = J.S(body["role"], "player").Trim().ToLowerInvariant();
        if (role != "master" && role != "player")
            throw new ApiException(400, "Неизвестная роль. Допустимо: master или player.");
        using var con = Db.Open();
        var username = role == "master" ? "master" : "player";
        var user = Db.GetUserByUsername(con, username) ?? throw new ApiException(500, "Демо-аккаунт не найден. Перезапустите сервер.");
        var room = Db.GetRoom(con, "demo-campaign") ?? throw new ApiException(500, "Демо-комната не найдена. Перезапустите сервер.");
        // на всякий случай гарантируем членство демо-пользователей
        if (room.MasterId == user.Id)
        {
            using var m = con.CreateCommand();
            m.CommandText = "INSERT OR IGNORE INTO room_members (room_id, user_id, role) VALUES ($r, $u, 'master')";
            m.Parameters.AddWithValue("$r", room.Id); m.Parameters.AddWithValue("$u", user.Id); m.ExecuteNonQuery();
        }
        string? charId = null;
        if (role == "player")
        {
            var st = StateService.LoadState(con, room).State;
            charId = StateService.ResolveOwnChar(st, user.Id, null);
            if (charId == null && StateService.FindChar(st, "c1") != null) charId = "c1";
        }
        var token = Auth.CreateSession(con, user.Id, room.Id, role, charId);
        var sess = new AuthSession
        {
            Token = token, UserId = user.Id, Username = user.Username, DisplayName = user.DisplayName, RoleHint = user.RoleHint,
            RoomId = room.Id, Role = role, CharacterId = charId, ExpiresAt = Db.NowMs() + Auth.SessionTtlMs
        };
        Auth.SetSessionCookie(ctx, token, sess.ExpiresAt);
        return Json(new JsonObject
        {
            ["ok"] = true, ["token"] = token, ["user"] = Auth.UserJson(user),
            ["session"] = Auth.SessionJson(sess, room.Id, role, charId),
            ["rooms"] = Auth.BuildRooms(con, user.Id)
        });
    }

    private static async Task<IResult> Login(HttpContext ctx)
    {
        var body = await ApiBody.ReadAsync(ctx);
        var username = J.S(body["username"], "").Trim();
        var password = J.S(body["password"], "");
        if (username.Length == 0 || password.Length == 0)
            throw new ApiException(400, "Введите логин и пароль.");
        using var con = Db.Open();
        var user = Db.GetUserByUsername(con, username);
        if (user == null || !Auth.VerifyPassword(password, user.PasswordHash))
            throw new ApiException(401, "Неверный логин или пароль.");
        var auto = Auth.AutoPick(con, user);
        var token = Auth.CreateSession(con, user.Id, auto.RoomId, auto.Role, auto.CharacterId);
        var sess = new AuthSession
        {
            Token = token, UserId = user.Id, Username = user.Username, DisplayName = user.DisplayName, RoleHint = user.RoleHint,
            RoomId = auto.RoomId, Role = auto.Role, CharacterId = auto.CharacterId, ExpiresAt = Db.NowMs() + Auth.SessionTtlMs
        };
        Auth.SetSessionCookie(ctx, token, sess.ExpiresAt);
        return Json(new JsonObject
        {
            ["ok"] = true, ["token"] = token, ["user"] = Auth.UserJson(user),
            ["session"] = auto.RoomId != null && auto.Role != null
                ? Auth.SessionJson(sess, auto.RoomId, auto.Role, auto.CharacterId)
                : null,
            ["rooms"] = Auth.BuildRooms(con, user.Id)
        });
    }

    private static async Task<IResult> Register(HttpContext ctx)
    {
        var body = await ApiBody.ReadAsync(ctx);
        var username = J.S(body["username"], "").Trim();
        var password = J.S(body["password"], "");
        var displayName = J.S(body["displayName"], "").Trim();
        if (username.Length < 3) throw new ApiException(400, "Логин должен быть не короче 3 символов.");
        if (username.Length > 40) throw new ApiException(400, "Логин слишком длинный (до 40 символов).");
        if (username.Any(ch => !(char.IsLetterOrDigit(ch) || ch == '_' || ch == '-' || ch == '.')))
            throw new ApiException(400, "Логин может содержать только буквы, цифры, _, - и .");
        if (password.Length < 4) throw new ApiException(400, "Пароль должен быть не короче 4 символов.");
        if (password.Length > 200) throw new ApiException(400, "Слишком длинный пароль.");
        if (displayName.Length == 0) displayName = username;
        if (displayName.Length > 60) throw new ApiException(400, "Имя слишком длинное (до 60 символов).");

        using var con = Db.Open();
        if (Db.UsernameExists(con, username))
            throw new ApiException(409, "Этот логин уже занят. Придумайте другой.", "username_taken");
        var id = "u-" + Guid.NewGuid().ToString("N")[..12];
        var hash = Auth.HashPassword(password);
        try
        {
            using (var cmd = con.CreateCommand())
            {
                cmd.CommandText = @"INSERT INTO users (id, username, password_hash, display_name, role_hint, created_at)
                                    VALUES ($id, $u, $h, $d, 'player', $now)";
                cmd.Parameters.AddWithValue("$id", id);
                cmd.Parameters.AddWithValue("$u", username);
                cmd.Parameters.AddWithValue("$h", hash);
                cmd.Parameters.AddWithValue("$d", displayName);
                cmd.Parameters.AddWithValue("$now", Db.NowMs());
                cmd.ExecuteNonQuery();
            }
        }
        catch (SqliteException ex) when (ex.Message.Contains("UNIQUE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ApiException(409, "Этот логин уже занят. Придумайте другой.", "username_taken");
        }
        var user = Db.GetUserById(con, id)!;
        var token = Auth.CreateSession(con, id, null, null, null);
        var expires = Db.NowMs() + Auth.SessionTtlMs;
        Auth.SetSessionCookie(ctx, token, expires);
        return Json(new JsonObject
        {
            ["ok"] = true, ["token"] = token, ["user"] = Auth.UserJson(user), ["session"] = null, ["rooms"] = new JsonArray()
        });
    }

    private static async Task<IResult> Logout(HttpContext ctx)
    {
        await ApiBody.ReadOptionalAsync(ctx);
        var token = Auth.GetToken(ctx);
        if (!string.IsNullOrEmpty(token))
        {
            using var con = Db.Open();
            using var cmd = con.CreateCommand();
            cmd.CommandText = "DELETE FROM auth_sessions WHERE token = $t";
            cmd.Parameters.AddWithValue("$t", token);
            cmd.ExecuteNonQuery();
        }
        Auth.ClearSessionCookie(ctx);
        return Json(new JsonObject { ["ok"] = true });
    }

    private static IResult Me(HttpContext ctx)
    {
        var sess = Auth.TryGetSession(ctx);
        if (sess == null) return Json(new JsonObject { ["authenticated"] = false });
        using var con = Db.Open();
        var user = Db.GetUserById(con, sess.UserId);
        if (user == null) return Json(new JsonObject { ["authenticated"] = false });

        string? roomId = sess.RoomId, role = null, charId = null;
        if (!string.IsNullOrEmpty(roomId))
        {
            var room = Db.GetRoom(con, roomId!);
            var actual = room != null ? Db.GetRoomRole(con, roomId!, user.Id) : null;
            if (room != null && actual != null)
            {
                role = actual;
                if (actual == "master") charId = null;
                else
                {
                    var st = StateService.LoadState(con, room).State;
                    charId = StateService.ResolveOwnChar(st, user.Id, sess.CharacterId);
                }
                if (charId != sess.CharacterId || role != sess.Role)
                    Db.SetSessionRoom(con, sess.Token, roomId, role, charId);
            }
            else
            {
                roomId = null;
                Db.SetSessionRoom(con, sess.Token, null, null, null);
            }
        }
        JsonObject? sessionJson = roomId != null && role != null
            ? Auth.SessionJson(sess, roomId, role, charId)
            : null;
        return Json(new JsonObject
        {
            ["authenticated"] = true,
            ["user"] = Auth.UserJson(user),
            ["session"] = sessionJson,
            ["rooms"] = Auth.BuildRooms(con, user.Id)
        });
    }

    private static async Task<IResult> CreateRoom(HttpContext ctx)
    {
        var sess = Auth.Require(ctx);
        var body = await ApiBody.ReadAsync(ctx);
        using var con = Db.Open();
        var user = Db.GetUserById(con, sess.UserId) ?? throw new ApiException(401, "Пользователь не найден.");
        // Любой зарегистрированный пользователь может создать комнату и стать её мастером.

        var name = J.S(body["name"], "").Trim();
        if (name.Length == 0) throw new ApiException(400, "Введите название комнаты.");
        if (name.Length > 80) throw new ApiException(400, "Название комнаты слишком длинное (до 80 символов).");
        var mode = J.S(body["mode"], "campaign").Trim().ToLowerInvariant();
        if (mode != "campaign" && mode != "oneshot") mode = "campaign";
        var system = J.S(body["system"], "D&D 2024").Trim();
        if (system.Length == 0) system = "D&D 2024";
        if (system.Length > 80) system = system[..80];
        var description = J.S(body["description"], "").Trim();
        if (description.Length > 1000) throw new ApiException(400, "Описание комнаты слишком длинное (до 1000 символов).");

        var now = Db.NowMs();
        var roomId = "room-" + Guid.NewGuid().ToString("N")[..10];
        var invite = Db.NewInviteCode(con);
        var room = new RoomRec
        {
            Id = roomId, MasterId = user.Id, Name = name, Mode = mode, System = system, Description = description,
            InviteCode = invite, GameDay = 1, CreatedAt = now,
            MasterName = user.DisplayName.Length > 0 ? user.DisplayName : user.Username, Role = "master"
        };
        using (var cmd = con.CreateCommand())
        {
            cmd.CommandText = @"INSERT INTO rooms (id, master_id, name, mode, invite_code, game_day, settings_json, system, description, created_at)
                                VALUES ($id, $m, $n, $mode, $inv, 1, '{}', $sys, $desc, $now)";
            cmd.Parameters.AddWithValue("$id", roomId);
            cmd.Parameters.AddWithValue("$m", user.Id);
            cmd.Parameters.AddWithValue("$n", name);
            cmd.Parameters.AddWithValue("$mode", mode);
            cmd.Parameters.AddWithValue("$inv", invite);
            cmd.Parameters.AddWithValue("$sys", system);
            cmd.Parameters.AddWithValue("$desc", description);
            cmd.Parameters.AddWithValue("$now", now);
            cmd.ExecuteNonQuery();
        }
        using (var cmd = con.CreateCommand())
        {
            cmd.CommandText = "INSERT INTO room_members (room_id, user_id, role) VALUES ($r, $u, 'master')";
            cmd.Parameters.AddWithValue("$r", roomId);
            cmd.Parameters.AddWithValue("$u", user.Id);
            cmd.ExecuteNonQuery();
        }
        var state = StateService.BuildInitialState(room);
        StateService.SaveStateRow(con, roomId, state, 1, now);
        // Создатель сразу получает активную комнату (фронт затем вызывает enter — он идемпотентен).
        Db.SetSessionRoom(con, sess.Token, roomId, "master", null);

        return Json(new JsonObject
        {
            ["ok"] = true,
            ["room"] = Auth.BuildRoomJson(con, room, user.Id, "master")
        });
    }

    private static async Task<IResult> JoinRoom(HttpContext ctx)
    {
        var sess = Auth.Require(ctx);
        var body = await ApiBody.ReadAsync(ctx);
        var invite = J.S(body["inviteCode"], "").Trim();
        if (invite.Length == 0) throw new ApiException(400, "Введите код приглашения.");
        using var con = Db.Open();
        var roomId = Db.GetRoomByInvite(con, invite);
        if (roomId == null) throw new ApiException(404, "Комната с таким кодом приглашения не найдена.");
        var room = Db.GetRoom(con, roomId)!;
        var role = Db.GetRoomRole(con, roomId, sess.UserId);
        if (role == null)
        {
            using var cmd = con.CreateCommand();
            cmd.CommandText = "INSERT OR IGNORE INTO room_members (room_id, user_id, role) VALUES ($r, $u, 'player')";
            cmd.Parameters.AddWithValue("$r", roomId);
            cmd.Parameters.AddWithValue("$u", sess.UserId);
            cmd.ExecuteNonQuery();
            role = "player";
        }
        string? charId = null;
        if (role == "player")
        {
            var st = StateService.LoadState(con, room).State;
            charId = StateService.ResolveOwnChar(st, sess.UserId, null);
        }
        Db.SetSessionRoom(con, sess.Token, roomId, role, charId);
        return Json(new JsonObject
        {
            ["ok"] = true,
            ["room"] = Auth.BuildRoomJson(con, room, sess.UserId, role)
        });
    }

    private static async Task<IResult> EnterRoom(HttpContext ctx, string roomId)
    {
        var sess = Auth.Require(ctx);
        var body = await ApiBody.ReadOptionalAsync(ctx) ?? new JsonObject();
        using var con = Db.Open();
        var room = Db.GetRoom(con, roomId) ?? throw new ApiException(404, "Комната не найдена.");
        var role = Db.GetRoomRole(con, roomId, sess.UserId);
        if (role == null) throw new ApiException(403, "Вы не участник этой комнаты. Вступите по коду приглашения.");

        string? charId = null;
        if (role == "player")
        {
            var st = StateService.LoadState(con, room).State;
            var requested = J.S(body["characterId"], "").Trim();
            var owned = J.Arr(st["chars"]).OfType<JsonObject>()
                .Where(c => J.S(c["ownerId"]) == sess.UserId).ToList();
            if (requested.Length > 0)
            {
                var pick = owned.FirstOrDefault(c => J.S(c["id"]) == requested);
                if (pick == null)
                    throw new ApiException(400, "Персонаж не найден или не принадлежит вам в этой комнате.", "invalid_character");
                charId = requested;
            }
            else
            {
                var first = owned.FirstOrDefault();
                if (first == null)
                    throw new ApiException(400, "У вас пока нет персонажа в этой комнате. Создайте его, чтобы войти.", "no_character");
                charId = J.S(first["id"]);
            }
        }
        Db.SetSessionRoom(con, sess.Token, roomId, role, charId);
        return Json(new JsonObject
        {
            ["ok"] = true,
            ["session"] = Auth.SessionJson(sess, roomId, role, charId)
        });
    }

    /// <summary>Выбор роли в комнате: создатель может быть мастером, остальные — игроками.</summary>
    private static async Task<IResult> ChooseRole(HttpContext ctx, string roomId)
    {
        var sess = Auth.Require(ctx);
        var body = await ApiBody.ReadAsync(ctx);
        var want = J.S(body["role"], "").Trim().ToLowerInvariant();
        if (want != "master" && want != "player")
            throw new ApiException(400, "Выберите роль: мастер или игрок.", "invalid_role");
        using var con = Db.Open();
        var room = Db.GetRoom(con, roomId) ?? throw new ApiException(404, "Комната не найдена.");
        if (want == "master" && room.MasterId != sess.UserId)
            throw new ApiException(403, "Мастером этой комнаты может быть только её создатель. Выберите роль игрока или создайте свою комнату.", "master_only");

        Db.SetRoomRole(con, roomId, sess.UserId, want);
        string? charId = null;
        if (want == "player")
        {
            var owned = J.Arr(StateService.LoadState(con, room).State["chars"]).OfType<JsonObject>()
                .Where(c => J.S(c["ownerId"]) == sess.UserId).ToList();
            var requested = J.S(body["characterId"], "").Trim();
            if (requested.Length > 0)
            {
                if (owned.All(c => J.S(c["id"]) != requested))
                    throw new ApiException(400, "Персонаж не найден или не принадлежит вам в этой комнате.", "invalid_character");
                charId = requested;
            }
            else if (owned.Count > 0)
            {
                charId = StateService.ResolveOwnChar(StateService.LoadState(con, room).State, sess.UserId, null);
            }
        }
        Db.SetSessionRoom(con, sess.Token, roomId, want, charId);
        return Json(new JsonObject
        {
            ["ok"] = true,
            ["role"] = want,
            ["characterId"] = charId,
            ["needsCharacter"] = want == "player" && charId == null,
            ["session"] = Auth.SessionJson(sess, roomId, want, charId)
        });
    }

    private static async Task<IResult> CreateCharacter(HttpContext ctx, string roomId)
    {
        var sess = Auth.Require(ctx);
        var body = await ApiBody.ReadAsync(ctx);
        using var con = Db.Open();
        var room = Db.GetRoom(con, roomId) ?? throw new ApiException(404, "Комната не найдена.");
        var role = Db.GetRoomRole(con, roomId, sess.UserId);
        if (role == null) throw new ApiException(403, "Вы не участник этой комнаты.");

        var name = J.S(body["name"], "").Trim();
        if (name.Length == 0) throw new ApiException(400, "Введите имя персонажа.");
        if (name.Length > 80) throw new ApiException(400, "Имя персонажа слишком длинное (до 80 символов).");
        var className = J.S(body["className"], "").Trim();
        if (className.Length == 0) className = J.S(body["class"], "").Trim();
        if (className.Length == 0) className = J.S(body["cls"], "").Trim();
        var race = J.S(body["race"], "").Trim();
        if (className.Length > 60) throw new ApiException(400, "Название класса слишком длинное.");
        if (race.Length > 60) throw new ApiException(400, "Название вида слишком длинное.");

        string ownerId;
        if (role == "master")
        {
            ownerId = J.S(body["ownerId"], "").Trim();
            if (ownerId.Length == 0) ownerId = sess.UserId;
            var members = Db.RoomMemberIds(con, roomId);
            if (!members.Contains(ownerId))
                throw new ApiException(400, "ownerId должен быть участником комнаты.");
        }
        else
        {
            ownerId = sess.UserId; // игрок создаёт только своего персонажа
        }

        lock (StateService.Sync)
        {
            var loaded = StateService.LoadState(con, room);
            var state = loaded.State;
            var usedIds = new HashSet<string>(J.Arr(state["chars"]).OfType<JsonObject>().Select(c => J.S(c["id"]))
                .Concat(J.Arr(state["bestiary"]).OfType<JsonObject>().Select(b => J.S(b["id"]))));
            string newId;
            do { newId = "c-" + Guid.NewGuid().ToString("N")[..8]; } while (usedIds.Contains(newId));

            var ch = BuildNewCharacter(newId, name, className.Length > 0 ? className : "Искатель приключений", race.Length > 0 ? race : "Человек", ownerId);
            J.Arr(state["chars"]).Add(ch);

            long now = Db.NowMs();
            long version = loaded.Version + 1;
            Db.EnsureCharacterRows(con, roomId, state);
            StateService.SaveStateRow(con, roomId, state, version, now);
            var raceShown = race.Length > 0 ? race : "Человек";
            var classShown = className.Length > 0 ? className : "Искатель приключений";
            StateService.WriteLogs(con, roomId, sess.UserId, new[]
            {
                new LogRow
                {
                    EntityType = "char", EntityId = newId, EntityName = name, Action = "create",
                    Visibility = "player", TargetCharacterId = newId,
                    Text = $"Создан персонаж «{name}» ({raceShown}, {classShown}).",
                    Changes = new JsonArray(
                        new JsonObject { ["field"] = "name", ["label"] = "Имя", ["before"] = null, ["after"] = name },
                        new JsonObject { ["field"] = "ownerId", ["label"] = "Владелец", ["before"] = null, ["after"] = ownerId })
                }
            }, now);
            return Json(new JsonObject { ["ok"] = true, ["character"] = (JsonObject)ch.DeepClone() });
        }
    }

    public static JsonObject BuildNewCharacter(string id, string name, string cls, string race, string ownerId)
    {
        var att = new JsonArray();
        for (int i = 0; i < 3; i++) att.Add(new JsonObject { ["on"] = false, ["name"] = "" });
        var slots = new JsonArray();
        for (int i = 0; i < 9; i++) slots.Add(0);
        return new JsonObject
        {
            ["id"] = id, ["name"] = name, ["race"] = race, ["cls"] = cls, ["subclass"] = "", ["background"] = "",
            ["align"] = "Нейтральный", ["level"] = 1, ["xp"] = 0, ["prof"] = 2, ["inspiration"] = false,
            ["hpMax"] = 10, ["hpCur"] = 10, ["hpTemp"] = 0, ["ac"] = 10, ["speed"] = 30, ["init"] = 0,
            ["abilities"] = new JsonObject { ["str"] = 10, ["dex"] = 10, ["con"] = 10, ["int"] = 10, ["wis"] = 10, ["cha"] = 10 },
            ["saveProfs"] = new JsonArray(), ["skillProfs"] = new JsonArray(), ["expertise"] = new JsonArray(),
            ["attacks"] = new JsonArray(), ["features"] = "", ["traits"] = "", ["ideals"] = "", ["bonds"] = "",
            ["flaws"] = "", ["equipment"] = "", ["languages"] = "Общий", ["shield"] = false, ["conditions"] = "",
            ["exh"] = 0, ["goals"] = "", ["look"] = "", ["bio"] = "", ["notes"] = "", ["atkText"] = "", ["img"] = null,
            ["size"] = "medium", ["portrait"] = new JsonObject { ["icon"] = "user" },
            ["inventory"] = new JsonArray(),
            ["spells"] = new JsonObject { ["ability"] = "", ["slots"] = slots, ["list"] = new JsonArray() },
            ["coins"] = new JsonObject { ["cp"] = 0, ["sp"] = 0, ["gp"] = 10, ["ep"] = 0, ["pp"] = 0 },
            ["att"] = att,
            ["hitDice"] = "1d8", ["dicenow"] = 1, ["diemax"] = 1, ["die"] = "d8",
            ["deathS"] = new JsonObject { ["s"] = 0, ["f"] = 0 },
            ["combat"] = new JsonObject { ["res"] = new JsonArray(), ["abilities"] = new JsonArray() },
            ["defenses"] = new JsonObject { ["resist"] = new JsonArray(), ["immune"] = new JsonArray(), ["vulnerable"] = new JsonArray(), ["flat"] = 0 },
            ["ownerId"] = ownerId, ["editAllowed"] = true
        };
    }
}
