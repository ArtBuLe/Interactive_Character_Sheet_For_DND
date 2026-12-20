using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Data.Sqlite;

/// <summary>Единое API комнаты: state GET/PUT, changelog, кубы, покупки, день/ресток, генерация НПС, события, уровни, health.</summary>
public static class UnifiedApi
{
    private static IResult Json(JsonObject o) => Results.Json(o, J.Opts);

    private static (AuthSession Sess, UserRec User, RoomRec Room, string Role) Access(SqliteConnection con, HttpContext ctx, string roomId)
    {
        var sess = Auth.Require(ctx);
        var user = Db.GetUserById(con, sess.UserId) ?? throw new ApiException(401, "Пользователь не найден. Войдите снова.");
        var room = Db.GetRoom(con, roomId) ?? throw new ApiException(404, "Комната не найдена.");
        var role = Db.GetRoomRole(con, roomId, user.Id) ?? throw new ApiException(403, "Вы не участник этой комнаты.");
        return (sess, user, room, role);
    }

    private static void RequireMaster(string role)
    {
        if (role != "master")
            throw new ApiException(403, "Действие доступно только мастеру комнаты.");
    }

    private static string DisplayName(AuthSession s) => s.DisplayName.Length > 0 ? s.DisplayName : s.Username;

    /// <summary>Представление сессии для state.session / ответа (не сохраняется в БД).</summary>
    private static JsonObject SessionView(string roomId, string role, string? charId, AuthSession s) => new()
    {
        ["roomId"] = roomId,
        ["role"] = role,
        ["characterId"] = charId == null ? null : JsonValue.Create(charId),
        ["userId"] = s.UserId,
        ["username"] = s.Username
    };

    /// <summary>Авто-ресток/пассивная пустота перед записью: тик применяется к state, версия растёт на 1, если тик был.</summary>
    private static void TickBeforeWrite(RoomRec room, JsonObject state, long now, ref long version, List<LogRow> tickLogs)
    {
        if (StateService.RunTick(state, room, tickLogs, now, out _)) version++;
    }

    private static void FlushLogs(SqliteConnection con, string roomId, string? actorId, long now, List<LogRow> tickLogs, List<LogRow> opLogs, JsonObject state)
    {
        Db.EnsureCharacterRows(con, roomId, state);
        if (tickLogs.Count > 0) StateService.WriteLogs(con, roomId, null, tickLogs, now);
        if (opLogs.Count > 0) StateService.WriteLogs(con, roomId, actorId, opLogs, now);
    }

    private static void SyncRoomDay(SqliteConnection con, string roomId, JsonObject state)
    {
        Db.UpdateRoomGameDay(con, roomId, Math.Max(1, J.L(state["gameDay"], 1)));
    }

    private static bool TryInteger(JsonNode? n, out long value)
    {
        value = 0;
        if (n is not JsonValue v) return false;
        try { if (v.TryGetValue<long>(out var l)) { value = l; return true; } } catch { }
        try
        {
            if (v.TryGetValue<double>(out var d) && !double.IsNaN(d) && !double.IsInfinity(d) && d == Math.Floor(d) && d >= long.MinValue && d <= long.MaxValue)
            { value = (long)d; return true; }
        }
        catch { }
        return false;
    }

    public static void Map(WebApplication app)
    {
        app.MapGet("/api/health", Health);
        app.MapGet("/api/rooms/{roomId}/state", GetState);
        app.MapPut("/api/rooms/{roomId}/state", PutState);
        app.MapGet("/api/rooms/{roomId}/changelog", GetChangelog);
        app.MapPost("/api/rooms/{roomId}/dice/roll", DiceRoll);
        app.MapPost("/api/rooms/{roomId}/buy", Buy);
        app.MapPost("/api/rooms/{roomId}/next-day", NextDay);
        app.MapPost("/api/rooms/{roomId}/randomize-shop", RandomizeShop);
        app.MapPost("/api/rooms/{roomId}/generate-npc", GenerateNpc);
        app.MapPost("/api/rooms/{roomId}/event-draw", EventDraw);
        app.MapPost("/api/rooms/{roomId}/level-up", LevelUp);
    }

    // =====================================================================
    //  Health
    // =====================================================================

    private static IResult Health(HttpContext ctx)
    {
        try
        {
            using var con = Db.Open();
            var rooms = Db.CountRooms(con);
            using (var cmd = con.CreateCommand()) { cmd.CommandText = "SELECT 1"; cmd.ExecuteScalar(); }
            return Json(new JsonObject { ["ok"] = true, ["now"] = Db.NowMs(), ["rooms"] = rooms, ["db"] = "ok" });
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("[health] " + ex.Message);
            return Results.Json(new JsonObject { ["ok"] = false, ["now"] = Db.NowMs(), ["rooms"] = 0, ["db"] = "error", ["error"] = "База данных недоступна" }, J.Opts, statusCode: 500);
        }
    }

    // =====================================================================
    //  GET /api/rooms/{id}/state
    // =====================================================================

    private static IResult GetState(HttpContext ctx, string roomId)
    {
        var sess = Auth.Require(ctx);
        using var con = Db.Open();
        var room = Db.GetRoom(con, roomId) ?? throw new ApiException(404, "Комната не найдена.");
        var role = Db.GetRoomRole(con, roomId, sess.UserId) ?? throw new ApiException(403, "Вы не участник этой комнаты.");

        lock (StateService.Sync)
        {
            var loaded = StateService.LoadState(con, room);
            var state = loaded.State;
            long version = loaded.Version;
            long now = Db.NowMs();
            var tickLogs = new List<LogRow>();
            bool ticked = StateService.RunTick(state, room, tickLogs, now, out var gameDay);
            if (ticked)
            {
                version++;
                Db.EnsureCharacterRows(con, roomId, state);
                StateService.SaveStateRow(con, roomId, state, version, now);
                StateService.WriteLogs(con, roomId, null, tickLogs, now);
                Db.UpdateRoomGameDay(con, roomId, gameDay);
            }

            string? charId = null;
            JsonObject outState;
            if (role == "master")
            {
                outState = state;
            }
            else
            {
                charId = StateService.ResolveOwnChar(state, sess.UserId, sess.CharacterId);
                outState = StateService.SanitizeForPlayer(state, room, sess.UserId, sess.Username, charId);
            }
            // state.session при отдаче (в БД не хранится): для мастера characterId=null, для игрока — свой PC.
            var view = SessionView(roomId, role, role == "master" ? null : charId, sess);
            outState["session"] = view.DeepClone();
            return Json(new JsonObject
            {
                ["ok"] = true, ["version"] = version, ["gameDay"] = gameDay, ["role"] = role,
                ["charId"] = charId == null ? null : JsonValue.Create(charId), ["session"] = view, ["state"] = outState
            });
        }
    }

    // =====================================================================
    //  PUT /api/rooms/{id}/state
    // =====================================================================

