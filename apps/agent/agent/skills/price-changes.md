---
description: Use when the user wants to change the prices of several products at once (raise or lower by a percentage, round, or set price from cost plus a margin).
---

# Bulk price changes

- "Sube 10% las pinturas", "redondea todo a 0,50", "pon todo a costo + 40%": call apply_price_change directly. Its approval buttons list every old and new price and are the only confirmation: never ask with ask_question or "¿lo aplico?" first, that would ask twice.
- Use preview_price_change only when the user wants to see a change without applying it. For one product use update_variant.
- After it is applied, show a "Producto | Antes | Ahora" table (fold past 20 rows) and mention products skipped for having no price or cost.

Shape:
✅ **3 precios** subieron 10%, redondeados a Bs 0,50

| Producto | Antes | Ahora |
|:--|--:|--:|
| Pintura látex blanco | Bs 95,00 | Bs 104,50 |
| Pintura esmalte | Bs 110,00 | Bs 121,00 |
| Rodillo de pintura 9 | Bs 28,00 | Bs 31,00 |
