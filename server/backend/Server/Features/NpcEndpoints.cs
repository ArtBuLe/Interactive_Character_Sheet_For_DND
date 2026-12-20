using DndAssistant.Server.Data;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Npgsql;
using NpgsqlTypes;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace DndAssistant.Server.Features;

public record CreateNpcRequest(
    string Name, string? Location, Guid? FactionId,
    short HpMax = 10, short? HpCurrent = null, short Ac = 10, short Speed = 30,
    string? PublicNotes = null, string? DmNotes = null, string? StatBlock = null);

public record PatchNpcRequest(
    string? Name, string? Location, Guid? FactionId, bool? ClearFaction,
    bool? IsAlive, short? HpMax, short? HpCurrent, short? TempHp, short? Ac, short? Speed,
    string? PublicNotes, string? DmNotes, string? StatBlock,
    int? ExpectedVersion, string? Comment);

public static class NpcEndpoints
{
    const string ListCols = "id, name, location, is_alive, hp_current, hp_max, ac, faction_id, version, updated_at";
    const string FullCols = """
        id, campaign_id, name, faction_id, location, is_alive, hp_max, hp_current, temp_hp,
        ac, speed, stat_block::text, public_notes, dm_notes, version, created_at, updated_at
        """;

    public static IEndpointRouteBuilder MapNpcs(this IEndpointRouteBuilder app)
    {
        // СПИСОК с поиском и фильтром
        app.MapGet("/api/campaigns/{id:guid}/npcs",
            (NpgsqlDataSource db, Guid id, string? search, bool? alive, int? limit, int? offset) =>
            DbGuard.Run(db, async conn =>
            {
                await using var cmd = new NpgsqlCommand($"""
                    SELECT {ListCols}
                    FROM npcs
                    WHERE campaign_id = @c
                      AND deleted_at IS NULL
                      AND (@search IS NULL OR name ILIKE '%' || @search || '%')
                      AND (@alive IS NULL OR is_alive = @alive)
                    ORDER BY name
                    LIMIT @limit OFFSET @offset;
                    """, conn);
                cmd.Parameters.Add(DbGuard.P("c", NpgsqlDbType.Uuid, id));
                cmd.Parameters.Add(DbGuard.P("search", NpgsqlDbType.Text, search));
                cmd.Parameters.Add(DbGuard.P("alive", NpgsqlDbType.Boolean, alive));
                cmd.Parameters.Add(DbGuard.P("limit", NpgsqlDbType.Integer, Math.Clamp(limit ?? 50, 1, 200)));
                cmd.Parameters.Add(DbGuard.P("offset", NpgsqlDbType.Integer, Math.Max(offset ?? 0, 0)));

                await using var r = await cmd.ExecuteReaderAsync();
                var list = new List<object>();
                while (await r.ReadAsync())
                    list.Add(new
                    {
                        id = r.GetGuid(0),
                        name = r.GetString(1),
                        location = r.IsDBNull(2) ? null : r.GetString(2),
                        isAlive = r.GetBoolean(3),
                        hpCurrent = r.GetInt16(4),
                        hpMax = r.GetInt16(5),
                        ac = r.GetInt16(6),
                        factionId = r.IsDBNull(7) ? (Guid?)null : r.GetGuid(7),
                        version = r.GetInt32(8),
                        updatedAt = r.GetFieldValue<DateTimeOffset>(9)
                    });
                return Results.Ok(list);
            }));

        // КАРТОЧКА
        app.MapGet("/api/npcs/{id:guid}", (NpgsqlDataSource db, Guid id) =>
            DbGuard.Run(db, async conn =>
            {
                await using var cmd = new NpgsqlCommand(
                    $"SELECT {FullCols} FROM npcs WHERE id = @id AND deleted_at IS NULL;", conn);
                cmd.Parameters.Add(DbGuard.P("id", NpgsqlDbType.Uuid, id));
                await using var r = await cmd.ExecuteReaderAsync();
                if (!await r.ReadAsync()) return Results.NotFound(new { error = "НПС не найден" });
                return Results.Ok(ReadFull(r));
            }));

        // СОЗДАНИЕ
        app.MapPost("/api/campaigns/{id:guid}/npcs", (NpgsqlDataSource db, Guid id, CreateNpcRequest req) =>
            DbGuard.Run(db, async conn =>
            {
                if (string.IsNullOrWhiteSpace(req.Name))
                    return Results.BadRequest(new { error = "name обязателен" });
                if (req.StatBlock is not null && !IsValidJson(req.StatBlock))
                    return Results.BadRequest(new { error = "statBlock должен быть валидным JSON" });

                await using var cmd = new NpgsqlCommand("""
                    INSERT INTO npcs (campaign_id, name, faction_id, location, is_alive,
                                      hp_max, hp_current, ac, speed, stat_block, public_notes, dm_notes)
                    VALUES (@c, @name, @faction, @loc, true,
                            @hpMax, @hpCur, @ac, @speed, @sb, @pub, @dm)
                    RETURNING id, version;
                    """, conn);
                cmd.Parameters.Add(DbGuard.P("c", NpgsqlDbType.Uuid, id));
                cmd.Parameters.Add(DbGuard.P("name", NpgsqlDbType.Text, req.Name.Trim()));
                cmd.Parameters.Add(DbGuard.P("faction", NpgsqlDbType.Uuid, req.FactionId));
                cmd.Parameters.Add(DbGuard.P("loc", NpgsqlDbType.Text, req.Location));
                cmd.Parameters.Add(DbGuard.P("hpMax", NpgsqlDbType.Smallint, req.HpMax));
                cmd.Parameters.Add(DbGuard.P("hpCur", NpgsqlDbType.Smallint, req.HpCurrent ?? req.HpMax));
                cmd.Parameters.Add(DbGuard.P("ac", NpgsqlDbType.Smallint, req.Ac));
                cmd.Parameters.Add(DbGuard.P("speed", NpgsqlDbType.Smallint, req.Speed));
                cmd.Parameters.Add(DbGuard.P("sb", NpgsqlDbType.Jsonb, req.StatBlock ?? "{}"));
                cmd.Parameters.Add(DbGuard.P("pub", NpgsqlDbType.Text, req.PublicNotes));
                cmd.Parameters.Add(DbGuard.P("dm", NpgsqlDbType.Text, req.DmNotes));

                await using var r = await cmd.ExecuteReaderAsync();
                await r.ReadAsync();
                var newId = r.GetGuid(0);
                var version = r.GetInt32(1);
                await r.CloseAsync();

                await Log(conn, id, "npc.created", newId, new { req.Name });
                return Results.Created($"/api/npcs/{newId}", new { id = newId, version });
            }));

        // ЧАСТИЧНОЕ РЕДАКТИРОВАНИЕ: null = не менять
        app.MapPatch("/api/npcs/{id:guid}", (NpgsqlDataSource db, Guid id, PatchNpcRequest req) =>
            DbGuard.Run(db, async conn =>
            {
                if (req.StatBlock is not null && !IsValidJson(req.StatBlock))
                    return Results.BadRequest(new { error = "statBlock должен быть валидным JSON" });

                await using var cmd = new NpgsqlCommand("""
                    UPDATE npcs SET
                        name         = COALESCE(@name, name),
                        location     = COALESCE(@loc, location),
                        faction_id   = CASE WHEN @clearFaction THEN NULL ELSE COALESCE(@faction, faction_id) END,
                        is_alive     = COALESCE(@alive, is_alive),
                        hp_max       = COALESCE(@hpMax, hp_max),
                        hp_current   = LEAST(COALESCE(@hpCur, hp_current), COALESCE(@hpMax, hp_max)),
                        temp_hp      = COALESCE(@temp, temp_hp),
                        ac           = COALESCE(@ac, ac),
                        speed        = COALESCE(@speed, speed),
                        stat_block   = COALESCE(@sb, stat_block),
                        public_notes = COALESCE(@pub, public_notes),
                        dm_notes     = COALESCE(@dm, dm_notes)
                    WHERE id = @id
                      AND deleted_at IS NULL
                      AND (@expected IS NULL OR version = @expected)
                    RETURNING id, campaign_id, version;
                    """, conn);
                cmd.Parameters.Add(DbGuard.P("id", NpgsqlDbType.Uuid, id));
                cmd.Parameters.Add(DbGuard.P("name", NpgsqlDbType.Text, req.Name));
                cmd.Parameters.Add(DbGuard.P("loc", NpgsqlDbType.Text, req.Location));
                cmd.Parameters.Add(DbGuard.P("faction", NpgsqlDbType.Uuid, req.FactionId));
                cmd.Parameters.Add(DbGuard.P("clearFaction", NpgsqlDbType.Boolean, req.ClearFaction ?? false));
                cmd.Parameters.Add(DbGuard.P("alive", NpgsqlDbType.Boolean, req.IsAlive));
                cmd.Parameters.Add(DbGuard.P("hpMax", NpgsqlDbType.Smallint, req.HpMax));
                cmd.Parameters.Add(DbGuard.P("hpCur", NpgsqlDbType.Smallint, req.HpCurrent));
                cmd.Parameters.Add(DbGuard.P("temp", NpgsqlDbType.Smallint, req.TempHp));
                cmd.Parameters.Add(DbGuard.P("ac", NpgsqlDbType.Smallint, req.Ac));
                cmd.Parameters.Add(DbGuard.P("speed", NpgsqlDbType.Smallint, req.Speed));
                cmd.Parameters.Add(DbGuard.P("sb", NpgsqlDbType.Jsonb, req.StatBlock));
                cmd.Parameters.Add(DbGuard.P("pub", NpgsqlDbType.Text, req.PublicNotes));
                cmd.Parameters.Add(DbGuard.P("dm", NpgsqlDbType.Text, req.DmNotes));
                cmd.Parameters.Add(DbGuard.P("expected", NpgsqlDbType.Integer, req.ExpectedVersion));

                await using var r = await cmd.ExecuteReaderAsync();
                if (!await r.ReadAsync())
                {
                    await r.CloseAsync();
                    return Results.Conflict(new { error = "НПС не найден или версия устарела (кто-то уже изменил запись)" });
                }
                var campaignId = r.GetGuid(1);
                var version = r.GetInt32(2);
                await r.CloseAsync();

                await Log(conn, campaignId, "npc.updated", id, new { req.Comment, version });
                return Results.Ok(new { id, version });
            }));

        // МЯГКОЕ УДАЛЕНИЕ
        app.MapDelete("/api/npcs/{id:guid}", (NpgsqlDataSource db, Guid id) =>
            DbGuard.Run(db, async conn =>
            {
                await using var cmd = new NpgsqlCommand("""
                    UPDATE npcs SET deleted_at = now()
                    WHERE id = @id AND deleted_at IS NULL
                    RETURNING campaign_id;
                    """, conn);
                cmd.Parameters.Add(DbGuard.P("id", NpgsqlDbType.Uuid, id));
                var result = await cmd.ExecuteScalarAsync();
                if (result is null) return Results.NotFound(new { error = "НПС не найден" });

                await Log(conn, (Guid)result, "npc.deleted", id, new { });
                return Results.Ok(new { id, deleted = true });
            }));

        return app;
    }

