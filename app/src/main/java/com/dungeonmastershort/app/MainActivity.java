package com.dungeonmastershort.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.text.InputType;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.HttpURLConnection;
import java.net.NetworkInterface;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Android-приложение Dungeon Master Short.
 *
 * Оно показывает тот же сайт, который отдаёт DndServerApp (wwwroot) в системном WebView:
 * стили, разметка, скрипты, бой, бестиарий, лавка, пустота и все данные - общие с десктопом.
 * Нативный код добавляет только то, чего нет в мобильном браузере:
 * выбор файла для загрузки портрета, JS-диалоги, печать в PDF, настройку адреса сервера,
 * экран «нет связи» и системную кнопку «Назад».
 */
public class MainActivity extends Activity {
    private static final String TAG = "DndAndroid";
    private static final String PREFS = "dnd_android";
    private static final String PREF_SERVER_URL = "server_url";

    /** Адрес компьютера в текущей локальной сети (порт сайта - 5080). */
    private static final String DEFAULT_SERVER_URL = "http://192.168.0.10:5080";
    private static final String ADB_REVERSE_URL = "http://127.0.0.1:5080";
    private static final String EMULATOR_URL = "http://10.0.2.2:5080";
    private static final int SERVER_PORT = 5080;
    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int INK = Color.rgb(24, 24, 24);
    private static final int PROBE_CONNECT_TIMEOUT_MS = 1400;
    private static final int PROBE_READ_TIMEOUT_MS = 1400;
    private static final int SCAN_CONNECT_TIMEOUT_MS = 700;
    private static final int SCAN_READ_TIMEOUT_MS = 900;
    private static final int SCAN_THREADS = 40;
    private static final int MAX_SCAN_HOSTS = 600;
    private static final int RECOVERY_MAX_ATTEMPTS = 30;
    private static final long RECOVERY_INTERVAL_MS = 2000L;

    private WebView webView;
    private SharedPreferences prefs;
    private String currentUrl = DEFAULT_SERVER_URL;
    private boolean showingOffline = false;
    private boolean discovering = false;
    private boolean resetScrollOnLoad = false;
    private volatile int networkToken = 0;
    private volatile String lastErrorDetail = "";
    private volatile String lastDiscoveryInfo = "";
    private volatile boolean activityResumed = false;
    private ConnectivityManager.NetworkCallback networkCallback;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private int recoveryAttempts = 0;
    private ValueCallback<Uri[]> fileCallback;
    private AlertDialog serverDialog;

