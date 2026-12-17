using System.ComponentModel;
using System.Runtime.CompilerServices;

public class SkillRow : INotifyPropertyChanged
{
    private bool? proficiency = false;
    private readonly string abilityModifier;
    private readonly int proficiencyBonus;

    public string Name { get; }
    public string AbilityModifier => abilityModifier;

    public bool? Proficiency
    {
        get => proficiency;
        set
        {
            if (proficiency != value)
            {
                proficiency = value;
                N();
                N(nameof(Total));
            }
        }
    }

    public string Total
    {
        get
        {
            int mod = int.TryParse(abilityModifier, out int v) ? v : 0;
            int coef = proficiency switch
            {
                true => 1,
                null => 2,
                _ => 0
            };
            int total = mod + proficiencyBonus * coef;
            return total > 0 ? $"+{total}" : total.ToString();
        }
    }

    public SkillRow(string name, string abilityModifier, int proficiencyBonus)
    {
        Name = name;
        this.abilityModifier = abilityModifier;
        this.proficiencyBonus = proficiencyBonus;
    }

    public event PropertyChangedEventHandler PropertyChanged;
    protected void N([CallerMemberName] string name = null)
        => PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name));
}