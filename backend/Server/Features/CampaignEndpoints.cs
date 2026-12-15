using DndAssistant.Server.Data;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Npgsql;
using NpgsqlTypes;

namespace DndAssistant.Server.Features;

public record CreateCampaignRequest(string Name, Guid DmId, string Type = "campaign");
public record CreateFactionRequest(string Name, string? PublicInfo);

public static class CampaignEndpoints
{
    public static IEndpointRouteBuilder MapCampaigns(this IEndpointRouteBuilder app)
    {
        // ВРЕМЕННО, до JWT
        app.MapPost("/api/dev/users", (NpgsqlDataSource db, string email, string displayName) =>
            DbGuard.Run(db, async conn =>
            {
                await using var cmd = new NpgsqlCommand("""
                    INSERT INTO users (email, password_hash, display_name)
                    VALUES (@email, 'dev-only', @name)
                    ON CONFLICT (lower(email)) DO UPDATE SET display_name = EXCLUDED.display_name
                    RETURNING id;
                    """, conn);
                cmd.Parameters.Add(DbGuard.P("email", NpgsqlDbType.Text, email));
                cmd.Parameters.Add(DbGuard.P("name", NpgsqlDbType.Text, displayName));
                var id = (Guid)(await cmd.ExecuteScalarAsync())!;
                return Results.Ok(new { id, email, displayName });
            }));

        app.MapGet("/api/campaigns", (NpgsqlDataSource db) =>
            DbGuard.Run(db, async conn =>
            {
                await using var cmd = new NpgsqlCommand("""
                    SELECT id, name, type::text, dm_id
                    FROM campaigns
                    WHERE archived_at IS NULL
                    ORDER BY created_at;
                    """, conn);
                await using var r = await cmd.ExecuteReaderAsync();
                var list = new List<object>();
                while (await r.ReadAsync())
                    list.Add(new { id = r.GetGuid(0), name = r.GetString(1), type = r.GetString(2), dmId = r.GetGuid(3) });
                return Results.Ok(list);
            }));

        app.MapPost("/api/campaigns", (NpgsqlDataSource db, CreateCampaignRequest req) =>
            DbGuard.Run(db, async conn =>
            {
                await using var tx = await conn.BeginTransactionAsync();

                await using var cmd = new NpgsqlCommand("""
                    INSERT INTO campaigns (name, type, dm_id, join_code)
                    VALUES (@name, @type::campaign_type, @dm, @code)
                    RETURNING id;
                    """, conn, tx);
                cmd.Parameters.Add(DbGuard.P("name", NpgsqlDbType.Text, req.Name));
                cmd.Parameters.Add(DbGuard.P("type", NpgsqlDbType.Text, req.Type));
                cmd.Parameters.Add(DbGuard.P("dm", NpgsqlDbType.Uuid, req.DmId));
                cmd.Parameters.Add(DbGuard.P("code", NpgsqlDbType.Text, Guid.NewGuid().ToString("N")[..8].ToUpper()));
                var id = (Guid)(await cmd.ExecuteScalarAsync())!;

                await using var m = new NpgsqlCommand("""
                    INSERT INTO campaign_members (campaign_id, user_id, role) VALUES (@c, @u, 'dm');
                    INSERT INTO campaign_clock (campaign_id, total_minutes) VALUES (@c, 0);
                    """, conn, tx);
                m.Parameters.Add(DbGuard.P("c", NpgsqlDbType.Uuid, id));
                m.Parameters.Add(DbGuard.P("u", NpgsqlDbType.Uuid, req.DmId));
                await m.ExecuteNonQueryAsync();

                await tx.CommitAsync();
                return Results.Created($"/api/campaigns/{id}", new { id, name = req.Name });
            }));

        app.MapGet("/api/campaigns/{id:guid}/factions", (NpgsqlDataSource db, Guid id) =>
            DbGuard.Run(db, async conn =>
            {
                await using var cmd = new NpgsqlCommand(
                    "SELECT id, name FROM factions WHERE campaign_id = @c ORDER BY name;", conn);
                cmd.Parameters.Add(DbGuard.P("c", NpgsqlDbType.Uuid, id));
                await using var r = await cmd.ExecuteReaderAsync();
                var list = new List<object>();
                while (await r.ReadAsync()) list.Add(new { id = r.GetGuid(0), name = r.GetString(1) });
                return Results.Ok(list);
            }));

        app.MapPost("/api/campaigns/{id:guid}/factions", (NpgsqlDataSource db, Guid id, CreateFactionRequest req) =>
            DbGuard.Run(db, async conn =>
            {
                await using var cmd = new NpgsqlCommand("""
                    INSERT INTO factions (campaign_id, name, public_info)
                    VALUES (@c, @name, @info) RETURNING id;
                    """, conn);
                cmd.Parameters.Add(DbGuard.P("c", NpgsqlDbType.Uuid, id));
                cmd.Parameters.Add(DbGuard.P("name", NpgsqlDbType.Text, req.Name));
                cmd.Parameters.Add(DbGuard.P("info", NpgsqlDbType.Text, req.PublicInfo));
                var fid = (Guid)(await cmd.ExecuteScalarAsync())!;
                return Results.Ok(new { id = fid, name = req.Name });
            }));

        return app;
    }
}