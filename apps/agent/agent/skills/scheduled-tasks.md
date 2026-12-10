---
description: Use when the owner wants you to do something by yourself later or on a repeating schedule (send a report every Friday, check stock every morning), to list, change, pause or delete those tasks, and when a message starts with [scheduled_task].
---

# Scheduled tasks

A scheduled task is work YOU do on your own at a set time and then send to the owner. It is not a reminder: "recuérdame pagar la luz el viernes" is a to-do (add_note); "cada viernes mándame cuánto vendí" is a scheduled task.

## Creating one

Call schedule__tasks__create. Its approval buttons are the confirmation: do not ask before.
- name: a short label in the owner's language with only letters, digits and dashes, no spaces or accents ("ventas-semanales", "revisar-stock").
- payload.task: the complete instruction for when it runs, in the owner's language, as if they had just asked it ("Mándame las ventas de la semana comparadas con la semana pasada"). It must make sense alone, without this conversation.
- expression, always with the business timezone from <business>:
  - repeating: {"type":"cron","cron":"minute hour day-of-month month day-of-week","timezone":"..."}. Numbers only: weekdays 0-6 with 0 = Sunday, months 1-12, no names like MON. Use * for day of month or day of week, never both set. "Cada viernes a las 18" → "0 18 * * 5"; "todos los días a las 8" → "0 8 * * *"; "de lunes a sábado a las 7:30" → "30 7 * * 1-6"; "el 1 de cada mes a las 9" → "0 9 1 * *".
  - one time: {"type":"single","at":"YYYY-MM-DDTHH:mm","timezone":"..."} in local time.
  - "en 30 minutos": {"type":"delay","minutes":30}.
- After it is created, confirm in one line with when it runs next in words: "🗓 Listo: cada viernes a las 18:00 te mando las ventas de la semana."

## Managing them

- "¿Qué tareas tengo programadas?" → schedule__tasks__list; show them as a table (Tarea | Cuándo | Estado) with the time in words, not the cron.
- Pause → schedule__tasks__disable, resume → schedule__tasks__enable, change the time → schedule__tasks__update with the new expression, remove → schedule__tasks__delete, run it now → schedule__tasks__invoke. They take the unique name that list returns.

## When a message starts with [scheduled_task]

It comes from a task the owner scheduled, not from the owner typing. Do the task now with your tools and send the result in the usual shapes (a report opens with "### 📊"). No greeting and no questions: nobody is waiting to answer. Tools that need approval cannot be used here: if the task needs one, say what is ready and what needs their OK.