    private static async Task<IResult> PutState(HttpContext ctx, string roomId)
    {
        var sess = Auth.Require(ctx);
        var body = await ApiBody.ReadAsync(ctx);
        if (body["state"] is not JsonObject incoming)
            throw new ApiException(400, "Поле state должно быть JSON-объектом.");
        long? clientVersion = null;
        if (body["version"] != null && TryInteger(body["version"], out var cv)) clientVersion = cv;

        using var con = Db.Open();
        var room = Db.GetRoom(con, roomId) ?? throw new ApiException(404, "Комната не найдена.");
        var role = Db.GetRoomRole(con, roomId, sess.UserId) ?? throw new ApiException(403, "Вы не участник этой комнаты.");

        lock (StateService.Sync)
        {
            var loaded = StateService.LoadState(con, room);
            var state = loaded.State;
            long tickVersion = loaded.Version;
            long now = Db.NowMs();
            var tickLogs = new List<LogRow>();
            bool ticked = StateService.RunTick(state, room, tickLogs, now, out var gameDay);
            if (ticked) tickVersion++;

            // Конфликт версий: сравниваем с версией, которую клиент видел до тика (сам тик конфликтом не считается).
            if (clientVersion.HasValue && clientVersion.Value < loaded.Version)
            {
                JsonObject conflictState = role == "master"
                    ? state
                    : StateService.SanitizeForPlayer(state, room, sess.UserId, sess.Username, StateService.ResolveOwnChar(state, sess.UserId, sess.CharacterId));
                throw new ApiException(409, "conflict", null, new JsonObject
                {
                    ["version"] = tickVersion,
                    ["gameDay"] = gameDay,
                    ["role"] = role,
                    ["state"] = conflictState
                });
            }

            if (role == "master")
            {
                var memberIds = new HashSet<string>(Db.RoomMemberIds(con, roomId)) { room.MasterId };
                var newState = StateService.BuildMasterState(state, incoming, room, memberIds, sess.UserId, now);
                var opLogs = new List<LogRow>();
                var castChars = StateService.ProcessPendingCasts(newState, sess.UserId, now, opLogs);
                StateService.SyncCombatHp(state, newState);
                opLogs.AddRange(StateService.BuildDiff(state, newState, DisplayName(sess), castChars));

                long version = tickVersion + 1;
                Db.EnsureCharacterRows(con, roomId, newState);
                StateService.SaveStateRow(con, roomId, newState, version, now);
                FlushLogs(con, roomId, sess.UserId, now, tickLogs, opLogs, newState);

                // Синхронизация метаданных комнаты с state.rooms[0] (название/описание/система/режим).
                var re = J.Arr(newState["rooms"]).OfType<JsonObject>().FirstOrDefault();
                if (re != null)
                {
                    var rname = J.S(re["name"], room.Name);
                    var rdesc = J.S(re["description"], room.Description);
                    var rsystem = J.S(re["system"], room.System);
                    var rmode = J.S(re["mode"], room.Mode) == "oneshot" ? "oneshot" : "campaign";
                    if (rname != room.Name || rdesc != room.Description || rsystem != room.System || rmode != room.Mode)
                    {
                        try { Db.UpdateRoomMeta(con, roomId, rname, rdesc, rsystem, rmode); }
                        catch (Exception ex) { Console.Error.WriteLine("[room] метаданные не обновлены: " + ex.Message); }
                    }
                }
                long gd = J.L(newState["gameDay"], gameDay);
                Db.UpdateRoomGameDay(con, roomId, gd);
                var masterView = SessionView(roomId, role, null, sess);
                newState["session"] = masterView.DeepClone();
                return Json(new JsonObject
                {
                    ["ok"] = true, ["version"] = version, ["gameDay"] = gd, ["role"] = role,
                    ["charId"] = null, ["session"] = masterView, ["state"] = newState
                });
            }

            // ---- Игрок: валидируемое слияние ----
            var ownCharId = StateService.ResolveOwnChar(state, sess.UserId, sess.CharacterId);
            var merged = StateService.MergePlayerState(state, incoming, room, sess.UserId, ownCharId, now);
            var playerLogs = new List<LogRow>();
            var castChars2 = StateService.ProcessPendingCasts(merged, sess.UserId, now, playerLogs);
            StateService.SyncCombatHp(state, merged);
            playerLogs.AddRange(StateService.BuildDiff(state, merged, DisplayName(sess), castChars2));

            long playerVersion = tickVersion + 1;
            Db.EnsureCharacterRows(con, roomId, merged);
            StateService.SaveStateRow(con, roomId, merged, playerVersion, now);
            FlushLogs(con, roomId, sess.UserId, now, tickLogs, playerLogs, merged);
            long playerDay = J.L(merged["gameDay"], gameDay);
            Db.UpdateRoomGameDay(con, roomId, playerDay);
            var sanitized = StateService.SanitizeForPlayer(merged, room, sess.UserId, sess.Username, ownCharId);
            var playerView = SessionView(roomId, role, ownCharId, sess);
            sanitized["session"] = playerView.DeepClone();
            return Json(new JsonObject
            {
                ["ok"] = true, ["version"] = playerVersion, ["gameDay"] = playerDay, ["role"] = role,
                ["charId"] = ownCharId == null ? null : JsonValue.Create(ownCharId), ["session"] = playerView, ["state"] = sanitized
            });
        }
    }

    // =====================================================================
    //  GET /api/rooms/{id}/changelog
    // =====================================================================

    private static IResult GetChangelog(HttpContext ctx, string roomId)
    {
        var sess = Auth.Require(ctx);
        using var con = Db.Open();
        var room = Db.GetRoom(con, roomId) ?? throw new ApiException(404, "Комната не найдена.");
        var role = Db.GetRoomRole(con, roomId, sess.UserId) ?? throw new ApiException(403, "Вы не участник этой комнаты.");
        int limit = 100;
        var rawLimit = ctx.Request.Query["limit"].ToString();
        if (!string.IsNullOrWhiteSpace(rawLimit) && int.TryParse(rawLimit, out var lim)) limit = lim;
        string? charId = null;
        if (role != "master")
        {
            var state = StateService.LoadState(con, room).State;
            charId = StateService.ResolveOwnChar(state, sess.UserId, sess.CharacterId);
        }
        return Json(StateService.GetChangelog(con, roomId, role, charId, limit));
    }

    // =====================================================================
    //  POST /api/rooms/{id}/dice/roll
    // =====================================================================

    private static readonly Dictionary<string, string> DiceKindDefaults = new()
    {
        ["check"] = "Проверка", ["attack"] = "Атака", ["damage"] = "Урон", ["save"] = "Спасбросок",
        ["initiative"] = "Инициатива", ["heal"] = "Лечение", ["other"] = "Бросок"
    };

