using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.Extensions.FileProviders;

var builder = WebApplication.CreateBuilder(args);

// Единое приложение слушает http://localhost:5080 (контракт). Порт можно переопределить переменной DND_URL.
var url = Environment.GetEnvironmentVariable("DND_URL");
builder.WebHost.UseUrls(string.IsNullOrWhiteSpace(url) ? "http://localhost:5080" : url);

builder.Services.AddCors(options =>
    options.AddDefaultPolicy(policy => policy.AllowAnyOrigin().AllowAnyHeader().AllowAnyMethod()));
builder.Services.ConfigureHttpJsonOptions(o =>
{
    o.SerializerOptions.Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping;
    o.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
    o.SerializerOptions.PropertyNameCaseInsensitive = true;
});

var app = builder.Build();

// SQLite: data/app.db относительно ContentRoot (запускать из папки DndServerApp).
Db.ContentRoot = builder.Environment.ContentRootPath;
Console.WriteLine("[app] ContentRoot: " + Db.ContentRoot);
        Db.Init();
        BattlePageApi.EnsureSchema();

// Единый обработчик ошибок: всегда JSON { error, code?, ... }.
app.Use(async (ctx, next) =>
{
    try
    {
        await next();
    }
    catch (ApiException ex)
    {
        if (ctx.Response.HasStarted) throw;
        ctx.Response.Clear();
        ctx.Response.StatusCode = ex.Status;
        ctx.Response.ContentType = "application/json; charset=utf-8";
        await ctx.Response.WriteAsJsonAsync(ex.ToPayload(), J.Opts);
    }
    catch (JsonException)
    {
        if (ctx.Response.HasStarted) throw;
        ctx.Response.Clear();
        ctx.Response.StatusCode = 400;
        ctx.Response.ContentType = "application/json; charset=utf-8";
        await ctx.Response.WriteAsJsonAsync(new { error = "Некорректный JSON в запросе." }, J.Opts);
    }
    catch (BadHttpRequestException ex)
    {
        if (ctx.Response.HasStarted) throw;
        ctx.Response.Clear();
        ctx.Response.StatusCode = 400;
        ctx.Response.ContentType = "application/json; charset=utf-8";
        await ctx.Response.WriteAsJsonAsync(new { error = ex.Message }, J.Opts);
    }
    catch (Exception ex)
    {
        Console.Error.WriteLine("[error] " + ctx.Request.Method + " " + ctx.Request.Path + ": " + ex);
        if (ctx.Response.HasStarted) throw;
        ctx.Response.Clear();
        ctx.Response.StatusCode = 500;
        ctx.Response.ContentType = "application/json; charset=utf-8";
        await ctx.Response.WriteAsJsonAsync(new { error = "Внутренняя ошибка сервера. Подробности в логе сервера." }, J.Opts);
    }
});

app.UseCors();

// --- Статика единого фронтенда из wwwroot + SPA fallback ---
var webRoot = builder.Environment.WebRootPath ?? Path.Combine(builder.Environment.ContentRootPath, "wwwroot");
if (!Directory.Exists(webRoot)) webRoot = Path.Combine(Directory.GetCurrentDirectory(), "wwwroot");
if (Directory.Exists(webRoot))
{
    var provider = new PhysicalFileProvider(webRoot);
    app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = provider, DefaultFileNames = new List<string> { "index.html" } });
    app.UseStaticFiles(new StaticFileOptions { FileProvider = provider });
    Console.WriteLine("[app] wwwroot: " + webRoot);
}
else
{
    Console.Error.WriteLine("[app] ВНИМАНИЕ: папка wwwroot не найдена (" + webRoot + ") — статика недоступна.");
}

// --- API ---
AuthApi.Map(app);
        UnifiedApi.Map(app);
        BattlePageApi.Map(app);

// Неизвестные /api/* — честный JSON 404 (а не SPA fallback).
app.Map("/api/{**rest}", (HttpContext ctx) =>
    Results.Json(new { error = "Эндпоинт API не найден: " + ctx.Request.Method + " " + ctx.Request.Path }, J.Opts, statusCode: 404));

// SPA fallback: любой не-/api путь без файла отдаёт index.html.
app.MapFallbackToFile("index.html");

Console.WriteLine("[app] DndServerApp готов: " + (string.IsNullOrWhiteSpace(url) ? "http://localhost:5080" : url));
app.Run();
