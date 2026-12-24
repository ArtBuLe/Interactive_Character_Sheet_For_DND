using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using DndDesktop.Services;
using DndDesktop.Views;

namespace DndDesktop;





public partial class MainWindow : Window
{
    private const int DwmwaUseImmersiveDarkMode = 20;

    [DllImport("dwmapi.dll", PreserveSig = true)]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    private DndApiClient? _api;
    private UIElement? _nativeView;
    private bool _connecting;
    private bool _lastStatusWasError;
    private string? _activeBaseUrl;

    public MainWindow()
    {
        InitializeComponent();
        var saved = DesktopSettingsStore.Load();
        UrlBox.Text = string.IsNullOrWhiteSpace(saved.LastServerUrl) ? "http://localhost:5080" : saved.LastServerUrl;
        Loaded += MainWindow_Loaded;
        Closed += MainWindow_Closed;
    }

    protected override void OnSourceInitialized(EventArgs e)
    {
        base.OnSourceInitialized(e);
        try
        {
            var handle = new WindowInteropHelper(this).Handle;
            var enabled = 1;
            _ = DwmSetWindowAttribute(handle, DwmwaUseImmersiveDarkMode, ref enabled, sizeof(int));
        }
        catch
        {

        }
    }

    private async void MainWindow_Loaded(object sender, RoutedEventArgs e)
    {
        var saved = DesktopSettingsStore.Load();
        if (!string.IsNullOrWhiteSpace(saved.LastServerUrl))
        {
            UrlBox.Text = saved.LastServerUrl;
            await ConnectAsync(saved.LastServerUrl);
        }
        else
        {
            UrlBox.Focus();
            UrlBox.SelectAll();
        }
    }

    private void MainWindow_Closed(object? sender, EventArgs e)
    {
        if (_nativeView is PlayerShell shell) shell.DisposeShell();
        _api?.Dispose();
    }

    private async void ConnectButton_Click(object sender, RoutedEventArgs e) => await ConnectAsync(UrlBox.Text);

    private void CancelButton_Click(object sender, RoutedEventArgs e)
    {
        if (_connecting || string.IsNullOrWhiteSpace(_activeBaseUrl) || _nativeView == null) return;
        ConnectionPanel.Visibility = Visibility.Collapsed;
        NativeHost.Visibility = Visibility.Visible;
        NativeHost.Focus();
    }