    private static async Task<IResult> DiceRoll(HttpContext ctx, string roomId)
    {
        var sess = Auth.Require(ctx);
        var body = await ApiBody.ReadAsync(ctx);
        using var con = Db.Open();
        var room = Db.GetRoom(con, roomId) ?? throw new ApiException(404, "Комната не найдена.");
        var role = Db.GetRoomRole(con, roomId, sess.UserId) ?? throw new ApiException(403, "Вы не участник этой комнаты.");

        var kind = J.S(body["kind"], "").Trim().ToLowerInvariant();
        if (kind.Length == 0) kind = body.ContainsKey("manual") && body["manual"] != null ? "damage" : "check";
        if (!DiceKindDefaults.ContainsKey(kind))
            throw new ApiException(400, "Некорректный тип броска (kind). Допустимо: check, attack, damage, save, initiative, heal, other.");

        bool hasManual = body.ContainsKey("manual") && body["manual"] != null;
        bool isManual = false;
        DiceRollResult? formulaRes = null;
        var manual = new List<(long Value, string Type)>();

        if (hasManual)
        {
            if (body["manual"] is not JsonArray arr) throw new ApiException(400, "Поле manual должно быть массивом {value,type}.");
            if (arr.Count == 0) throw new ApiException(400, "Ручной бросок: массив manual не должен быть пустым.");
            if (arr.Count > 50) throw new ApiException(400, "Слишком много ручных значений (максимум 50).");
            foreach (var it in arr)
            {
                if (it is not JsonObject o) throw new ApiException(400, "Каждый элемент manual должен быть объектом {value,type}.");
                if (o["value"] == null) throw new ApiException(400, "В элементе manual отсутствует value.");
                if (!TryInteger(o["value"], out var val))
                    throw new ApiException(400, "value в manual должно быть целым числом.");
                if (val < 0) throw new ApiException(400, "value в manual не может быть отрицательным.");
                if (val > 1_000_000) throw new ApiException(400, "Слишком большое value в manual.");
                var typ = J.S(o["type"], "").Trim();
                if (typ.Length > 40) typ = typ[..40];
                manual.Add((val, typ));
            }
            isManual = true;
        }
        else
        {
            var formulaRaw = J.S(body["formula"], "").Trim();
            if (formulaRaw.Length == 0)
                throw new ApiException(400, "Укажите формулу броска (formula) или ручные значения (manual).");
            formulaRes = Dice.RollFormula(formulaRaw);
        }

        var label = J.S(body["label"], "").Trim();
        if (label.Length > 120) label = label[..120];
        if (label.Length == 0) label = DiceKindDefaults[kind];

        lock (StateService.Sync)
        {
            var loaded = StateService.LoadState(con, room);
            var state = loaded.State;
            long version = loaded.Version;
            long now = Db.NowMs();
            var tickLogs = new List<LogRow>();
            TickBeforeWrite(room, state, now, ref version, tickLogs);

            // Автор/персонаж: игрок всегда бросает за своего PC; мастер — за указанного или без привязки.
            string? charId = null;
            if (role == "player")
            {
                charId = StateService.ResolveOwnChar(state, sess.UserId, sess.CharacterId);
            }
            else
            {
                var reqChar = J.S(body["characterId"], "").Trim();
                if (reqChar.Length > 0)
                {
                    if (StateService.FindChar(state, reqChar) == null && StateService.FindBestiary(state, reqChar) == null)
                        throw new ApiException(400, "Персонаж characterId не найден в комнате.");
                    charId = reqChar;
                }
            }
            string? charName = null;
            if (charId != null)
            {
                var ch = StateService.FindChar(state, charId) ?? StateService.FindBestiary(state, charId);
                charName = ch != null ? J.S(ch["name"], charId) : charId;
            }

            var actorName = DisplayName(sess);
            var rollId = "roll-" + Guid.NewGuid().ToString("N")[..10];
            long total;
            string formulaText, text;
            var diceArr = new JsonArray();
            var manualArr = new JsonArray();
            var termsArr = new JsonArray();
            var byType = new JsonObject();
            long modifier = 0;

            if (isManual)
            {
                formulaText = string.Join("+", manual.Select(m => m.Value));
                total = manual.Sum(m => m.Value);
                var parts = new List<string>();
                foreach (var (val, typ) in manual)
                {
                    manualArr.Add(new JsonObject { ["value"] = val, ["type"] = typ });
                    parts.Add(typ.Length > 0 ? $"{val} ({typ})" : val.ToString());
                    var tkey = typ.Length > 0 ? typ : "без типа";
                    byType[tkey] = J.L(byType[tkey], 0) + val;
                }
                text = $"Ручной бросок: {string.Join(" + ", parts)} = {total}";
            }
            else
            {
                var fr = formulaRes!;
                total = fr.Total;
                modifier = fr.Modifier;
                formulaText = fr.Formula;
                text = fr.Text;
                foreach (var d in fr.Dice) diceArr.Add(d.DeepClone());
                foreach (var t in fr.Terms) termsArr.Add(t.DeepClone());
            }

            var roll = new JsonObject
            {
                ["id"] = rollId,
                ["at"] = now,
                ["authorId"] = sess.UserId,
                ["actorName"] = actorName,
                ["role"] = role,
                ["charId"] = charId == null ? null : JsonValue.Create(charId),
                ["charName"] = charName,
                ["formula"] = formulaText,
                ["total"] = total,
                ["text"] = text,
                ["dice"] = diceArr.DeepClone(),
                ["manual"] = manualArr.DeepClone(),
                ["modifier"] = modifier,
                ["terms"] = termsArr.DeepClone(),
                ["byType"] = byType.DeepClone(),
                ["kind"] = kind,
                ["label"] = label
            };

            if (state["diceLog"] is not JsonArray dl) { dl = new JsonArray(); state["diceLog"] = dl; }
            dl.Add(roll.DeepClone());
            while (dl.Count > 150) dl.RemoveAt(0);

            version++;
            StateService.SaveStateRow(con, roomId, state, version, now);
            Db.EnsureCharacterRows(con, roomId, state);
            if (tickLogs.Count > 0)
            {
                StateService.WriteLogs(con, roomId, null, tickLogs, now);
            }
            SyncRoomDay(con, roomId, state);

            // Строка в rolls (для 'other' в схеме БД нет значения — храним 'check', в state/ответе остаётся other).
            var dbKind = kind == "other" ? "check" : kind;
            var breakdown = new JsonObject
            {
                ["dice"] = diceArr.DeepClone(),
                ["terms"] = termsArr.DeepClone(),
                ["manual"] = manualArr.DeepClone(),
                ["byType"] = byType.DeepClone(),
                ["modifier"] = modifier,
                ["total"] = total,
                ["text"] = text,
                ["label"] = label
            };
            var input = new JsonObject
            {
                ["formula"] = J.S(body["formula"], ""),
                ["manual"] = manualArr.DeepClone(),
                ["kind"] = kind,
                ["label"] = label,
                ["characterId"] = charId
            };
            try
            {
                using var cmd = con.CreateCommand();
                cmd.CommandText = @"INSERT INTO rolls
                    (id, room_id, author_id, character_id, kind, formula, is_manual, input_json, dice_json, total, breakdown_json, created_at)
                    VALUES ($id, $room, $author, $char, $kind, $formula, $manual, $input, $dice, $total, $breakdown, $now)";
                cmd.Parameters.AddWithValue("$id", rollId);
                cmd.Parameters.AddWithValue("$room", roomId);
                cmd.Parameters.AddWithValue("$author", sess.UserId);
                cmd.Parameters.AddWithValue("$char", (object?)charId ?? DBNull.Value);
                cmd.Parameters.AddWithValue("$kind", dbKind);
                cmd.Parameters.AddWithValue("$formula", formulaText);
                cmd.Parameters.AddWithValue("$manual", isManual ? 1 : 0);
                cmd.Parameters.AddWithValue("$input", input.ToJsonString(J.Opts));
                cmd.Parameters.AddWithValue("$dice", diceArr.ToJsonString(J.Opts));
                cmd.Parameters.AddWithValue("$total", total);
                cmd.Parameters.AddWithValue("$breakdown", breakdown.ToJsonString(J.Opts));
                cmd.Parameters.AddWithValue("$now", now);
                cmd.ExecuteNonQuery();
            }
            catch (SqliteException ex)
            {
                Console.Error.WriteLine("[dice] не удалось записать rolls: " + ex.Message);
            }

            return Json(new JsonObject
            {
                ["ok"] = true, ["roll"] = roll, ["diceLog"] = J.CloneArr(state["diceLog"])
            });
        }
    }

    // =====================================================================
    //  POST /api/rooms/{id}/buy
    // =====================================================================

    private static long WalletCp(JsonObject c)
    {
        var coins = J.Obj(c["coins"]);
        return Math.Max(0, J.L(coins["cp"], 0)) + Math.Max(0, J.L(coins["sp"], 0)) * 10
             + Math.Max(0, J.L(coins["gp"], 0)) * 100 + Math.Max(0, J.L(coins["ep"], 0)) * 50
             + Math.Max(0, J.L(coins["pp"], 0)) * 1000;
    }

    private static void SpendCp(JsonObject c, long cost)
    {
        var coins = J.Obj(c["coins"]);
        long r = Math.Max(0, WalletCp(c) - cost);
        coins["pp"] = Math.Min(9999, r / 1000); r %= 1000;
        coins["gp"] = Math.Min(9999, r / 100); r %= 100;
        coins["ep"] = Math.Min(9999, r / 50); r %= 50;
        coins["sp"] = Math.Min(9999, r / 10); r %= 10;
        coins["cp"] = Math.Min(9999, r);
        c["coins"] = coins;
    }

    private static string MoneyStr(JsonObject c)
    {
        var coins = J.Obj(c["coins"]);
        return $"{J.L(coins["gp"], 0)} зм {J.L(coins["sp"], 0)} см {J.L(coins["cp"], 0)} мм";
    }