    static bool IsValidJson(string s)
    {
        try { JsonNode.Parse(s); return true; } catch { return false; }
    }

    static object ReadFull(NpgsqlDataReader r) => new
    {
        id = r.GetGuid(0),
        campaignId = r.GetGuid(1),
        name = r.GetString(2),
        factionId = r.IsDBNull(3) ? (Guid?)null : r.GetGuid(3),
        location = r.IsDBNull(4) ? null : r.GetString(4),
        isAlive = r.GetBoolean(5),
        hpMax = r.GetInt16(6),
        hpCurrent = r.GetInt16(7),
        tempHp = r.GetInt16(8),
        ac = r.GetInt16(9),
        speed = r.GetInt16(10),
        statBlock = JsonNode.Parse(r.GetString(11)),
        publicNotes = r.IsDBNull(12) ? null : r.GetString(12),
        dmNotes = r.IsDBNull(13) ? null : r.GetString(13),
        version = r.GetInt32(14),
        createdAt = r.GetFieldValue<DateTimeOffset>(15),
        updatedAt = r.GetFieldValue<DateTimeOffset>(16)
    };

    static async Task Log(NpgsqlConnection conn, Guid campaignId, string type, Guid subjectId, object payload)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO event_log (campaign_id, type, subject_type, subject_id, payload, visibility)
            VALUES (@c, @type, 'npc', @id, @payload, 'dm');
            """, conn);
        cmd.Parameters.Add(DbGuard.P("c", NpgsqlDbType.Uuid, campaignId));
        cmd.Parameters.Add(DbGuard.P("type", NpgsqlDbType.Text, type));
        cmd.Parameters.Add(DbGuard.P("id", NpgsqlDbType.Uuid, subjectId));
        cmd.Parameters.Add(DbGuard.P("payload", NpgsqlDbType.Jsonb, JsonSerializer.Serialize(payload)));
        await cmd.ExecuteNonQueryAsync();
    }
}