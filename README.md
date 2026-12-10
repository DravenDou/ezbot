# ezbot

A Telegram bot that runs the stock, sales and money of a small business. You tell it what kind of business you have and it sets itself up from a template. After that you just talk to it: text, voice notes, or a photo of a supplier invoice. A web dashboard shows everything as it happens.

Made with [eve](https://eve.dev) for the eve Builder Challenge.

Example: "vendí 2 martillos, pagaron con QR" records the sale, takes the hammers out of stock, books the income and tells you if hammers are running low.

The chat uses the newer Telegram bot features:

- Replies stream in while the agent works, and you can see the step it is on.
- A pinned "today" panel that updates by itself after every sale.
- Charts you can tap: sales by day, best sellers, payment methods and busy hours.
- A quick-sale register: tap the products, tap the payment method, done. It doesn't go through the model.
- A morning briefing with yesterday's numbers, what runs out soon and costs that went up.
- Restock orders split by supplier, with buttons to send each one by WhatsApp or Telegram.
- Price changes in bulk ("raise paint 10% and round to 0.50"). The confirmation lists every old and new price.
- Fixed expenses like rent or salaries that record themselves on their day.
- Excel exports of the inventory, sales, income and expenses, or purchases, sent to the chat.
- To-dos and reminders ("call Ferrosur tomorrow at 10"). The reminder arrives at that time with Done and +1 hour buttons, and the morning briefing lists the day's to-dos.
- Tasks it does by itself on a schedule ("every Friday at 6 pm send me the week's sales"). You approve each one with a button that says what it will do and when, and you can list, pause or delete them by asking.
- It remembers what you tell it to ("I close at 2 pm on Saturdays") and uses it later.
- Photos and PDFs you send are kept. File an invoice or a warranty and ask for it months later; warranties close to expiring show up in the briefing.
- It can look things up in everything said in the chat and everything recorded ("what did Ferrosur say about the cement price?"). Postgres full-text search does the work and the model only reads the few best matches, so a year of chat costs a few hundred tokens per question instead of the whole history. "Forget what I told you about…" deletes those messages, and messages older than a year are dropped (`HISTORY_RETENTION_DAYS`).
- Your own money apart from the business: what you take out for yourself doesn't count as an expense, it tells you how much you can still take this month, and it tracks savings goals.
- The Panel button opens the dashboard inside Telegram, signed in with your Telegram account.

It works in Spanish and English, with any currency.

## What's in the repo

- `packages/core`: the business logic. Nine modules (setup, inventory, sales, finance, activity, insights, assistant for the owner's to-dos, memory and documents, history, the searchable copy of the chat, and scheduler, where the scheduled tasks are kept). Each one that stores data has its own Postgres schema. Modules talk to each other through events that run inside the same transaction, so a sale and its income entry are saved together or not at all.
- `apps/agent`: the eve agent. Telegram channel, tools on top of core, the chat widgets, instructions, a memory slot backed by Postgres, and schedules for the morning briefing, the daily summary, reminders and the history cleanup. The instructions keep only what every message needs; procedures for less common tasks (reports, invoices, price changes, the owner's money, scheduled tasks…) are eve skills the model loads when a request needs them. Scheduled tasks use eve's dynamic schedules with a Postgres provider, so they run on any server, not only on Vercel.
- `apps/dashboard`: Next.js dashboard. Live updates come from Postgres `LISTEN/NOTIFY` over server-sent events.

The agent never writes code. When you ask for a new category, field, unit or payment method, it adds it as data through a tool, and asks you to confirm first. Tools for each module only show up once that module is turned on.

There are templates for a hardware store, a clothing store (with sizes and colors), business finances and personal finances.

## Running it locally

You need Node 26, pnpm 11, Docker and ffmpeg.

```bash
pnpm install
pnpm db:up          # Postgres on localhost:5433
pnpm db:migrate
cd apps/agent && cp .env.example .env    # add MODEL_API_KEY (or an Anthropic / AI Gateway key)
WORKFLOW_POSTGRES_URL=postgres://eveproy:eveproy@localhost:5433/workflow pnpm exec bootstrap
```

A real bot needs a public HTTPS webhook. To try it on your machine, use the Telegram simulator:

```bash
pnpm --filter @eveproy/agent sim    # http://localhost:3002
```

It starts the agent with your model key and opens a chat page where you can type, send photos, record voice notes and press the approval buttons.

Dashboard:

```bash
cd apps/dashboard && cp .env.example .env.local    # set DASHBOARD_PASSWORD
pnpm dev                                          # http://localhost:3001
```

For some data to look at, seed a demo store and point both at it:

```bash
cd apps/dashboard
SEED_DATABASE_URL=postgres://eveproy:eveproy@localhost:5433/eveproy_demo node scripts/seed-demo.ts --reset
DATABASE_URL=postgres://eveproy:eveproy@localhost:5433/eveproy_demo pnpm dev
SIM_DATABASE_URL=postgres://eveproy:eveproy@localhost:5433/eveproy_demo pnpm --filter @eveproy/agent sim
```

## Deploying

`docker-compose.yml` runs Postgres, the agent and the dashboard. I deploy it on Coolify as a Docker Compose resource: give the agent and the dashboard one domain each and fill in the variables from `.env.example`. On startup the agent runs the migrations, registers its Telegram webhook, sets the bot commands and points the Panel button at the dashboard.

Only `/eve/` on the agent needs to be public. Telegram calls are checked against the webhook secret, and people who are not in `ALLOWED_TELEGRAM_IDS` get a short notice and never reach the model.

## Models

Set `LLM_PROVIDER` to `meta` (default, `muse-ember-1.1`), `anthropic` or `gateway`. If that provider has no key, it uses one that does. With Anthropic the prompt cache lasts an hour (`PROMPT_CACHE_TTL=5m` for the default five minutes), and the date and time reach the model as a separate note so the system prompt never changes during the day. Voice notes are transcribed with Meta's `muse-voice-transcribe-1.0`, and the AI Gateway is the fallback.

## Tests

```bash
pnpm --filter @eveproy/core test          # business rules against Postgres
pnpm --filter @eveproy/agent test:e2e     # built agent + fake Telegram + scripted model
pnpm --filter @eveproy/agent test:live    # a full conversation with the real model
pnpm --filter @eveproy/agent eval         # eve evals with the real model on a demo database
```

The evals check that the agent picks the right tool and skill and that replies have the expected shape: reminders vs scheduled tasks, history lookups, the morning briefing, reports and price changes. They reset their own database (`eveproy_eval_demo`) and never send anything to Telegram.

## License

MIT
