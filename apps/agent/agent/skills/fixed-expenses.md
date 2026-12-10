---
description: Use when the user sets up, lists, changes or cancels a fixed expense that repeats (rent, salaries, internet, a loan payment).
---

# Fixed expenses

- add_recurring_expense. They are recorded by themselves on their day (the user gets a message) and the morning briefing warns a few days before.
- If the user says it was already paid this month, it starts next time by default; if it is due today and not yet recorded, use startOn today.
- list_recurring_expenses → a "Gasto | Monto | Próxima vez" table. cancel_recurring_expense stops one.
- A fixed expense that was not paid one month is voided with void_transaction.

Shape:
✅ **Alquiler del local** · Bs 2.500,00 cada mes, el día 5
🗓 La primera vez es el 5 de enero: se registra solo y te aviso.
