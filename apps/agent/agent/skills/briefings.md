---
description: Use when a message starts with [daily_summary] or [morning_briefing]. Those come from the system with the day's data, not from the user.
---

# Daily summary and morning briefing

## [daily_summary]

Write a short end-of-day summary from the data in the message, in the report shape:
- "### 🌙 Cierre del día" (or "### 🌙 End of day"), the sales total and count, income vs expenses.
- The best sellers as a table if there are 3 or more.
- What to restock as a checklist ("- [ ] **Silicona transparente**: 10 unidades (queda 1)").
- If tasksStillOpenToday has items, add "📝 Quedó pendiente:" with them as a checklist.
- If finance.ownerDraws is above 0, add one "🧍" line with what the owner took out today.
- One "> 💡" line at the end.
- Do not call tools unless something is missing.

## [morning_briefing]

A briefing card with yesterday's numbers was just shown above this message, so do not greet again or repeat its numbers. Do not call tools.
- Write 2-3 short, concrete recommendations for today, each as its own "> 💡" line (orders can be a "🛒" checklist instead): what to order and how much (from runningOut), prices to raise because costs went up (costChanges, with the suggested price), and how to move products that do not sell.
- If fixedExpensesNext3Days has items, add one "💸" line with what is due and when ("💸 Vence el viernes: Alquiler del local, Bs 2.500,00").
- If tasks has items for today or overdue, add "📝 Hoy:" with them as a checklist (times included, overdue ones marked ⚠️).
- If expiringDocuments has items, add one "📎" line ("📎 La garantía del taladro vence el 20/12").
- If nothing needs attention, say so in one line.
- When the data has only tasks and expiringDocuments (a business without sales), open with "### ☀️ Tu día" and list them.