    /** Фоновая проверка недоступного адреса: если WiFi/сервер появились позже, вход откроется сам. */
    private final Runnable recoveryRunnable = new Runnable() {
        @Override
        public void run() {
            if (isFinishing() || isDestroyed() || !activityResumed || !showingOffline || discovering) return;
            if (recoveryAttempts >= RECOVERY_MAX_ATTEMPTS) return;
            final int attempt = ++recoveryAttempts;
            // Первые попытки проверяют прежний адрес. Затем периодически заново ищем сервер
            // в локальной сети: адрес компьютера или сама сеть могли измениться.
            if (attempt % 3 == 0) {
                Log.i(TAG, "Recovery: rescanning local network (attempt " + attempt + ")");
                discoverServers(false);
                return;
            }
            final int token = networkToken;
            final String base = currentUrl;
            Thread t = new Thread(() -> {
                boolean ok = token == networkToken && showingOffline && probeHealth(base, PROBE_CONNECT_TIMEOUT_MS, PROBE_READ_TIMEOUT_MS);
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed() || !activityResumed || token != networkToken || !showingOffline || discovering) return;
                    if (ok) {
                        Log.i(TAG, "Server became available: " + base);
                        loadRemote(base);
                    } else if (recoveryAttempts < RECOVERY_MAX_ATTEMPTS) {
                        mainHandler.postDelayed(this, RECOVERY_INTERVAL_MS);
                    }
                });
            }, "dnd-recovery-probe");
            t.setDaemon(true);
            t.start();
        }
    };

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);

        Window window = getWindow();
        window.setStatusBarColor(INK);
        window.setNavigationBarColor(INK);
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);

        webView = new WebView(this);
        webView.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        webView.setBackgroundColor(INK);
        webView.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadsImagesAutomatically(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " DungeonMasterShortAndroid/1.3.0");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            CookieManager cookies = CookieManager.getInstance();
            cookies.setAcceptCookie(true);
            cookies.setAcceptThirdPartyCookies(webView, true);
        }

        // В debug-сборке можно подключиться к WebView через chrome://inspect.
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        webView.addJavascriptInterface(new AndroidBridge(), "DndAndroid");
        webView.setWebViewClient(new DndWebViewClient());
        webView.setWebChromeClient(new DndChromeClient());
        setContentView(webView);

        registerNetworkCallback();
        connectOnLaunch();
    }

    // ---------------------------------------------------------------------------------------------
    // Подключение к серверу
    // ---------------------------------------------------------------------------------------------

    private void connectOnLaunch() {
        String saved = normalizeServerUrl(prefs.getString(PREF_SERVER_URL, null));
        if (saved != null) {
            loadRemote(saved);
        } else {
            discoverServers();
        }
    }

    /**
     * Телефон мог запустить приложение до подключения к WiFi или до появления сети.
     * При появлении/смене активной сети повторяем подключение, не заставляя пользователя
     * вручную нажимать «Найти автоматически».
     */
    private void registerNetworkCallback() {
        if (networkCallback != null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    runOnUiThread(() -> {
                        if (!activityResumed || !showingOffline || discovering) return;
                        Log.i(TAG, "Network available, retrying connection");
                        mainHandler.removeCallbacks(recoveryRunnable);
                        recoveryAttempts = 0;
                        String saved = normalizeServerUrl(prefs.getString(PREF_SERVER_URL, null));
                        if (saved != null) loadRemote(saved); else discoverServers();
                    });
                }
            };
            cm.registerDefaultNetworkCallback(networkCallback);
        } catch (Exception e) {
            // Старые/нестандартные прошивки могут не поддерживать callback. Тогда остаются
            // обычный поиск, кнопка «Найти автоматически» и автоповтор в onResume.
            Log.w(TAG, "Network callback unavailable", e);
            networkCallback = null;
        }
    }

    /** Приводит ввод пользователя к виду http://host:5080 (порт по умолчанию - как у сайта). */
    private static String normalizeServerUrl(String raw) {
        if (raw == null) return null;
        String s = raw.trim();
        if (s.isEmpty()) return null;
        if (!s.contains("://")) s = "http://" + s;
        try {
            Uri u = Uri.parse(s);
            String scheme = u.getScheme();
            if (scheme == null) return null;
            scheme = scheme.toLowerCase();
            if (!scheme.equals("http") && !scheme.equals("https")) return null;
            String host = u.getHost();
            if (host == null || host.trim().isEmpty()) return null;
            int port = u.getPort();
            if (port == -1) port = SERVER_PORT;
            if (port < 1 || port > 65535) return null;
            String h = host.contains(":") && !host.startsWith("[") ? "[" + host + "]" : host;
            return scheme + "://" + h + ":" + port;
        } catch (Exception e) {
            return null;
        }
    }

    private void loadRemote(String base) {
        networkToken++;
        mainHandler.removeCallbacks(recoveryRunnable);
        recoveryAttempts = 0;
        discovering = false;
        showingOffline = false;
        resetScrollOnLoad = true;
        lastErrorDetail = "";
        currentUrl = base;
        Log.i(TAG, "Loading remote UI: " + base);
        webView.stopLoading();
        // WebView мог сохранить старый index.html в HTTP-кэше: тогда после обновления
        // сервера телефон продолжал подключать прежние app.css/unified.css. Сбрасываем
        // кэш и добавляем одноразовый параметр к адресу стартовой страницы. Cookie и
        // localStorage при этом сохраняются, поэтому вход в игру не сбрасывается.
        webView.clearCache(true);
        webView.loadUrl(base + "/?fresh=" + System.currentTimeMillis());
    }

    /**
     * Сначала проверяет известные адреса (сохранённый ПК, adb reverse, эмулятор), затем
     * автоматически перебирает адреса своей локальной сети. Поэтому чужой WiFi с другой
     * подсетью не требует угадывать IP компьютера вручную.
     */
    private void discoverServers() {
        discoverServers(true);
    }

    /** @param resetAttempts false при периодическом повторе, чтобы не сбрасывать лимит попыток. */
    private void discoverServers(boolean resetAttempts) {
        final int token = ++networkToken;
        mainHandler.removeCallbacks(recoveryRunnable);
        if (resetAttempts) recoveryAttempts = 0;
        discovering = true;
        lastErrorDetail = "";
        String saved = normalizeServerUrl(prefs.getString(PREF_SERVER_URL, null));
        if (resetAttempts && saved == null) currentUrl = DEFAULT_SERVER_URL;
        final String knownUrl = saved != null ? saved : DEFAULT_SERVER_URL;
        showOffline("Ищем сервер в локальной сети…", knownUrl, resetAttempts);
        Thread t = new Thread(() -> {
            LinkedHashSet<String> ordered = new LinkedHashSet<>();
            if (saved != null) ordered.add(saved);
            ordered.add(DEFAULT_SERVER_URL);
            ordered.add(ADB_REVERSE_URL);
            ordered.add(EMULATOR_URL);
            final List<String> priority = new ArrayList<>(ordered);
            String found = null;
            String foundBy = "";
            for (String candidate : priority) {
                if (token != networkToken) return;
                if (probeHealth(candidate)) {
                    found = candidate;
                    foundBy = "известный адрес";
                    break;
                }
            }
            List<String> scanHosts = new ArrayList<>();
            if (found == null && token == networkToken) {
                scanHosts = buildScanCandidates(priority);
                int priorityCount = priority.size();
                final String localInfo = describeLocalIPv4();
                Log.i(TAG, "LAN discovery: " + scanHosts.size() + " addresses; local IPv4: " + localInfo);
                lastDiscoveryInfo = "Проверено известных адресов: " + priorityCount + ", адресов локальной сети: " + scanHosts.size() + "; интерфейсы: " + localInfo;
                if (!scanHosts.isEmpty()) found = scanLocalNetwork(scanHosts, token);
                if (found != null) foundBy = "автопоиск по локальной сети";
            }
            final String result = found;
            final String foundVia = foundBy;
            final int scanned = scanHosts.size();
            runOnUiThread(() -> {
                discovering = false;
                if (isFinishing() || isDestroyed() || token != networkToken) return;
                if (result != null) {
                    Log.i(TAG, "Discovery found server: " + result + " (" + foundVia + ")");
                    lastDiscoveryInfo = lastDiscoveryInfo + "; найден " + result + " (" + foundVia + ")";
                    // Запоминаем найденный адрес, чтобы следующий запуск подключался быстрее.
                    // Если сеть или адрес изменятся, автоповтор снова выполнит поиск.
                    prefs.edit().putString(PREF_SERVER_URL, result).apply();
                    loadRemote(result);
                } else {
                    lastDiscoveryInfo = lastDiscoveryInfo + "; сервер не найден";
                    showOffline("Сервер не найден по локальному адресу. Проверьте, что компьютер включён, DndServerApp запущен, а телефон и ПК - в одной Wi‑Fi сети. Если адрес компьютера другой - введите его вручную ниже.", currentUrl, resetAttempts);
                }
            });
        }, "dnd-server-discovery");
        t.setDaemon(true);
        t.start();
    }

    private static boolean probeHealth(String base) {
        return probeHealth(base, PROBE_CONNECT_TIMEOUT_MS, PROBE_READ_TIMEOUT_MS);
    }

    private static boolean probeHealth(String base, int connectTimeoutMs, int readTimeoutMs) {
        HttpURLConnection c = null;
        try {
            URL u = new URL(base + "/api/health");
            c = (HttpURLConnection) u.openConnection();
            c.setConnectTimeout(connectTimeoutMs);
            c.setReadTimeout(readTimeoutMs);
            c.setUseCaches(false);
            c.setInstanceFollowRedirects(false);
            c.setRequestMethod("GET");
            c.setRequestProperty("Accept", "application/json");
            if (c.getResponseCode() != 200) return false;
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[1024];
                int n;
                while ((n = in.read(buf)) > 0 && bos.size() < 8192) bos.write(buf, 0, n);
                String body = bos.toString("UTF-8");
                return body.contains("\"ok\":true") && body.contains("\"db\":\"ok\"");
            }
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** Адреса вида http://192.168.1.N:5080 для частных IPv4-подсетей активных интерфейсов телефона. */
    private static List<String> buildScanCandidates(List<String> skipUrls) {
        LinkedHashSet<String> out = new LinkedHashSet<>();
        Set<String> skipHosts = new HashSet<>();
        for (String u : skipUrls) {
            try { skipHosts.add(new URL(u).getHost()); } catch (Exception ignored) {}
        }
        try {
            Enumeration<NetworkInterface> en = NetworkInterface.getNetworkInterfaces();
            while (en != null && en.hasMoreElements()) {
                NetworkInterface ni = en.nextElement();
                try {
                    if (!ni.isUp() || ni.isLoopback() || ni.isPointToPoint()) continue;
                    String name = ni.getName() == null ? "" : ni.getName().toLowerCase(Locale.ROOT);
                    // Не сканируем мобильный интернет и виртуальные туннели: сервер игры на них не ищем.
                    if (name.startsWith("rmnet") || name.startsWith("ccmni") || name.startsWith("tun")
                            || name.startsWith("ppp") || name.startsWith("pdp") || name.startsWith("dummy")
                            || name.startsWith("p2p") || name.startsWith("v4-")) continue;
                    for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                        InetAddress addr = ia == null ? null : ia.getAddress();
                        if (!(addr instanceof Inet4Address) || addr.isLoopbackAddress()
                                || addr.isLinkLocalAddress() || !addr.isSiteLocalAddress()) continue;
                        byte[] b = addr.getAddress();
                        int own = ((b[0] & 0xff) << 24) | ((b[1] & 0xff) << 16) | ((b[2] & 0xff) << 8) | (b[3] & 0xff);
                        // Один /24 вокруг телефона: не более 254 проверок на интерфейс. Если у сети
                        // бытовая маска /24 - это вся сеть; для более широких сетей покрыт главный сегмент.
                        int network = own & 0xFFFFFF00;
                        for (int h = 1; h <= 254; h++) {
                            int ip = network | h;
                            if (ip == own) continue;
                            String host = ((ip >>> 24) & 0xff) + "." + ((ip >>> 16) & 0xff) + "." + ((ip >>> 8) & 0xff) + "." + (ip & 0xff);
                            if (skipHosts.contains(host)) continue;
                            out.add("http://" + host + ":" + SERVER_PORT);
                            if (out.size() >= MAX_SCAN_HOSTS) return new ArrayList<>(out);
                        }
                    }
                } catch (Exception ignored) {
                    // Один нестандартный интерфейс не должен ломать поиск по остальным.
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Cannot enumerate network interfaces", e);
        }
        return new ArrayList<>(out);
    }

    /** Быстрый параллельный перебор локальной сети. Возвращает первый сервер, ответивший на /api/health. */
    private String scanLocalNetwork(List<String> hosts, int token) {
        if (hosts == null || hosts.isEmpty()) return null;
        final AtomicReference<String> found = new AtomicReference<>();
        int threads = Math.min(SCAN_THREADS, hosts.size());
        ExecutorService pool = Executors.newFixedThreadPool(threads, r -> {
            Thread t = new Thread(r, "dnd-lan-probe");
            t.setDaemon(true);
            return t;
        });
        for (String base : hosts) {
            pool.submit(() -> {
                if (token != networkToken || found.get() != null) return;
                if (probeHealth(base, SCAN_CONNECT_TIMEOUT_MS, SCAN_READ_TIMEOUT_MS)) found.compareAndSet(null, base);
            });
        }
        pool.shutdown();
        try {
            while (!pool.isTerminated()) {
                if (token != networkToken) {
                    pool.shutdownNow();
                    return null;
                }
                if (pool.awaitTermination(100, TimeUnit.MILLISECONDS) && found.get() != null) break;
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            pool.shutdownNow();
        }
        return found.get();
    }

    private static String describeLocalIPv4() {
        StringBuilder sb = new StringBuilder();
        try {
            Enumeration<NetworkInterface> en = NetworkInterface.getNetworkInterfaces();
            while (en != null && en.hasMoreElements()) {
                NetworkInterface ni = en.nextElement();
                try {
                    if (!ni.isUp() || ni.isLoopback()) continue;
                    for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                        InetAddress a = ia == null ? null : ia.getAddress();
                        if (!(a instanceof Inet4Address) || a.isLoopbackAddress() || a.isLinkLocalAddress()) continue;
                        if (sb.length() > 0) sb.append(", ");
                        sb.append(ni.getName()).append("=").append(a.getHostAddress()).append("/").append(ia.getNetworkPrefixLength());
                    }
                } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {}
        return sb.length() == 0 ? "нет доступных IPv4-интерфейсов" : sb.toString();
    }

    private String diagnosticsText() {
        StringBuilder sb = new StringBuilder();
        sb.append("Dungeon Master Short Android - диагностика\n");
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            sb.append("Приложение: ").append(pi.versionName).append(" (код ").append(pi.versionCode).append(")\n");
        } catch (Exception ignored) {}
        sb.append("Android: ").append(Build.VERSION.RELEASE).append(" (SDK ").append(Build.VERSION.SDK_INT).append(")\n");
        sb.append("Устройство: ").append(Build.MANUFACTURER).append(" ").append(Build.MODEL).append("\n");
        try {
            String ua = WebSettings.getDefaultUserAgent(this);
            int m = ua.indexOf("Chrome/");
            sb.append("WebView: ").append(m >= 0 ? ua.substring(m, Math.min(ua.length(), m + 24)) : "версия неизвестна").append("\n");
        } catch (Exception ignored) {}
        String saved = normalizeServerUrl(prefs.getString(PREF_SERVER_URL, null));
        sb.append("Текущий адрес: ").append(currentUrl).append("\n");
        sb.append("Сохранённый адрес: ").append(saved == null ? "не сохранён (автопоиск)" : saved).append("\n");
        sb.append("IPv4 интерфейсы: ").append(describeLocalIPv4()).append("\n");
        sb.append("Последняя сетевая ошибка: ").append(lastErrorDetail.isEmpty() ? "нет данных" : lastErrorDetail).append("\n");
        sb.append("Автопоиск: ").append(lastDiscoveryInfo.isEmpty() ? "не запускался" : lastDiscoveryInfo).append("\n");
        return sb.toString();
    }

    private void reconnect() {
        String saved = normalizeServerUrl(prefs.getString(PREF_SERVER_URL, null));
        if (saved != null) {
            loadRemote(saved);
        } else {
            discoverServers();
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Экран «нет связи с сервером»
    // ---------------------------------------------------------------------------------------------

    private void showOffline(String reason, String tryUrl) {
        showOffline(reason, tryUrl, true);
    }

    private void showOffline(String reason, String tryUrl, boolean resetRecovery) {
        if (isFinishing() || isDestroyed()) return;
        mainHandler.removeCallbacks(recoveryRunnable);
        if (resetRecovery) recoveryAttempts = 0;
        showingOffline = true;
        Log.i(TAG, "Offline screen: " + reason);
        try {
            String html = readAssetUtf8("offline.html");
            html = html.replace("{{REASON}}", escapeHtml(reason))
                       .replace("{{URL}}", escapeHtml(tryUrl))
                       .replace("{{DIAG}}", escapeHtml(diagnosticsText()));
            webView.stopLoading();
            webView.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
            if (!discovering && activityResumed) {
                mainHandler.postDelayed(recoveryRunnable, RECOVERY_INTERVAL_MS);
            }
        } catch (Exception e) {
            Log.e(TAG, "Cannot load offline page", e);
            Toast.makeText(this, "Нет связи с сервером", Toast.LENGTH_LONG).show();
        }
    }

    private String readAssetUtf8(String name) throws Exception {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static String escapeHtml(String s) {
        if (s == null) return "";
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
                .replace("\"", "&quot;").replace("'", "&#39;");
    }

    // ---------------------------------------------------------------------------------------------
    // WebViewClient / WebChromeClient
    // ---------------------------------------------------------------------------------------------

    private final class DndWebViewClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            String scheme = uri == null ? null : uri.getScheme();
            if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) return false;
            if ("tel".equalsIgnoreCase(scheme) || "mailto".equalsIgnoreCase(scheme)) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (ActivityNotFoundException ignored) {
                }
            }
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
            super.onPageStarted(view, url, favicon);
            if (url != null && (url.startsWith("http://") || url.startsWith("https://"))) {
                showingOffline = false;
            }
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            if (url != null && (url.startsWith("http://") || url.startsWith("https://"))) {
                // После служебного offline-экрана WebView иногда сохраняет его прокрутку и
                // показывает страницу входа сразу с середины. Для нового адреса сервера
                // сбрасываем позицию, когда документ уже загружен и получил размеры.
                if (resetScrollOnLoad) {
                    resetScrollOnLoad = false;
                    view.post(() -> {
                        if (webView == null) return;
                        webView.scrollTo(0, 0);
                        webView.evaluateJavascript(
                                "window.scrollTo(0,0);setTimeout(function(){window.scrollTo(0,0);},150);", null);
                    });
                }
                // В Android WebView нет системной реализации window.print(). Заменяем её родной
                // печатью: в диалоге печати Android можно выбрать «Сохранить как PDF».
                view.evaluateJavascript(
                        "(function(){if(window.__dndAndroidPrint)return;window.__dndAndroidPrint=true;" +
                        "window.print=function(){try{DndAndroid.printPage();}catch(e){}};})();", null);
            }
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (!request.isForMainFrame() || showingOffline) return;
            String detail = error == null || error.getDescription() == null ? "" : String.valueOf(error.getDescription());
            String reason = "Не удалось подключиться к " + currentUrl + ". Проверьте, что DndServerApp запущен на компьютере, а телефон находится в той же Wi‑Fi сети.";
            if (detail.contains("ERR_NAME_NOT_RESOLVED")) {
                reason = "Не удалось найти компьютер по адресу " + currentUrl + ". Проверьте адрес в поле ниже (его можно посмотреть командой ipconfig на ПК).";
            } else if (detail.contains("ERR_TIMEOUT") || detail.contains("ERR_CONNECTION_TIMED_OUT")) {
                reason = "Компьютер " + currentUrl + " не ответил вовремя. Проверьте Wi‑Fi и брандмауэр Windows.";
            }
            Log.w(TAG, "Main-frame error: " + detail);
            lastErrorDetail = detail + " @ " + currentUrl;
            showOffline(reason, currentUrl);
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request,
                                        android.webkit.WebResourceResponse errorResponse) {
            if (showingOffline || !request.isForMainFrame()) return;
            int status = errorResponse == null ? 0 : errorResponse.getStatusCode();
            if (status >= 500) {
                lastErrorDetail = "HTTP " + status + " @ " + currentUrl;
                showOffline("Сервер ответил ошибкой " + status + ". Запущен ли DndServerApp и доступна ли база данных?", currentUrl);
            }
        }
    }

    private final class DndChromeClient extends WebChromeClient {
        @Override
        public boolean onConsoleMessage(ConsoleMessage m) {
            if (m != null) {
                Log.d("DndWeb", m.message() + " @" + m.lineNumber() + " " + m.sourceId());
            }
            return true;
        }

        // Диалоги сайта (например, подтверждение «Остановить бой» или «Удалить квест»).
        @Override
        public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
            new AlertDialog.Builder(MainActivity.this)
                    .setTitle("Dungeon Master Short")
                    .setMessage(message)
                    .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                    .setOnCancelListener(d -> result.confirm())
                    .show();
            return true;
        }

        @Override
        public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
            new AlertDialog.Builder(MainActivity.this)
                    .setTitle("Dungeon Master Short")
                    .setMessage(message)
                    .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                    .setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel())
                    .show();
            return true;
        }

        @Override
        public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, final JsPromptResult result) {
            final EditText input = new EditText(MainActivity.this);
            input.setSingleLine(true);
            input.setText(defaultValue == null ? "" : defaultValue);
            input.setTextColor(Color.rgb(237, 237, 239));
            int pad = dp(20);
            LinearLayout box = new LinearLayout(MainActivity.this);
            box.setPadding(pad, dp(8), pad, 0);
            box.addView(input, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            new AlertDialog.Builder(MainActivity.this)
                    .setTitle(message == null || message.isEmpty() ? "Dungeon Master Short" : message)
                    .setView(box)
                    .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm(input.getText().toString()))
                    .setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel())
                    .show();
            return true;
        }

        // <input type="file" accept="image/*"> - портреты персонажей, картинки бестиария и т.д.
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) {
                fileCallback.onReceiveValue(null);
                fileCallback = null;
            }
            fileCallback = callback;
            Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("image/*");
            boolean multiple = params != null
                    && params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE;
            if (multiple) intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            try {
                startActivityForResult(Intent.createChooser(intent, "Выберите изображение"), REQ_FILE_CHOOSER);
                return true;
            } catch (ActivityNotFoundException e) {
                fileCallback = null;
                if (callback != null) callback.onReceiveValue(null);
                Toast.makeText(MainActivity.this, "На телефоне не найден выбор файлов", Toast.LENGTH_SHORT).show();
                return false;
            }
        }

        @Override
        public void onPermissionRequest(PermissionRequest request) {
            // Камера и микрофон приложению не нужны. Если WebView запрашивает их - отклоняем.
            if (request != null) request.deny();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE_CHOOSER) {
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    result = new Uri[clip.getItemCount()];
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        result[i] = clip.getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    result = new Uri[]{data.getData()};
                }
            }
            if (fileCallback != null) {
                fileCallback.onReceiveValue(result);
                fileCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    // ---------------------------------------------------------------------------------------------
    // Мост для локального offline-экрана и печати
    // ---------------------------------------------------------------------------------------------

    private final class AndroidBridge {
        @JavascriptInterface
        public String getServerUrl() {
            return currentUrl;
        }

        @JavascriptInterface
        public String getDefaultServerUrl() {
            return DEFAULT_SERVER_URL;
        }

        @JavascriptInterface
        public void connect(String raw) {
            runOnUiThread(() -> {
                String norm = normalizeServerUrl(raw);
                if (norm == null) {
                    Toast.makeText(MainActivity.this,
                            "Неверный адрес. Пример: http://192.168.0.10:5080", Toast.LENGTH_LONG).show();
                    return;
                }
                prefs.edit().putString(PREF_SERVER_URL, norm).apply();
                loadRemote(norm);
            });
        }

        @JavascriptInterface
        public void autoDiscover() {
            runOnUiThread(() -> {
                prefs.edit().remove(PREF_SERVER_URL).apply();
                discoverServers();
            });
        }

        @JavascriptInterface
        public void printPage() {
            runOnUiThread(MainActivity.this::printCurrentPage);
        }

        @JavascriptInterface
        public void shareDiagnostics() {
            runOnUiThread(() -> {
                try {
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType("text/plain");
                    send.putExtra(Intent.EXTRA_SUBJECT, "Dungeon Master Short - диагностика подключения");
                    send.putExtra(Intent.EXTRA_TEXT, diagnosticsText());
                    startActivity(Intent.createChooser(send, "Отправить диагностику"));
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Не удалось открыть отправку: " + e.getMessage(), Toast.LENGTH_LONG).show();
                }
            });
        }
    }

    private void printCurrentPage() {
        try {
            String job = "Dungeon Master Short";
            PrintManager printManager = (PrintManager) getSystemService(Context.PRINT_SERVICE);
            if (printManager == null) throw new IllegalStateException("PrintManager is unavailable");
            PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter(job);
            printManager.print(job, adapter, new PrintAttributes.Builder()
                    .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                    .build());
        } catch (Exception e) {
            Log.e(TAG, "Print failed", e);
            Toast.makeText(this, "Не удалось открыть печать: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Настройки сервера и системная кнопка «Назад»
    // ---------------------------------------------------------------------------------------------

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private void showServerSettings() {
        if (serverDialog != null && serverDialog.isShowing()) return;
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(20);
        box.setPadding(pad, dp(8), pad, 0);

        TextView hint = new TextView(this);
        hint.setText("Адрес компьютера, где запущен DndServerApp. Порт тот же, что у сайта, - 5080. Если телефон подключён по USB с adb reverse, подойдёт http://127.0.0.1:5080.");
        hint.setTextColor(Color.rgb(165, 165, 169));
        hint.setTextSize(12);
        hint.setLineSpacing(0f, 1.15f);
        box.addView(hint, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        final EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint("http://192.168.0.10:5080");
        input.setText(currentUrl);
        input.setSelectAllOnFocus(true);
        input.setTextColor(Color.rgb(237, 237, 239));
        input.setTextSize(14);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(10);
        box.addView(input, lp);

        final AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Сервер Dungeon Master Short")
                .setView(box)
                .setPositiveButton("Подключиться", null)
                .setNeutralButton("Найти автоматически", null)
                .setNegativeButton("Отмена", null)
                .create();
        dialog.setOnShowListener(ignored -> {
            Button positive = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
            positive.setOnClickListener(v -> {
                String norm = normalizeServerUrl(input.getText().toString());
                if (norm == null) {
                    input.setError("Пример: http://192.168.0.10:5080");
                    return;
                }
                prefs.edit().putString(PREF_SERVER_URL, norm).apply();
                dialog.dismiss();
                loadRemote(norm);
            });
            Button neutral = dialog.getButton(AlertDialog.BUTTON_NEUTRAL);
            neutral.setOnClickListener(v -> {
                dialog.dismiss();
                prefs.edit().remove(PREF_SERVER_URL).apply();
                discoverServers();
            });
        });
        dialog.show();
        serverDialog = dialog;
    }

    private void showRootMenu() {
        String[] items = {
                "Настройки сервера",
                "Обновить страницу",
                "Найти сервер автоматически",
                "Выход"
        };
        new AlertDialog.Builder(this)
                .setTitle("Dungeon Master Short")
                .setItems(items, (d, which) -> {
                    if (which == 0) {
                        showServerSettings();
                    } else if (which == 1) {
                        reconnect();
                    } else if (which == 2) {
                        prefs.edit().remove(PREF_SERVER_URL).apply();
                        discoverServers();
                    } else if (which == 3) {
                        finish();
                    }
                })
                .setNegativeButton("Остаться в приложении", null)
                .show();
    }

    @Override
    public void onBackPressed() {
        if (serverDialog != null && serverDialog.isShowing()) {
            serverDialog.dismiss();
            return;
        }
        if (webView != null && webView.canGoBack() && !showingOffline) {
            webView.goBack();
            return;
        }
        // На главном экране «Назад» открывает меню: здесь же настройки сервера.
        showRootMenu();
    }

    // ---------------------------------------------------------------------------------------------
    // Жизненный цикл
    // ---------------------------------------------------------------------------------------------

    @Override
    protected void onPause() {
        super.onPause();
        activityResumed = false;
        mainHandler.removeCallbacks(recoveryRunnable);
        recoveryAttempts = 0;
        if (webView != null) webView.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onResume() {
        super.onResume();
        activityResumed = true;
        if (webView != null) webView.onResume();
        // Если приложение вернули на передний план, а связи ещё нет - пробуем снова.
        if (showingOffline && !discovering) {
            mainHandler.removeCallbacks(recoveryRunnable);
            recoveryAttempts = 0;
            mainHandler.postDelayed(recoveryRunnable, 600L);
        }
    }

    @Override
    protected void onDestroy() {
        activityResumed = false;
        networkToken++;
        mainHandler.removeCallbacks(recoveryRunnable);
        if (networkCallback != null) {
            try {
                ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
                if (cm != null) cm.unregisterNetworkCallback(networkCallback);
            } catch (Exception ignored) {}
            networkCallback = null;
        }
        if (fileCallback != null) {
            fileCallback.onReceiveValue(null);
            fileCallback = null;
        }
        if (serverDialog != null && serverDialog.isShowing()) serverDialog.dismiss();
        if (webView != null) {
            webView.removeJavascriptInterface("DndAndroid");
            webView.stopLoading();
            webView.setWebChromeClient(null);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
