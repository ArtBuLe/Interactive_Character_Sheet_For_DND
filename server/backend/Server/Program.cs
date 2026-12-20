using DndAssistant.Server.Data;
using DndAssistant.Server.Features;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using NpgsqlTypes;

var builder = WebApplication.CreateBuilder(args);

var cs = builder.Configuration.GetConnectionString("Default")
    ?? throw new InvalidOperationException("Не задана ConnectionStrings:Default");

builder.Services.AddSingleton(NpgsqlDataSource.Create(cs));

var app = builder.Build();
app.Urls.Add("http://localhost:5000");

app.MapGet("/", () => "DnD Assistant server is running");
app.MapGet("/health", () => Results.Ok(new { status = "ok", serverTime = DateTimeOffset.Now }));

app.MapGet("/api/db/ping", (NpgsqlDataSource db) => DbGuard.Run(db, async conn =>
{
    await using var cmd = new NpgsqlCommand("SELECT current_database(), current_user, version()", conn);
    await using var r = await cmd.ExecuteReaderAsync();
    await r.ReadAsync();
    return Results.Ok(new { connected = true, database = r.GetString(0), user = r.GetString(1), version = r.GetString(2) });
}));

app.MapGet("/api/db/tables/count", (NpgsqlDataSource db) => DbGuard.Run(db, async conn =>
{
    await using var cmd = new NpgsqlCommand("""
        SELECT count(*) FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
        """, conn);
    var count = (long)(await cmd.ExecuteScalarAsync() ?? 0L);
    return Results.Ok(new { schema = "public", tablesCount = count });
}));

app.MapCampaigns();
app.MapNpcs();

Console.WriteLine("Сервер: http://localhost:5000");
app.Run();