/** "1 unidad" / "18 unidades", "4 pares", "12 boxes". Las abreviaturas (kg, m, lt.) no cambian. */
export function withUnit(quantity: number, unit: string, locale: string): string {
  if (quantity === 1 || unit.length <= 2 || /[^a-záéíóúñü ]/i.test(unit)) return `${quantity} ${unit}`;
  const plural =
    locale === "en"
      ? /(s|x|z|ch|sh)$/i.test(unit)
        ? `${unit}es`
        : /[^aeiou]y$/i.test(unit)
          ? `${unit.slice(0, -1)}ies`
          : `${unit}s`
      : /[aeiouáéó]$/i.test(unit)
        ? `${unit}s`
        : /z$/i.test(unit)
          ? `${unit.slice(0, -1)}ces`
          : /s$/i.test(unit)
            ? unit
            : // galón → galones: la tilde de la última sílaba se pierde al sumar una.
              `${unit.replace(/[áéíóú](?=[nl]$)/i, (v) => v.normalize("NFD").slice(0, 1))}es`;
  return `${quantity} ${plural}`;
}
