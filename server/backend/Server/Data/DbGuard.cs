using Microsoft.AspNetCore.Http;
using Npgsql;
using NpgsqlTypes;

namespace DndAssistant.Server.Data;

public static class DbGuard
{
    public static async Task<IResult> Run(NpgsqlDataSource db, Func<NpgsqlConnection, Task<IResult>> action)
    {
        try
        {
            await using var conn = await db.OpenConnectionAsync();
            return await action(conn);
        }
        catch (PostgresException ex)
        {
            return Results.Problem($"PostgreSQL {ex.SqlState}: {ex.MessageText}", statusCode: 503);
        }
        catch (NpgsqlException ex)
        {
            return Results.Problem($"Ошибка соединения: {ex.Message}", statusCode: 503);
        }
        catch (Exception ex)
        {
            return Results.Problem(ex.Message, statusCode: 500);
        }
    }

    public static NpgsqlParameter P(string name, NpgsqlDbType type, object? value) =>
        new(name, type) { Value = value ?? DBNull.Value };
}