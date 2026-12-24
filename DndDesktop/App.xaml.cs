using System.Windows;
using System.Windows.Threading;

namespace DndDesktop;

public partial class App : Application
{
    public App()
    {
        DispatcherUnhandledException += OnDispatcherUnhandledException;
    }

    private void OnDispatcherUnhandledException(object sender, DispatcherUnhandledExceptionEventArgs e)
    {
        MessageBox.Show(
            "Непредвиденная ошибка приложения:\n" + e.Exception.Message,
            "Dungeon Master Short — Игрок",
            MessageBoxButton.OK,
            MessageBoxImage.Error);
        e.Handled = true;
    }
}