    private static async Task<IResult> Buy(HttpContext ctx, string roomId)
    {
        var sess = Auth.Require(ctx);
        var body = await ApiBody.ReadAsync(ctx);
        using var con = Db.Open();
        var room = Db.GetRoom(con, roomId) ?? throw new ApiException(404, "Комната не найдена.");
        var role = Db.GetRoomRole(con, roomId, sess.UserId) ?? throw new ApiException(403, "Вы не участник этой комнаты.");

        var shopId = J.S(body["shopId"], "").Trim();
        var itemId = J.S(body["itemId"], "").Trim();
        if (shopId.Length == 0 || itemId.Length == 0)
            throw new ApiException(400, "Укажите shopId и itemId.");
        if (body["qty"] == null)
            throw new ApiException(400, "Укажите количество (qty) — целое число от 1.");
        if (!TryInteger(body["qty"], out var qtyL))
            throw new ApiException(400, "qty должно быть целым числом от 1.");
        if (qtyL < 1) throw new ApiException(400, "Количество должно быть не меньше 1.");
        if (qtyL > 1000) throw new ApiException(400, "Слишком большое количество (максимум 1000).");
        int qty = (int)qtyL;

        lock (StateService.Sync)
        {
            var loaded = StateService.LoadState(con, room);
            var state = loaded.State;
            long version = loaded.Version;
            long now = Db.NowMs();
            var tickLogs = new List<LogRow>();
            TickBeforeWrite(room, state, now, ref version, tickLogs);

            // Персонаж: игрок — всегда свой; мастер — только явно указанный участник-персонаж.
            string charId;
            if (role == "player")
            {
                var own = StateService.ResolveOwnChar(state, sess.UserId, sess.CharacterId);
                if (own == null) throw new ApiException(400, "У вас нет персонажа в этой комнате.", "no_character");
                charId = own;
            }
            else
            {
                charId = J.S(body["characterId"], "").Trim();
                if (charId.Length == 0) throw new ApiException(400, "Мастеру нужно указать characterId персонажа-покупателя.");
                if (StateService.FindChar(state, charId) == null) throw new ApiException(404, "Персонаж не найден.");
            }
            var ch = StateService.FindChar(state, charId)!;
            var charName = J.S(ch["name"], charId);

            var shop = J.Arr(state["shops"]).OfType<JsonObject>().FirstOrDefault(s => J.S(s["id"]) == shopId)
                       ?? throw new ApiException(404, "Лавка не найдена.");
            var item = J.Arr(shop["items"]).OfType<JsonObject>().FirstOrDefault(i => J.S(i["id"]) == itemId)
                       ?? throw new ApiException(404, "Товар не найден в этой лавке.");
            var shopName = J.S(shop["name"], "Лавка");
            var itemName = J.S(item["name"], "Товар");
            int avail = Math.Max(0, J.I(item["avail"], 0));
            if (avail < qty)
                throw new ApiException(400, $"Недостаточно товара «{itemName}» в наличии: осталось {avail}, запрошено {qty}.");
            double price = J.D(item["price"], 0);
            if (price < 0 || double.IsNaN(price) || double.IsInfinity(price))
                throw new ApiException(400, "Некорректная цена товара.");
            long costCp = (long)Math.Round(price * qty * 100d, MidpointRounding.AwayFromZero);
            long wallet = WalletCp(ch);
            if (wallet < costCp)
                throw new ApiException(400, $"Недостаточно монет: нужно {J.NumText(costCp / 100d)} зм, в кошельке {J.NumText(wallet / 100d)} зм.");

            var beforeCoins = MoneyStr(ch);
            SpendCp(ch, costCp);
            var afterCoins = MoneyStr(ch);
            item["avail"] = avail - qty;
            if (ch["inventory"] is not JsonArray inv) { inv = new JsonArray(); ch["inventory"] = inv; }
            inv.Add($"{itemName} × {qty}");
            int newAvail = avail - qty;

            var opLogs = new List<LogRow>
            {
                new()
                {
                    EntityType = "shop", EntityId = shopId, EntityName = shopName, Action = "update",
                    Visibility = "player", TargetCharacterId = charId,
                    Text = $"«{charName}» покупает «{itemName}» ×{qty} за {J.NumText(price * qty)} зм в лавке «{shopName}» (остаток: {newAvail}).",
                    Changes = new JsonArray(
                        new JsonObject { ["field"] = "item", ["label"] = "Товар", ["before"] = null, ["after"] = $"{itemName} × {qty}" },
                        new JsonObject { ["field"] = "price", ["label"] = "Сумма", ["before"] = null, ["after"] = $"{J.NumText(price * qty)} зм" },
                        new JsonObject { ["field"] = "avail", ["label"] = "Остаток", ["before"] = avail, ["after"] = newAvail },
                        new JsonObject { ["field"] = "coins", ["label"] = "Кошелёк", ["before"] = beforeCoins, ["after"] = afterCoins })
                }
            };

            version++;
            Db.EnsureCharacterRows(con, roomId, state);
            StateService.SaveStateRow(con, roomId, state, version, now);
            FlushLogs(con, roomId, sess.UserId, now, tickLogs, opLogs, state);
            SyncRoomDay(con, roomId, state);

            var buyView = SessionView(roomId, role, role == "master" ? null : charId, sess);
            if (role == "master") state["session"] = buyView.DeepClone();
            var outState = role == "master"
                ? state
                : StateService.SanitizeForPlayer(state, room, sess.UserId, sess.Username, charId);
            outState["session"] = buyView.DeepClone();
            return Json(new JsonObject
            {
                ["ok"] = true, ["state"] = outState, ["version"] = version,
                ["gameDay"] = J.L(state["gameDay"], 1), ["role"] = role, ["charId"] = charId, ["session"] = buyView
            });
        }
    }

    // =====================================================================
    //  POST /api/rooms/{id}/next-day
    // =====================================================================

    private static void ApplyPassiveVoid(JsonObject state, long days, List<LogRow> logs)
    {
        var vd = J.Obj(state["void"]);
        var st = J.Obj(vd["settings"]);
        double perDay = Math.Max(0, J.D(st["perDay"], 3));
        double add = perDay * days;
        if (add <= 0) return;
        if (vd["ent"] is not JsonObject ent) { ent = new JsonObject(); vd["ent"] = ent; }
        foreach (var c in J.Arr(state["chars"]).OfType<JsonObject>())
        {
            var cid = J.S(c["id"]); if (cid.Length == 0) continue;
            var cname = J.S(c["name"], cid);
            if (ent[cid] is not JsonObject e) { e = new JsonObject { ["pct"] = 0, ["shownPct"] = 0, ["quests"] = new JsonArray() }; ent[cid] = e; }
            double oldPct = Math.Clamp(J.D(e["pct"], 0), 0, 100);
            double oldShown = Math.Clamp(e["shownPct"] != null ? J.D(e["shownPct"], oldPct) : oldPct, 0, 100);
            double newPct = Math.Clamp(oldPct + add, 0, 100);
            double newShown = Math.Clamp(oldShown + add, 0, 100);
            e["pct"] = newPct; e["shownPct"] = newShown;
            if (e["quests"] is not JsonArray) e["quests"] = new JsonArray();
            if (newPct == oldPct && newShown == oldShown) continue;
            logs.Add(new LogRow
            {
                EntityType = "void", EntityId = cid, EntityName = cname, Action = "update", Visibility = "master",
                Text = $"Пустота усиливается: «{cname}» +{J.NumText(add)}% за {days} дн. (истинное заражение {J.NumText(oldPct)}% → {J.NumText(newPct)}%).",
                Changes = new JsonArray(new JsonObject { ["field"] = "pct", ["label"] = "Заражение пустотой (истинное)", ["before"] = oldPct, ["after"] = newPct })
            });
            if (newShown != oldShown)
                logs.Add(new LogRow
                {
                    EntityType = "void", EntityId = cid, EntityName = cname, Action = "update", Visibility = "player",
                    TargetCharacterId = cid,
                    Text = $"Пустота усиливается: +{J.NumText(add)}% за {days} дн. ({J.NumText(oldShown)}% → {J.NumText(newShown)}%).",
                    Changes = new JsonArray(new JsonObject { ["field"] = "shownPct", ["label"] = "Заражение пустотой", ["before"] = oldShown, ["after"] = newShown })
                });
        }
    }

