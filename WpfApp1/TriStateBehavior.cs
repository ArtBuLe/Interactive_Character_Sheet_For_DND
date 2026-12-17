using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls.Primitives;
using System.Windows.Input;

namespace WpfApp1
{
    public static class TriStateBehavior
    {
        public static readonly DependencyProperty IsEnabledProperty =
            DependencyProperty.RegisterAttached(
                "IsEnabled", typeof(bool), typeof(TriStateBehavior),
                new PropertyMetadata(false, OnIsEnabledChanged));

        public static bool GetIsEnabled(DependencyObject obj) => (bool)obj.GetValue(IsEnabledProperty);
        public static void SetIsEnabled(DependencyObject obj, bool value) => obj.SetValue(IsEnabledProperty, value);

        private static void OnIsEnabledChanged(DependencyObject d, DependencyPropertyChangedEventArgs e)
        {
            if (d is ToggleButton tb)
            {
                if ((bool)e.NewValue)
                    tb.PreviewMouseLeftButtonDown += Tb_PreviewMouseLeftButtonDown;
                else
                    tb.PreviewMouseLeftButtonDown -= Tb_PreviewMouseLeftButtonDown;
            }
        }

        private static void Tb_PreviewMouseLeftButtonDown(object sender, MouseButtonEventArgs e)
        {
            if (sender is ToggleButton tb)
            {
                tb.IsChecked = tb.IsChecked switch
                {
                    false => true,
                    true => null,
                    _ => false
                };
                e.Handled = true;
            }
        }
    }
}
