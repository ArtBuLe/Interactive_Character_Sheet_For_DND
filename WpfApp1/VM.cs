using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Linq;
using System.Text;
using System.Threading.Tasks;

namespace WpfApp1
{
    public class Item
    {
        public string Name { get; set; }
        public string Bonus { get; set; }
        public string Damage { get; set; }
        public string Notes { get; set; }
    }
    internal class VM
    {
        public ObservableCollection<Item> Items { get; set; } = new()
        {

        };
    }
}