    private static async Task<IResult> NextDay(HttpContext ctx, string roomId)
    {
        var sess = Auth.Require(ctx);
        var body = await ApiBody.ReadOptionalAsync(ctx) ?? new JsonObject();
        using var con = Db.Open();
        var room = Db.GetRoom(con, roomId) ?? throw new ApiException(404, "Комната не найдена.");
        var role = Db.GetRoomRole(con, roomId, sess.UserId) ?? throw new ApiException(403, "Вы не участник этой комнаты.");
        RequireMaster(role);

        int days = 1;
        if (body["days"] != null)
        {
            if (!TryInteger(body["days"], out var dl)) throw new ApiException(400, "days должно быть целым числом от 1 до 30.");
            if (dl < 0) throw new ApiException(400, "days не может быть отрицательным.");
            if (dl == 0) days = 1;
            else if (dl > 30) throw new ApiException(400, "За один раз можно перемотать не более 30 дней.");
            else days = (int)dl;
        }

        lock (StateService.Sync)
        {
            var loaded = StateService.LoadState(con, room);
            var state = loaded.State;
            long version = loaded.Version;
            long now = Db.NowMs();
            var tickLogs = new List<LogRow>();
            TickBeforeWrite(room, state, now, ref version, tickLogs);
            var opLogs = new List<LogRow>();

            long before = Math.Max(1, J.L(state["gameDay"], 1));
            long after = before + days;
            state["gameDay"] = after;
            if (state["rooms"] is JsonArray rooms && rooms.Count > 0 && rooms[0] is JsonObject re) re["gameDay"] = after;

            // Полный сток всех лавок.
            foreach (var shop in J.Arr(state["shops"]).OfType<JsonObject>())
            {
                long beforeAvail = 0, totalSum = 0;
                bool changed = false;
                foreach (var it in J.Arr(shop["items"]).OfType<JsonObject>())
                {
                    int total = Math.Max(0, J.I(it["total"], 0));
                    int av = Math.Max(0, J.I(it["avail"], 0));
                    beforeAvail += av; totalSum += total;
                    if (av != total) { it["avail"] = total; changed = true; }
                }
                if (changed)
                    opLogs.Add(new LogRow
                    {
                        EntityType = "shop", EntityId = J.S(shop["id"], "shop"), EntityName = J.S(shop["name"], "Лавка"), Action = "update", Visibility = "master",
                        Text = $"Лавка «{J.S(shop["name"], "Лавка")}» пополнила запасы (день {after}).",
                        Changes = new JsonArray(new JsonObject { ["field"] = "avail", ["label"] = "Наличие", ["before"] = beforeAvail, ["after"] = totalSum })
                    });
            }
            ApplyPassiveVoid(state, days, opLogs);
            opLogs.Add(new LogRow
            {
                EntityType = "time", EntityId = "gameDay", EntityName = "Календарь", Action = "update", Visibility = "room",
                Text = $"Мастер перевёл время: игровой день {before} → {after} (+{days} дн.). Лавки пополнены, пустота усилилась.",
                Changes = new JsonArray(new JsonObject { ["field"] = "gameDay", ["label"] = "Игровой день", ["before"] = before, ["after"] = after })
            });

            version++;
            Db.EnsureCharacterRows(con, roomId, state);
            StateService.SaveStateRow(con, roomId, state, version, now);
            FlushLogs(con, roomId, sess.UserId, now, tickLogs, opLogs, state);
            SyncRoomDay(con, roomId, state);
            var dayView = SessionView(roomId, role, null, sess);
            state["session"] = dayView.DeepClone();
            return Json(new JsonObject { ["ok"] = true, ["state"] = state, ["version"] = version, ["gameDay"] = after, ["role"] = role, ["session"] = dayView });
        }
    }

    // =====================================================================
    //  POST /api/rooms/{id}/randomize-shop
    // =====================================================================

    private static async Task<IResult> RandomizeShop(HttpContext ctx, string roomId)
    {
        var sess = Auth.Require(ctx);
        var body = await ApiBody.ReadAsync(ctx);
        using var con = Db.Open();
        var room = Db.GetRoom(con, roomId) ?? throw new ApiException(404, "Комната не найдена.");
        var role = Db.GetRoomRole(con, roomId, sess.UserId) ?? throw new ApiException(403, "Вы не участник этой комнаты.");
        RequireMaster(role);
        var shopId = J.S(body["shopId"], "").Trim();
        if (shopId.Length == 0) throw new ApiException(400, "Укажите shopId.");
        lock (StateService.Sync)
        {
            var loaded = StateService.LoadState(con, room);
            var state = loaded.State;
            long version = loaded.Version;
            long now = Db.NowMs();
            var tickLogs = new List<LogRow>();
            TickBeforeWrite(room, state, now, ref version, tickLogs);

            var shop = J.Arr(state["shops"]).OfType<JsonObject>().FirstOrDefault(s => J.S(s["id"]) == shopId)
                       ?? throw new ApiException(404, "Лавка не найдена.");
            var items = J.Arr(shop["items"]).OfType<JsonObject>().ToList();
            var before = new JsonArray();
            var after = new JsonArray();
            foreach (var it in items)
            {
                int total = Math.Clamp(J.I(it["total"], 0), 0, 1_000_000);
                it["total"] = total;
                before.Add(Math.Clamp(J.I(it["avail"], 0), 0, total));
                it["avail"] = total <= 0 ? 0 : RandomNumberGenerator.GetInt32(0, total + 1);
                after.Add(J.I(it["avail"], 0));
            }
            // Хотя бы один товар должен остаться в наличии, если ассортимент не пуст.
            var anyAvail = items.Any(it => J.I(it["avail"], 0) > 0);
            if (!anyAvail)
            {
                var candidates = items.Where(it => J.I(it["total"], 0) > 0).ToList();
                if (candidates.Count > 0)
                {
                    var pick = candidates[RandomNumberGenerator.GetInt32(candidates.Count)];
                    pick["avail"] = RandomNumberGenerator.GetInt32(1, J.I(pick["total"], 1) + 1);
                    after[items.IndexOf(pick)] = J.I(pick["avail"], 0);
                }
            }
            var opLogs = new List<LogRow>
            {
                new()
                {
                    EntityType = "shop", EntityId = shopId, EntityName = J.S(shop["name"], "Лавка"), Action = "update", Visibility = "master",
                    Text = $"Ассортимент лавки «{J.S(shop["name"], "Лавка")}» пересобран случайным образом.",
                    Changes = new JsonArray(
                        new JsonObject { ["field"] = "avail", ["label"] = "Наличие до", ["before"] = null, ["after"] = before.DeepClone() },
                        new JsonObject { ["field"] = "avail", ["label"] = "Наличие после", ["before"] = null, ["after"] = after.DeepClone() })
                }
            };
            version++;
            StateService.SaveStateRow(con, roomId, state, version, now);
            FlushLogs(con, roomId, sess.UserId, now, tickLogs, opLogs, state);
            SyncRoomDay(con, roomId, state);
            var randView = SessionView(roomId, role, null, sess);
            state["session"] = randView.DeepClone();
            return Json(new JsonObject { ["ok"] = true, ["state"] = state, ["version"] = version, ["role"] = role, ["session"] = randView });
        }
    }

    // =====================================================================
    //  POST /api/rooms/{id}/generate-npc
    // =====================================================================

    private sealed class NpcTemplate
    {
        public string Name = "", Kind = "НПС", Type = "Гуманоид", Cr = "1/8", Icon = "user";
        public int Hp = 12, Ac = 11, Speed = 30;
        public int Str = 10, Dex = 10, Con = 10, Int = 10, Wis = 10, Cha = 10;
        public string AttackName = "Дубина", AttackBonus = "+2", AttackDmg = "1d6", AttackType = "дробящий";
        public string TraitName = "Наблюдательный", TraitDesc = "Преимущество на проверки Восприятия.";
        public string PublicDesc = "", FullDesc = "";
        public int AttitudeBias = 0;
        public string[] Resist = Array.Empty<string>(), Immune = Array.Empty<string>(), Vulnerable = Array.Empty<string>();
    }

