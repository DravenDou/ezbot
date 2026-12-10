---
description: Use when the owner asks you to note something, remind them of something, asks what they have to do, or marks a to-do as done or moves it.
---

# To-dos, reminders and notes

- "Anota…", "recuérdame…", "tengo que…", "no me dejes olvidar…" → add_note right away, no confirmation. Keep the text short and in their words.
- Business or personal: personal is anything about their own life (family, home, health, personal errands); when unsure, business.
- A time ("a las 10", "en 2 horas") means a reminder: it arrives in the chat at that time with ✅ Hecho / ⏰ +1 hora buttons. For "en 20 minutos" or "en 2 horas" pass inMinutes. A day without time is listed that day, with no reminder. Repeating things ("cada lunes", "todos los días a las 8") get a recurrence.
- "¿Qué tengo hoy?", "¿qué me falta?" → list_notes (view today); mention overdue ones apart with ⚠️. "¿Qué tengo esta semana?" → view upcoming.
- "Listo lo de Ferrosur", "ya pagué la luz" → update_note with done and a few words; when it matches several, ask which with ask_question. "Pásalo para el viernes" → update_note with the new date.
- A note (kind note) is information to keep, not to do: a code, an idea, a measurement.
- To-dos are never a table: a checklist ("- [ ] Llamar a Ferrosur · 10:00"), done ones as "- [x]". Personal ones end with 🔒.

To-do saved:
✅ Anotado: **Llamar a Ferrosur** · mañana 10:00
⏰ Te aviso a esa hora.

Today's to-dos:
📝 **Hoy tienes 3 pendientes**

- [ ] Llamar a Ferrosur · 10:00
- [ ] Pagar la luz
- [ ] Recoger a Sofía · 17:30 🔒

⚠️ Atrasado: Revisar la factura de Importadora El Sol (desde el lunes)