    private async void UrlBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key != Key.Enter || _connecting) return;
        e.Handled = true;
        await ConnectAsync(UrlBox.Text);
    }

    private void UrlBox_TextChanged(object sender, System.Windows.Controls.TextChangedEventArgs e)
    {
        if (_connecting || !_lastStatusWasError) return;
        StatusBox.Visibility = Visibility.Collapsed;
        _lastStatusWasError = false;
    }

    private async Task ConnectAsync(string? rawUrl)
    {
        if (_connecting) return;
        if (!ServerProbe.TryNormalize(rawUrl, out var baseUrl, out var validationError))
        {
            SetStatus("Проверьте адрес", validationError, isError: true);
            UrlBox.Focus();
            UrlBox.SelectAll();
            return;
        }

        SetBusy(true);
        HideStatus();
        var probe = await ServerProbe.CheckAsync(baseUrl);
        if (!probe.Ok)
        {
            SetBusy(false);
            SetStatus("Сервер недоступен", probe.Message, isError: true);
            UrlBox.Focus();
            UrlBox.SelectAll();
            return;
        }

        try
        {

            if (_nativeView is PlayerShell oldShell) oldShell.DisposeShell();
            _api?.Dispose();
            _api = new DndApiClient(baseUrl);
            _activeBaseUrl = baseUrl;
            DesktopSettingsStore.Save(new DesktopSettings { LastServerUrl = baseUrl });
            SetBusy(false);
            ConnectionPanel.Visibility = Visibility.Collapsed;
            NativeHost.Visibility = Visibility.Visible;
            Title = "Dungeon Master Short — Игрок · " + new Uri(baseUrl).Authority;
            ShowLogin();
        }
        catch (Exception ex)
        {
            SetBusy(false);
            SetStatus("Не удалось начать работу с сервером", ex.Message, isError: true);
        }
    }

    private void SetNative(UIElement view)
    {
        if (ReferenceEquals(_nativeView, view)) return;
        if (_nativeView is PlayerShell oldShell) oldShell.DisposeShell();
        _nativeView = view;
        NativeHost.Children.Clear();
        NativeHost.Children.Add(view);
    }

    private void ShowLogin()
    {
        if (_api == null) return;
        var view = new LoginView(_api);
        view.SettingsRequested += ShowConnectionSettings;
        view.LoggedIn += ShowLobby;
        SetNative(view);
    }

    private async void ShowLobby()
    {
        if (_api == null) return;
        try
        {
            var me = await _api.RefreshMeAsync();
            if (me == null)
            {
                ShowLogin();
                return;
            }
            ShowLobbyView();
        }
        catch (ApiException ex)
        {
            ShowLogin();
            SetStatusForNativeError(ex.Message);
        }
        catch (Exception ex)
        {
            ShowLogin();
            SetStatusForNativeError(ex.Message);
        }
    }

    private void ShowLobbyView()
    {
        if (_api == null) return;
        var view = new LobbyView(_api);
        view.SettingsRequested += ShowConnectionSettings;
        view.LogoutRequested += async () =>
        {
            if (_api == null) return;
            await _api.LogoutAsync();
            ShowLogin();
        };
        view.NeedsCharacter += room => ShowCreateHero(room);
        view.Entered += room => _ = OpenWorkspaceAsync(room);
        SetNative(view);
    }

    private void ShowCreateHero(JsonObject room)
    {
        if (_api == null) return;
        var view = new CreateHeroView(_api, room);
        view.BackRequested += async () =>
        {
            if (_api == null) return;
            try { await _api.RefreshMeAsync(); } catch { }
            ShowLobbyView();
        };
        view.Created += () => _ = OpenWorkspaceAsync(room);
        SetNative(view);
    }

    private async Task OpenWorkspaceAsync(JsonObject room)
    {
        if (_api == null || string.IsNullOrEmpty(_api.RoomId)) return;
        try
        {
            var response = await _api.GetStateAsync(_api.RoomId);
            if (_api.Role != "player") throw new ApiException(0, "Сервер не подтвердил роль игрока для этой комнаты.");
            var shell = new PlayerShell(_api, response);
            shell.SettingsRequested += ShowConnectionSettings;
            shell.LogoutRequested += async () =>
            {
                if (_api == null) return;
                await _api.LogoutAsync();
                ShowLogin();
            };
            shell.RoomsRequested += async () =>
            {
                if (_api == null) return;
                try { await _api.RefreshMeAsync(); ShowLobbyView(); }
                catch (Exception ex) { MessageBox.Show(this, ex.Message, "Dungeon Master Short", MessageBoxButton.OK, MessageBoxImage.Warning); }
            };
            SetNative(shell);
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, "Не удалось загрузить состояние комнаты с сервера:\n" + ex.Message, "Dungeon Master Short — Игрок", MessageBoxButton.OK, MessageBoxImage.Warning);
            ShowLobbyView();
        }
    }

    private void ShowConnectionSettings()
    {
        if (_connecting) return;
        HideStatus();
        CancelButton.Visibility = string.IsNullOrWhiteSpace(_activeBaseUrl) || _nativeView == null ? Visibility.Collapsed : Visibility.Visible;
        ConnectionPanel.Visibility = Visibility.Visible;
        NativeHost.Visibility = Visibility.Collapsed;
        UrlBox.Text = _activeBaseUrl ?? UrlBox.Text;
        UrlBox.Focus();
        UrlBox.SelectAll();
    }

    private void SetStatusForNativeError(string message)
    {


        if (_nativeView is LoginView) Title = "Dungeon Master Short — Игрок · " + (new Uri(_activeBaseUrl ?? "http://localhost").Authority) + " · " + message;
    }

    private void SetBusy(bool busy)
    {
        _connecting = busy;
        ConnectButton.IsEnabled = !busy;
        ConnectButton.Content = busy ? "Проверяем сервер…" : "Подключиться";
        BusyBar.Visibility = busy ? Visibility.Visible : Visibility.Collapsed;
        UrlBox.IsEnabled = !busy;
        CancelButton.IsEnabled = !busy;
        CancelButton.Visibility = !busy && !string.IsNullOrWhiteSpace(_activeBaseUrl) && _nativeView != null ? Visibility.Visible : Visibility.Collapsed;
    }

    private void HideStatus()
    {
        StatusBox.Visibility = Visibility.Collapsed;
        _lastStatusWasError = false;
    }

    private void SetStatus(string title, string message, bool isError)
    {
        _lastStatusWasError = isError;
        StatusTitle.Text = title;
        StatusText.Text = message;
        StatusTitle.Foreground = Brush(isError ? "#FFD2D9" : "#C6F3D5");
        StatusText.Foreground = Brush(isError ? "#E9B8C1" : "#A8DABB");
        StatusBox.Background = Brush(isError ? "#2C1D23" : "#182A22");
        StatusBox.BorderBrush = Brush(isError ? "#5D3341" : "#2F624B");
        StatusBox.Visibility = Visibility.Visible;
    }

    private static SolidColorBrush Brush(string hex)
    {
        var color = (Color)ColorConverter.ConvertFromString(hex);
        var brush = new SolidColorBrush(color);
        brush.Freeze();
        return brush;
    }
}