    private static readonly NpcTemplate[] NpcTemplates =
    {
        new()
        {
            Name = "Трактирщик Брэм", Kind = "НПС", Type = "Гуманоид", Cr = "1/8", Icon = "mug", Hp = 16, Ac = 11,
            Str = 12, Dex = 10, Con = 12, Int = 10, Wis = 12, Cha = 14,
            AttackName = "Дубина", AttackBonus = "+3", AttackDmg = "1d6+1", AttackType = "дробящий",
            TraitName = "Радушный хозяин", TraitDesc = "Знает все слухи Ольхового Дола и охотно ими делится за кружку эля.",
            PublicDesc = "Крепкий мужчина с пышными усами и полотенцем через плечо. Пахнет печёным хлебом и элем.",
            FullDesc = "Брэм держит «Пьяного гнома» двадцать лет. Его погреб — лучший тайник в городе, о чём он никому не рассказывает.",
            AttitudeBias = 15
        },
        new()
        {
            Name = "Странствующий торговец", Kind = "НПС", Type = "Гуманоид", Cr = "1/4", Icon = "box", Hp = 22, Ac = 12,
            Str = 9, Dex = 13, Con = 11, Int = 14, Wis = 12, Cha = 15,
            AttackName = "Кинжал", AttackBonus = "+3", AttackDmg = "1d4+1", AttackType = "колющий",
            TraitName = "Чутьё на выгоду", TraitDesc = "Определяет стоимость любого предмета с первого взгляда.",
            PublicDesc = "Сухопарый человек в пёстром плаще, увешанный сумками и амулетами. Улыбается слишком широко.",
            FullDesc = "Настоящее имя — Феликс Ворн. Скупает реликвии для неизвестного заказчика и не задаёт лишних вопросов.",
            AttitudeBias = 0
        },
        new()
        {
            Name = "Стражник Ольхового Дола", Kind = "НПС", Type = "Гуманоид", Cr = "1/8", Icon = "shield", Hp = 18, Ac = 14,
            Str = 13, Dex = 11, Con = 12, Int = 9, Wis = 11, Cha = 10,
            AttackName = "Копьё", AttackBonus = "+3", AttackDmg = "1d6+1", AttackType = "колющий",
            TraitName = "Крепкий сон", TraitDesc = "Ночная стража иногда дремлет на посту — но не признаётся в этом.",
            PublicDesc = "Молодой страж в стёганом доспехе с городским гербом на щите. Смотрит настороженно.",
            FullDesc = "Служит под началом капитана Ренны. Боится колокольного звона и старается не ходить мимо церкви после полуночи.",
            AttitudeBias = 5
        },
        new()
        {
            Name = "Старый отшельник", Kind = "НПС", Type = "Гуманоид", Cr = "1/2", Icon = "eye", Hp = 24, Ac = 11,
            Str = 8, Dex = 10, Con = 12, Int = 14, Wis = 16, Cha = 9,
            AttackName = "Посох", AttackBonus = "+3", AttackDmg = "1d6", AttackType = "дробящий",
            TraitName = "Знаток курганов", TraitDesc = "Рассказывает о кургане то, что не написано ни в одной книге.",
            PublicDesc = "Седой старик в лохмотьях, с посохом из чёрного дерева. Глаза мутные, но взгляд цепкий.",
            FullDesc = "Когда-то был жрецом Агнессы. Ушёл в лес после того, как услышал, как курган зовёт его по имени.",
            AttitudeBias = 10
        },
        new()
        {
            Name = "Гоблин-разведчик", Kind = "Существо", Type = "Гуманоид (гоблиноид)", Cr = "1/4", Icon = "dagger", Hp = 14, Ac = 13, Speed = 30,
            Str = 8, Dex = 15, Con = 10, Int = 10, Wis = 8, Cha = 8,
            AttackName = "Короткий лук", AttackBonus = "+4", AttackDmg = "1d6+2", AttackType = "колющий",
            TraitName = "Ловкий побег", TraitDesc = "Бонусным действием Отход или Засада.",
            PublicDesc = "Мелкое зеленокожее существо с длинными ушами и луком в руках. Постоянно оглядывается.",
            FullDesc = "Разведчик культа, посланный следить за отрядом. При опасности бросает дымовую шашку и бежит.",
            AttitudeBias = -45, Vulnerable = new[] { "огонь" }
        },
        new()
        {
            Name = "Волк", Kind = "Существо", Type = "Зверь", Cr = "1/4", Icon = "wolf", Hp = 11, Ac = 13, Speed = 40,
            Str = 12, Dex = 15, Con = 12, Int = 3, Wis = 12, Cha = 6,
            AttackName = "Укус", AttackBonus = "+4", AttackDmg = "2d4+2", AttackType = "колющий",
            TraitName = "Стая", TraitDesc = "Преимущество на атаки по цели, рядом с которой есть союзник волка.",
            PublicDesc = "Тощий серый волк со свалявшейся шерстью. Рычит, прижимая уши.",
            FullDesc = "Волки кургана не боятся огня и не отступают перед людьми. Их глаза светятся тусклым зелёным.",
            AttitudeBias = -55
        },
        new()
        {
            Name = "Скелет-воин", Kind = "Существо", Type = "Нежить", Cr = "1/2", Icon = "skull", Hp = 26, Ac = 14, Speed = 30,
            Str = 14, Dex = 12, Con = 14, Int = 6, Wis = 8, Cha = 5,
            AttackName = "Ржавый меч", AttackBonus = "+4", AttackDmg = "1d8+2", AttackType = "рубящий",
            TraitName = "Неумолимая стойкость", TraitDesc = "При падении до 0 ХП один раз остаётся с 1 ХП.",
            PublicDesc = "Скелет в истлевших доспехах, с зазубренным мечом. В пустых глазницах тлеет зелёный огонёк.",
            FullDesc = "Поднят чёрным огнём кургана. Пока огонь горит, скелет будет вставать снова и снова.",
            AttitudeBias = -70, Immune = new[] { "яд" }, Vulnerable = new[] { "дробящий" }
        },
        new()
        {
            Name = "Теневой паук", Kind = "Существо", Type = "Зверь", Cr = "1", Icon = "eye", Hp = 32, Ac = 14, Speed = 40,
            Str = 10, Dex = 17, Con = 12, Int = 4, Wis = 12, Cha = 6,
            AttackName = "Укус", AttackBonus = "+5", AttackDmg = "1d8+3", AttackType = "колющий",
            TraitName = "Паутина", TraitDesc = "Опутывает цель в 30 фт: спасбросок ЛОВ 12 или скорость 0.",
            PublicDesc = "Крупный паук с бархатистым чёрным брюхом. В темноте видны только восемь блестящих глаз.",
            FullDesc = "Тени в кургане густеют там, где прошёл паук. Его паутина не отражает свет и не рвётся от клинка.",
            AttitudeBias = -60, Resist = new[] { "некротика" }
        }
    };

    private static int AttitudeRoll(int bias)
    {
        int jitter = RandomNumberGenerator.GetInt32(-20, 21);
        return Math.Clamp(bias + jitter, -100, 100);
    }

