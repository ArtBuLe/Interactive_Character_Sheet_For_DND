using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

/// <summary>
/// Серверный разбор и бросок формул вида "2d6+3", "2d8 + 1d6 + 2", "15".
/// Кубики — криптослучайные (RandomNumberGenerator), не Random.Shared.
/// </summary>
public sealed class DiceRollResult
{
    public string Formula { get; set; } = "";
    public long Total { get; set; }
    public long Modifier { get; set; }
    public List<JsonObject> Dice { get; } = new();
    public List<JsonObject> Terms { get; } = new();
    public string Text { get; set; } = "";
}

public static class Dice
{
    public const int MaxDiceCount = 100;      // кубиков в одном слагаемом
    public const int MaxDiceSides = 1000;     // граней
    public const int MaxTotalDice = 200;      // кубиков в формуле
    public const int MaxTerms = 20;
    public const long MaxConstant = 1_000_000;

    private sealed class Term
    {
        public bool IsDice;
        public int Count;
        public int Sides;
        public long Const;
        public int Sign = 1;
    }

    /// <summary>Бросает формулу. При некорректной формуле бросает ApiException(400).</summary>
    public static DiceRollResult RollFormula(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
            throw new ApiException(400, "Формула броска не задана.");
        if (raw.Length > 200)
            throw new ApiException(400, "Слишком длинная формула броска.");

        var s = new string(raw.Where(c => !char.IsWhiteSpace(c)).ToArray());
        if (s.Length == 0)
            throw new ApiException(400, "Формула броска не задана.");
        // Отрицательный ведущий знак не поддерживаем: "-1d6" должен быть ошибкой.
        if (s[0] == '-' || s[0] == '+')
            throw new ApiException(400, "Формула не должна начинаться со знака. Пример: 2d6+3.");

        var terms = new List<Term>();
        int pos = 0;
        int sign = 1;
        int totalDice = 0;
        while (pos < s.Length)
        {
            if (terms.Count >= MaxTerms)
                throw new ApiException(400, "Слишком много слагаемых в формуле.");
            int start = pos;
            // Число (либо количество кубиков, либо константа)
            while (pos < s.Length && char.IsDigit(s[pos])) pos++;
            if (pos == start)
                throw new ApiException(400, $"Некорректная формула броска около позиции {pos + 1}.");
            var numText = s[start..pos];
            if (numText.Length > 9)
                throw new ApiException(400, "Слишком большое число в формуле броска.");
            if (!int.TryParse(numText, out int num) || num < 0)
                throw new ApiException(400, "Некорректное число в формуле броска.");

            if (pos < s.Length && (s[pos] == 'd' || s[pos] == 'D' || s[pos] == 'к' || s[pos] == 'К'))
            {
                pos++;
                int sidesStart = pos;
                while (pos < s.Length && char.IsDigit(s[pos])) pos++;
                if (pos == sidesStart)
                    throw new ApiException(400, "После символа d нужно указать число граней кубика (например, d6).");
                var sidesText = s[sidesStart..pos];
                if (sidesText.Length > 9 || !int.TryParse(sidesText, out int sides))
                    throw new ApiException(400, "Некорректное число граней кубика.");
                if (num < 1)
                    throw new ApiException(400, "Количество кубиков должно быть не меньше 1.");
                if (num > MaxDiceCount)
                    throw new ApiException(400, $"Слишком много кубиков в одном слагаемом (максимум {MaxDiceCount}).");
                if (sides < 2)
                    throw new ApiException(400, "У кубика должно быть не меньше 2 граней.");
                if (sides > MaxDiceSides)
                    throw new ApiException(400, $"Слишком много граней у кубика (максимум {MaxDiceSides}).");
                totalDice += num;
                if (totalDice > MaxTotalDice)
                    throw new ApiException(400, $"Слишком много кубиков в формуле (максимум {MaxTotalDice}).");
                terms.Add(new Term { IsDice = true, Count = num, Sides = sides, Sign = sign });
            }
            else
            {
                if (num > MaxConstant)
                    throw new ApiException(400, "Слишком большая константа в формуле броска.");
                terms.Add(new Term { IsDice = false, Const = num, Sign = sign });
            }

            if (pos >= s.Length) break;
            if (s[pos] == '+') sign = 1;
            else if (s[pos] == '-') sign = -1;
            else throw new ApiException(400, $"Некорректный символ «{s[pos]}» в формуле броска. Поддерживаются d, +, -.");
            pos++;
            if (pos >= s.Length)
                throw new ApiException(400, "Формула не должна заканчиваться знаком + или -.");
        }

        if (terms.Count == 0)
            throw new ApiException(400, "Формула броска пуста.");

        var result = new DiceRollResult();
        var formula = new StringBuilder();
        var textParts = new List<string>();
        long total = 0;
        long modifier = 0;

        for (int ti = 0; ti < terms.Count; ti++)
        {
            var t = terms[ti];
            string prefix = ti == 0 ? (t.Sign < 0 ? "-" : "") : (t.Sign < 0 ? "-" : "+");
            if (!t.IsDice)
            {
                modifier += t.Sign * t.Const;
                total += t.Sign * t.Const;
                formula.Append(prefix).Append(t.Const);
                textParts.Add(prefix + t.Const);
                result.Terms.Add(new JsonObject
                {
                    ["kind"] = "const",
                    ["value"] = t.Const,
                    ["sign"] = t.Sign
                });
                continue;
            }

            var values = new List<int>(t.Count);
            long subtotal = 0;
            var diceArr = new JsonArray();
            for (int i = 0; i < t.Count; i++)
            {
                int v = RandomNumberGenerator.GetInt32(1, t.Sides + 1);
                values.Add(v);
                subtotal += v;
                diceArr.Add(v);
                result.Dice.Add(new JsonObject
                {
                    ["type"] = "d" + t.Sides,
                    ["sides"] = t.Sides,
                    ["value"] = v
                });
            }
            total += t.Sign * subtotal;
            formula.Append(prefix).Append(t.Count).Append('d').Append(t.Sides);
            var valuesText = t.Count == 1 ? values[0].ToString() : "(" + string.Join("+", values) + ")";
            textParts.Add(prefix + valuesText);
            result.Terms.Add(new JsonObject
            {
                ["kind"] = "dice",
                ["count"] = t.Count,
                ["sides"] = t.Sides,
                ["values"] = diceArr,
                ["subtotal"] = subtotal,
                ["sign"] = t.Sign
            });
        }

        result.Formula = formula.ToString();
        result.Modifier = modifier;
        result.Total = total;
        result.Text = result.Formula + " = " + string.Join("", textParts) + " = " + total;
        return result;
    }
}
