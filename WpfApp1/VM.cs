using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Controls.Primitives;
using System.Windows.Input;

namespace WpfApp1
{
    internal class VM : INotifyPropertyChanged
    {
        private int proficiencyBonus = 2;
        private int strength = 10;
        private int agility = 10;
        private int physique = 10;
        private int intelligence = 10;
        private int wisdom = 10;
        private int charisma = 10;

        public int Strength
        {
            get => strength;
            set
            {
                if (value < 1) value = 1;
                if (value > 30) value = 30;

                if (strength != value)
                {
                    strength = value;
                    N();
                    N(nameof(StrengthModifier));
                    RefreshSkills();
                }
            }
        }
        public string StrengthModifier
        {
            get
            {
                int mod = (Strength - 10) / 2;
                return mod > 0 ? $"+{mod}" : mod.ToString();
            }
        }

        public int Agility
        {
            get => agility;
            set
            {
                if (value < 1) value = 1;
                if (value > 30) value = 30;

                if (agility != value)
                {
                    agility = value;
                    N();
                    N(nameof(AgilityModifier));
                    RefreshSkills();
                }
            }
        }
        public string AgilityModifier
        {
            get
            {
                int mod = (Agility - 10) / 2;
                return mod > 0 ? $"+{mod}" : mod.ToString();
            }
        }
        
        public int Physique
        {
            get => physique;
            set
            {
                if (value < 1) value = 1;
                if (value > 30) value = 30;

                if (physique != value)
                {
                    physique = value;
                    N();
                    N(nameof(PhysiqueModifier));
                    RefreshSkills();
                }
            }
        }
        public string PhysiqueModifier
        {
            get
            {
                int mod = (Physique - 10) / 2;
                return mod > 0 ? $"+{mod}" : mod.ToString();
            }
        }
        
        public int Intelligence
        {
            get => intelligence;
            set
            {
                if (value < 1) value = 1;
                if (value > 30) value = 30;

                if (intelligence != value)
                {
                    intelligence = value;
                    N();
                    N(nameof(IntelligenceModifier));
                    RefreshSkills();
                }
            }
        }
        public string IntelligenceModifier
        {
            get
            {
                int mod = (Intelligence - 10) / 2;
                return mod > 0 ? $"+{mod}" : mod.ToString();
            }
        }

        public int Wisdom
        {
            get => wisdom;
            set
            {
                if (value < 1) value = 1;
                if (value > 30) value = 30;

                if (wisdom != value)
                {
                    wisdom = value;
                    N();
                    N(nameof(WisdomModifier));
                    RefreshSkills();
                }
            }
        }
        public string WisdomModifier
        {
            get
            {
                int mod = (Wisdom - 10) / 2;
                return mod > 0 ? $"+{mod}" : mod.ToString();
            }
        }

        public int Charisma
        {
            get => charisma;
            set
            {
                if (value < 1) value = 1;
                if (value > 30) value = 30;

                if (charisma != value)
                {
                    charisma = value;
                    N();
                    N(nameof(CharismaModifier));
                    RefreshSkills();
                }
            }
        }
        public string CharismaModifier
        {
            get
            {
                int mod = (Charisma - 10) / 2;
                return mod > 0 ? $"+{mod}" : mod.ToString();
            }
        }

        public int ProficiencyBonus
        {
            get => proficiencyBonus;
            set { if (proficiencyBonus != value) { proficiencyBonus = value; N(); RefreshSkills(); } }
        }
        private void RefreshSkills()
        {
            SkillsStrength.Clear();
            SkillsStrength.Add(new SkillRow("Атлетика", StrengthModifier, ProficiencyBonus));
            SkillsAgility.Clear();
            SkillsAgility.Add(new SkillRow("Акробатика", AgilityModifier, ProficiencyBonus));
            SkillsAgility.Add(new SkillRow("Ловкость рук", AgilityModifier, ProficiencyBonus));
            SkillsAgility.Add(new SkillRow("Скрытность", AgilityModifier, ProficiencyBonus));
            SkillsPhysique.Clear();
            SkillsIntelligence.Clear();
            SkillsIntelligence.Add(new SkillRow("Анализ", IntelligenceModifier, ProficiencyBonus));
            SkillsIntelligence.Add(new SkillRow("История", IntelligenceModifier, ProficiencyBonus));
            SkillsIntelligence.Add(new SkillRow("Магия", IntelligenceModifier, ProficiencyBonus));
            SkillsIntelligence.Add(new SkillRow("Природа", IntelligenceModifier, ProficiencyBonus));
            SkillsIntelligence.Add(new SkillRow("Религия", IntelligenceModifier, ProficiencyBonus));
            SkillsWisdom.Clear();
            SkillsWisdom.Add(new SkillRow("Восприятие", WisdomModifier, ProficiencyBonus));
            SkillsWisdom.Add(new SkillRow("Выживание", WisdomModifier, ProficiencyBonus));
            SkillsWisdom.Add(new SkillRow("Медицина", WisdomModifier, ProficiencyBonus));
            SkillsWisdom.Add(new SkillRow("Проницательность", WisdomModifier, ProficiencyBonus));
            SkillsWisdom.Add(new SkillRow("Уход за животными", WisdomModifier, ProficiencyBonus));
            SkillsCharisma.Clear();
            SkillsCharisma.Add(new SkillRow("Выступление", CharismaModifier, ProficiencyBonus));
            SkillsCharisma.Add(new SkillRow("Запугивание", CharismaModifier, ProficiencyBonus));
            SkillsCharisma.Add(new SkillRow("Обман", CharismaModifier, ProficiencyBonus));
            SkillsCharisma.Add(new SkillRow("Убеждение", CharismaModifier, ProficiencyBonus));
        }

        public ObservableCollection<SkillRow> SkillsStrength { get; } = new();
        public ObservableCollection<SkillRow> SkillsAgility { get; } = new();
        public ObservableCollection<SkillRow> SkillsPhysique { get; } = new();
        public ObservableCollection<SkillRow> SkillsIntelligence { get; } = new();
        public ObservableCollection<SkillRow> SkillsWisdom { get; } = new();
        public ObservableCollection<SkillRow> SkillsCharisma { get; } = new();

        public ObservableCollection<Item> Items { get; set; } = new()
        {

        };
        public VM()
        {
            RefreshSkills();
        }
        private void TriState_Click(object sender, MouseButtonEventArgs e)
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
        public event PropertyChangedEventHandler? PropertyChanged;
        void N([CallerMemberName]string name = "")
        {
            PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name));
        }
    }
}