    private static async Task<IResult> GenerateNpc(HttpContext ctx, string roomId)
    {
        var sess = Auth.Require(ctx);
        var body = await ApiBody.ReadOptionalAsync(ctx) ?? new JsonObject();
        using var con = Db.Open();
        var room = Db.GetRoom(con, roomId) ?? throw new ApiException(404, "Комната не найдена.");
        var role = Db.GetRoomRole(con, roomId, sess.UserId) ?? throw new ApiException(403, "Вы не участник этой комнаты.");
        RequireMaster(role);

        var kindRaw = J.S(body["kind"], "npc").Trim().ToLowerInvariant();
        if (kindRaw.Length == 0) kindRaw = "npc";
        if (kindRaw != "npc" && kindRaw != "creature")
            throw new ApiException(400, "kind должен быть npc или creature.");

        // Шаблоны фильтруем по запрошенному типу; если для какого-то типа пусто — берём все.
        var pool = NpcTemplates.Where(t => (kindRaw == "npc" ? t.Kind == "НПС" : t.Kind == "Существо")).ToArray();
        if (pool.Length == 0) pool = NpcTemplates;
        var tpl = pool[RandomNumberGenerator.GetInt32(pool.Length)];

        lock (StateService.Sync)
        {
            var loaded = StateService.LoadState(con, room);
            var state = loaded.State;
            long version = loaded.Version;
            long now = Db.NowMs();
            var tickLogs = new List<LogRow>();
            TickBeforeWrite(room, state, now, ref version, tickLogs);

            var used = new HashSet<string>(J.Arr(state["bestiary"]).OfType<JsonObject>().Select(b => J.S(b["id"]))
                .Concat(J.Arr(state["chars"]).OfType<JsonObject>().Select(c => J.S(c["id"]))));
            string id;
            do { id = "npc-" + Guid.NewGuid().ToString("N")[..8]; } while (used.Contains(id));

            // Небольшая вариация HP/AC, чтобы повторные генерации не были близнецами.
            int hp = Math.Max(1, tpl.Hp + RandomNumberGenerator.GetInt32(-2, 3));
            int ac = Math.Max(8, tpl.Ac + RandomNumberGenerator.GetInt32(-1, 2));

            var attitude = new JsonObject();
            foreach (var c in J.Arr(state["chars"]).OfType<JsonObject>())
            {
                var cid = J.S(c["id"]);
                if (cid.Length > 0) attitude[cid] = AttitudeRoll(tpl.AttitudeBias);
            }
            var attacks = new JsonArray
            {
                new JsonObject { ["name"] = tpl.AttackName, ["bonus"] = tpl.AttackBonus, ["dmg"] = tpl.AttackDmg, ["dmgType"] = tpl.AttackType }
            };
            var traits = new JsonArray
            {
                new JsonObject { ["n"] = tpl.TraitName, ["desc"] = tpl.TraitDesc, ["cost"] = "", ["uses"] = 0, ["dmgType"] = "" }
            };
            var defenses = new JsonObject
            {
                ["resist"] = J.FromStrings(tpl.Resist), ["immune"] = J.FromStrings(tpl.Immune),
                ["vulnerable"] = J.FromStrings(tpl.Vulnerable), ["flat"] = 0
            };
            var abilities = new JsonObject
            {
                ["str"] = tpl.Str, ["dex"] = tpl.Dex, ["con"] = tpl.Con, ["int"] = tpl.Int, ["wis"] = tpl.Wis, ["cha"] = tpl.Cha
            };
            // Для «Существо» гарантируем хотя бы одну защиту/уязвимость, если шаблон не задал.
            if (J.Arr(defenses["resist"]).Count == 0 && J.Arr(defenses["immune"]).Count == 0 && J.Arr(defenses["vulnerable"]).Count == 0)
                defenses["vulnerable"] = J.FromStrings(new[] { "огонь" });

            var npc = new JsonObject
            {
                ["id"] = id, ["name"] = tpl.Name, ["kind"] = tpl.Kind, ["type"] = tpl.Type, ["cr"] = tpl.Cr,
                ["hpMax"] = hp, ["hpCur"] = hp, ["hp"] = hp, ["ac"] = ac, ["speed"] = tpl.Speed,
                ["portrait"] = new JsonObject { ["icon"] = tpl.Icon }, ["img"] = null,
                ["abilities"] = abilities, ["attacks"] = attacks, ["traits"] = traits,
                ["fullDesc"] = tpl.FullDesc, ["publicDesc"] = tpl.PublicDesc,
                ["attitude"] = attitude, ["defenses"] = defenses
            };
            var best = J.Arr(state["bestiary"]);
            best.Add(npc.DeepClone());

            var opLogs = new List<LogRow>
            {
                new()
                {
                    EntityType = "bestiary", EntityId = id, EntityName = tpl.Name, Action = "create", Visibility = "master",
                    Text = $"Сгенерирован {(tpl.Kind == "НПС" ? "НПС" : "монстр")} «{tpl.Name}» ({tpl.Type}, CR {tpl.Cr}, HP {hp}, КД {ac}).",
                    Changes = new JsonArray(
                        new JsonObject { ["field"] = "name", ["label"] = "Имя", ["before"] = null, ["after"] = tpl.Name },
                        new JsonObject { ["field"] = "kind", ["label"] = "Вид карточки", ["before"] = null, ["after"] = tpl.Kind },
                        new JsonObject { ["field"] = "type", ["label"] = "Тип", ["before"] = null, ["after"] = tpl.Type },
                        new JsonObject { ["field"] = "cr", ["label"] = "CR", ["before"] = null, ["after"] = tpl.Cr },
                        new JsonObject { ["field"] = "hpMax", ["label"] = "Максимум здоровья", ["before"] = null, ["after"] = hp },
                        new JsonObject { ["field"] = "ac", ["label"] = "Класс доспеха", ["before"] = null, ["after"] = ac })
                }
            };
            version++;
            Db.EnsureCharacterRows(con, roomId, state);
            StateService.SaveStateRow(con, roomId, state, version, now);
            FlushLogs(con, roomId, sess.UserId, now, tickLogs, opLogs, state);
            SyncRoomDay(con, roomId, state);
            var npcView = SessionView(roomId, role, null, sess);
            state["session"] = npcView.DeepClone();
            return Json(new JsonObject
            {
                ["ok"] = true, ["state"] = state, ["version"] = version, ["npc"] = (JsonObject)npc.DeepClone(), ["role"] = role, ["session"] = npcView
            });
        }
    }

    // =====================================================================
    //  POST /api/rooms/{id}/event-draw
    // =====================================================================

    private static async Task<IResult> EventDraw(HttpContext ctx, string roomId)
    {
        var sess = Auth.Require(ctx);
        var body = await ApiBody.ReadOptionalAsync(ctx) ?? new JsonObject();
        using var con = Db.Open();
        var room = Db.GetRoom(con, roomId) ?? throw new ApiException(404, "Комната не найдена.");
        var role = Db.GetRoomRole(con, roomId, sess.UserId) ?? throw new ApiException(403, "Вы не участник этой комнаты.");
        RequireMaster(role);
        var categoryId = J.S(body["categoryId"], "").Trim();

        lock (StateService.Sync)
        {
            var loaded = StateService.LoadState(con, room);
            var state = loaded.State;
            long version = loaded.Version;
            long now = Db.NowMs();
            var tickLogs = new List<LogRow>();
            TickBeforeWrite(room, state, now, ref version, tickLogs);

            var events = J.Obj(state["events"]);
            if (events.Count == 0) { events = StateService.DefaultEvents(); state["events"] = events; }
            var list = J.Arr(events["list"]).OfType<JsonObject>().ToList();
            if (list.Count == 0) throw new ApiException(400, "Пул событий комнаты пуст. Добавьте события в state.events.list.");
            List<JsonObject> pool;
            if (categoryId.Length > 0)
            {
                var catExists = J.Arr(events["cats"]).OfType<JsonObject>().Any(c => J.S(c["id"]) == categoryId);
                if (!catExists) throw new ApiException(400, $"Категория событий «{categoryId}» не найдена.");
                pool = list.Where(e => J.S(e["cat"]) == categoryId).ToList();
                if (pool.Count == 0) throw new ApiException(400, $"В категории «{categoryId}» нет событий.");
            }
            else pool = list;

            var ev = pool[RandomNumberGenerator.GetInt32(pool.Count)];
            var evId = J.S(ev["id"], "");
            if (evId.Length == 0) { evId = "ev-" + Guid.NewGuid().ToString("N")[..8]; ev["id"] = evId; }
            var cat = J.S(ev["cat"], categoryId);
            var oldLast = events["last"] is JsonObject ol ? J.S(ol["evId"], "") : "";
            events["last"] = new JsonObject { ["evId"] = evId, ["cat"] = cat, ["mode"] = "random", ["at"] = now };
            if (events["cats"] is not JsonArray) events["cats"] = new JsonArray();

            // Реляционная запись event_draws (категория/событие при необходимости создаются).
            string drawId = "draw-" + Guid.NewGuid().ToString("N")[..10];
            string relEventId;
            try
            {
                relEventId = Db.EnsureEventEntities(con, roomId, state, ev);
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("[event] не удалось подготовить events: " + ex.Message);
                throw new ApiException(500, "Не удалось сохранить событие в БД.");
            }

            var opLogs = new List<LogRow>
            {
                new()
                {
                    EntityType = "event", EntityId = evId, EntityName = J.S(ev["title"], "Событие"), Action = "create", Visibility = "master",
                    Text = $"Розыгрыш события: «{J.S(ev["title"], "Событие")}»" + (categoryId.Length > 0 ? $" (категория «{categoryId}»)" : "") + ".",
                    Changes = new JsonArray(
                        new JsonObject { ["field"] = "events.last", ["label"] = "Последнее событие", ["before"] = oldLast.Length > 0 ? oldLast : null, ["after"] = evId },
                        new JsonObject { ["field"] = "cat", ["label"] = "Категория", ["before"] = null, ["after"] = cat })
                }
            };
            version++;
            StateService.SaveStateRow(con, roomId, state, version, now);
            try
            {
                using var cmd = con.CreateCommand();
                cmd.CommandText = @"INSERT INTO event_draws (id, room_id, event_id, result_json, created_at) VALUES ($id, $room, $event, $res, $now)";
                cmd.Parameters.AddWithValue("$id", drawId);
                cmd.Parameters.AddWithValue("$room", roomId);
                cmd.Parameters.AddWithValue("$event", relEventId);
                var result = new JsonObject
                {
                    ["drawId"] = drawId, ["event"] = ev.DeepClone(), ["categoryId"] = categoryId.Length > 0 ? categoryId : null,
                    ["mode"] = "random", ["actorId"] = sess.UserId, ["at"] = now
                };
                cmd.Parameters.AddWithValue("$res", result.ToJsonString(J.Opts));
                cmd.Parameters.AddWithValue("$now", now);
                cmd.ExecuteNonQuery();
            }
            catch (SqliteException ex)
            {
                Console.Error.WriteLine("[event] event_draws не записан: " + ex.Message);
            }
            FlushLogs(con, roomId, sess.UserId, now, tickLogs, opLogs, state);
            SyncRoomDay(con, roomId, state);
            var evView = SessionView(roomId, role, null, sess);
            state["session"] = evView.DeepClone();
            return Json(new JsonObject
            {
                ["ok"] = true, ["state"] = state, ["version"] = version, ["event"] = (JsonObject)ev.DeepClone(), ["role"] = role, ["session"] = evView
            });
        }
    }

