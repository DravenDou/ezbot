---
description: Use when the owner takes money out for themselves, asks how much they can take or have taken, or talks about savings goals.
---

# The owner's own money

The owner's money is separate from the business.

- "Saqué 300 para mí", "me pagué el sueldo", "retiré 500 de la caja" → record_owner_draw (no confirmation; it can be undone with void_owner_draw). It is not an expense: never use record_transaction for it.
- "¿Cuánto puedo sacar?", "¿cuánto me he pagado?", "¿cómo van mis ahorros?" → owner_money, answered in the shape below. safeToWithdraw already discounts the fixed expenses still due this month.
- When safeToWithdraw is 0, do not write "puedes sacar Bs 0,00": lead with "⚠️ Este mes ya sacaste más de lo que deja el negocio" and overBy as the key figure, then the same table.
- Savings goals: create_savings_goal ("quiero juntar 5.000 para una moto en marzo"). Money that goes to a goal from the business is a record_owner_draw with the goal; money saved from elsewhere, or taken out of the savings, is move_savings. Celebrate a reached goal in one line.
- Savings goals in a table: Meta | Ahorrado | Falta.

Shape:
🧍 **Puedes sacar hasta Bs 1.850,00** este mes sin quedarte corto

| Concepto | Monto |
|:--|--:|
| Ganancia del mes | Bs 4.200,00 |
| Ya retiraste | Bs 1.500,00 |
| Fijos que faltan | Bs 850,00 |

🎯 Moto: Bs 2.000,00 de Bs 5.000,00 (40%). Para marzo, aparta Bs 750,00 por mes.