    // =====================================================================
    //  POST /api/rooms/{id}/level-up
    // =====================================================================

    private static readonly long[] XpThresholds =
    {
        0, 0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000,
        85000, 100000, 120000, 140000, 165000, 195000, 225000, 265000, 305000, 355000
    };

    private static async Task<IResult> LevelUp(HttpContext ctx, string roomId)
    {
        var sess = Auth.Require(ctx);
        var body = await ApiBody.ReadAsync(ctx);
        using var con = Db.Open();
        var room = Db.GetRoom(con, roomId) ?? throw new ApiException(404, "Комната не найдена.");
        var role = Db.GetRoomRole(con, roomId, sess.UserId) ?? throw new ApiException(403, "Вы не участник этой комнаты.");
        RequireMaster(role);
        var characterId = J.S(body["characterId"], "").Trim();
        if (characterId.Length == 0) throw new ApiException(400, "Укажите characterId персонажа.");

        lock (StateService.Sync)
        {
            var loaded = StateService.LoadState(con, room);
            var state = loaded.State;
            long version = loaded.Version;
            long now = Db.NowMs();
            var tickLogs = new List<LogRow>();
            TickBeforeWrite(room, state, now, ref version, tickLogs);

            var ch = StateService.FindChar(state, characterId)
                     ?? throw new ApiException(404, "Персонаж не найден в комнате.");
            var name = J.S(ch["name"], characterId);
            int oldLevel = Math.Clamp(J.I(ch["level"], 1), 1, 20);
            if (oldLevel >= 20) throw new ApiException(400, $"Персонаж «{name}» уже достиг максимального 20 уровня.");
            int newLevel = oldLevel + 1;

            // Кость хитов: d6/d8/d10/d12 (по умолчанию d8), среднее = половина + 1.
            var dieRaw = J.S(ch["die"], "d8").Trim().ToLowerInvariant();
            int sides = dieRaw switch { "d6" => 6, "d8" => 8, "d10" => 10, "d12" => 12, _ => 8 };
            if (dieRaw != "d6" && dieRaw != "d8" && dieRaw != "d10" && dieRaw != "d12") { sides = 8; ch["die"] = "d8"; }
            int conScore = J.I(J.Obj(ch["abilities"])["con"], 10);
            int conMod = (int)Math.Floor((conScore - 10) / 2.0);
            int avg = sides / 2 + 1;
            int gain = Math.Max(1, avg + conMod);

            int oldHpMax = Math.Max(1, J.I(ch["hpMax"], 10));
            int oldHpCur = Math.Clamp(J.I(ch["hpCur"], oldHpMax), 0, oldHpMax);
            int newHpMax = oldHpMax + gain;
            int newHpCur = Math.Min(newHpMax, oldHpCur + gain);

            int oldProf = J.I(ch["prof"], 2 + (oldLevel - 1) / 4);
            int newProf = 2 + (newLevel - 1) / 4;
            long oldXp = Math.Max(0, J.L(ch["xp"], 0));
            long newXp = Math.Max(oldXp, XpThresholds[Math.Clamp(newLevel, 0, 20)]);

            // Кости хитов: "5d6" → "6d6", dicenow/diemax +1.
            int oldDiceNow = Math.Max(0, J.I(ch["dicenow"], oldLevel));
            int oldDiceMax = Math.Max(oldDiceNow, J.I(ch["diemax"], oldLevel));
            int newDiceNow = oldDiceNow + 1;
            int newDiceMax = Math.Max(oldDiceMax, newDiceNow);
            var hitDiceOld = J.S(ch["hitDice"], $"{oldLevel}d{sides}");
            var hitDiceNew = $"{newDiceMax}d{sides}";

            var before = new JsonObject
            {
                ["level"] = oldLevel, ["hpMax"] = oldHpMax, ["hpCur"] = oldHpCur, ["prof"] = oldProf,
                ["xp"] = oldXp, ["hitDice"] = hitDiceOld, ["dicenow"] = oldDiceNow, ["diemax"] = oldDiceMax
            };
            ch["level"] = newLevel;
            ch["hpMax"] = newHpMax;
            ch["hpCur"] = newHpCur;
            ch["prof"] = newProf;
            ch["xp"] = newXp;
            ch["hitDice"] = hitDiceNew;
            ch["dicenow"] = newDiceNow;
            ch["diemax"] = newDiceMax;

            // Синхронизируем токены PC во всех сценах (HP/максимум), затем combat = scenes[activeScene].
            foreach (var sc in J.Arr(state["scenes"]).OfType<JsonObject>())
                foreach (var tok in J.Arr(sc["tokens"]).OfType<JsonObject>())
                {
                    if (J.S(tok["ref"]) == "char:" + characterId)
                    {
                        tok["hpMax"] = newHpMax;
                        tok["hp"] = newHpCur;
                    }
                }
            var activeSceneId = J.S(state["activeScene"], "");
            var activeSceneObj = J.Arr(state["scenes"]).OfType<JsonObject>().FirstOrDefault(s => J.S(s["id"]) == activeSceneId)
                                 ?? J.Arr(state["scenes"]).OfType<JsonObject>().FirstOrDefault();
            if (activeSceneObj != null) state["combat"] = activeSceneObj.DeepClone();

            var opLogs = new List<LogRow>
            {
                new()
                {
                    EntityType = "char", EntityId = characterId, EntityName = name, Action = "update",
                    Visibility = "player", TargetCharacterId = characterId,
                    Text = $"«{name}» повышает уровень: {oldLevel} → {newLevel}. Здоровье {oldHpMax} → {newHpMax}, бонус владения +{newProf}.",
                    Changes = new JsonArray(
                        new JsonObject { ["field"] = "level", ["label"] = "Уровень", ["before"] = oldLevel, ["after"] = newLevel },
                        new JsonObject { ["field"] = "hpMax", ["label"] = "Максимум здоровья", ["before"] = oldHpMax, ["after"] = newHpMax },
                        new JsonObject { ["field"] = "hpCur", ["label"] = "Текущее здоровье", ["before"] = oldHpCur, ["after"] = newHpCur },
                        new JsonObject { ["field"] = "prof", ["label"] = "Бонус владения", ["before"] = oldProf, ["after"] = newProf },
                        new JsonObject { ["field"] = "xp", ["label"] = "Опыт", ["before"] = oldXp, ["after"] = newXp },
                        new JsonObject { ["field"] = "hitDice", ["label"] = "Кости хитов", ["before"] = hitDiceOld, ["after"] = hitDiceNew },
                        new JsonObject { ["field"] = "dicenow", ["label"] = "Текущие кости хитов", ["before"] = oldDiceNow, ["after"] = newDiceNow },
                        new JsonObject { ["field"] = "diemax", ["label"] = "Максимум костей хитов", ["before"] = oldDiceMax, ["after"] = newDiceMax })
                }
            };
            version++;
            Db.EnsureCharacterRows(con, roomId, state);
            StateService.SaveStateRow(con, roomId, state, version, now);
            FlushLogs(con, roomId, sess.UserId, now, tickLogs, opLogs, state);
            SyncRoomDay(con, roomId, state);
            var lvlView = SessionView(roomId, role, null, sess);
            state["session"] = lvlView.DeepClone();
            return Json(new JsonObject
            {
                ["ok"] = true, ["state"] = state, ["version"] = version, ["gameDay"] = J.L(state["gameDay"], 1),
                ["characterId"] = characterId, ["level"] = newLevel, ["role"] = role, ["session"] = lvlView
            });
        }
    }
}
