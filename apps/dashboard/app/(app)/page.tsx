import { ArrowRight, Circle, Clock, PackageX, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import { ActivityFeed } from "@/components/activity-feed.tsx";
import { ExportButton } from "@/components/export-button.tsx";
import { FinanceChart, SalesTrend } from "@/components/charts.tsx";
import { SalesHeatmap } from "@/components/heatmap.tsx";
import { HourlyBars, TodayTotal } from "@/components/today-hero.tsx";
import { Card, Delta, Fact, Meter } from "@/components/ui.tsx";
import { loadOverview, type Overview } from "@/lib/data.ts";
import { change, longDay, money, percent, quantity, withUnit } from "@/lib/format.ts";
import { t, type Dict } from "@/lib/i18n.ts";

type Ready = Extract<Overview, { configured: true }>;

const SLOT_COLORS = ["bg-series-1", "bg-series-2", "bg-series-3", "bg-series-4", "bg-series-5"];

export default async function OverviewPage() {
  await connection();
  const data = await loadOverview();

  if (!data.configured) {
    const d = t(undefined);
    return (
      <div className="grid gap-3 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card>
          <div className="py-10 text-center">
            <h1 className="text-lg font-semibold">{d.waitingTitle}</h1>
            <p className="mx-auto mt-2 max-w-md text-[15px] text-ink-2">{d.waitingBody}</p>
          </div>
        </Card>
        <ActivityFeed initial={data.recent} locale="es" currency="USD" labels={{ title: d.activity, empty: d.activityEmpty, warning: d.lowStock }} />
      </div>
    );
  }

  const { business, finance, financeByDay } = data;
  const d = t(business.locale);
  const L = business.locale;
  const cur = business.currency;
  const hours = Array.from({ length: 24 }, (_, h) => d.hourReadout(h));

  return (
    <div className="grid gap-3 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-3 sm:space-y-6">
        <h1 className="sr-only">{d.title}</h1>

        {data.salesToday && data.hoursToday && data.hoursYesterday ? (
          <TodayCard data={data} d={d} hours={hours} />
        ) : null}

        <TasksCard agenda={data.agenda} d={d} locale={L} />

        {data.forecast ? <RestockCard items={data.forecast} d={d} locale={L} /> : null}

        {data.daily ? (
          <SalesTrend
            daily={data.daily}
            currency={cur}
            locale={L}
            labels={{
              title: d.trend,
              ranges: [7, 14, 30].map(d.lastDays),
              vsPrevious: [7, 14, 30].map(d.vsPrevious),
              average: d.average,
              total: d.total,
              count: d.count,
              day: d.day,
              showTable: d.showTable,
              noData: d.noData,
            }}
          />
        ) : null}

        <div className="grid gap-3 sm:gap-6 md:grid-cols-2">
          {data.topProducts ? <TopProducts items={data.topProducts} d={d} currency={cur} locale={L} /> : null}
          {data.paymentMix ? <PaymentMix items={data.paymentMix} d={d} currency={cur} locale={L} /> : null}
        </div>

        {data.heatmap ? (
          <Card title={d.heatmap} aside={d.last4Weeks}>
            <SalesHeatmap
              grid={data.heatmap}
              currency={cur}
              locale={L}
              labels={{ bestTime: d.bestTime, less: d.less, more: d.more, weekdays: d.weekdays, weekdaysShort: d.weekdaysShort, hours }}
            />
          </Card>
        ) : null}

        {finance && financeByDay ? (
          <Card title={d.finance}>
            <div className="mb-5 grid grid-cols-3 gap-3">
              <Fact label={d.monthIncome} value={money(finance.income, cur, L)} />
              <Fact label={d.monthExpense} value={money(finance.expense, cur, L)} />
              <Fact label={d.monthBalance} value={money(finance.balance, cur, L)} tone={finance.balance < 0 ? "critical" : finance.balance > 0 ? "good" : undefined} />
            </div>
            {finance.ownerDraws > 0 ? (
              <p className="-mt-2 mb-5 text-[13px] text-ink-2">
                <span className="font-medium text-ink">{d.ownerDraws(money(finance.ownerDraws, cur, L))}</span> · {d.ownerDrawsNote}
              </p>
            ) : null}
            {finance.income > 0 || finance.expense > 0 ? (
              <FinanceChart data={financeByDay} currency={cur} locale={L} labels={{ income: d.income, expense: d.expense, day: d.day, showTable: d.showTable }} />
            ) : (
              <p className="py-6 text-center text-[15px] text-ink-2">{d.noData}</p>
            )}
            <div className="mt-4 flex justify-end">
              <ExportButton
                report="all"
                labels={{ download: d.excelDownload, toChat: d.excelToChat, sending: d.excelSending, sent: d.excelSent, failed: d.excelFailed }}
              />
            </div>
          </Card>
        ) : null}
      </div>

      <div className="min-w-0 lg:sticky lg:top-[88px] lg:h-[calc(100dvh-112px)]">
        <ActivityFeed initial={data.recent} locale={L} currency={cur} labels={{ title: d.activity, empty: d.activityEmpty, warning: d.lowStock }} />
      </div>
    </div>
  );
}

function TodayCard({ data, d, hours }: { data: Ready; d: Dict; hours: string[] }) {
  const { business, salesToday, profitToday, yesterdaySoFar } = data;
  const L = business.locale;
  const cur = business.currency;
  if (!salesToday || !data.hoursToday || !data.hoursYesterday) return null;
  return (
    <section aria-labelledby="today-title" className="min-w-0 rounded-[var(--radius-card)] border border-line bg-surface p-4 sm:p-6">
      <div className="grid gap-6 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] md:gap-10">
        <div className="flex min-w-0 flex-col">
          <h2 id="today-title" className="text-[13px] font-medium text-ink-2">
            {d.today} · <span className="first-letter:uppercase">{longDay(data.today, L)}</span>
          </h2>
          <div className="mt-2">
            <TodayTotal total={salesToday.total} currency={cur} locale={L} />
          </div>
          <div className="mt-2 min-h-5">
            {salesToday.count === 0 ? (
              <p className="text-[13px] text-ink-2">{d.noSalesYet}</p>
            ) : (
              <Delta ratio={change(salesToday.total, yesterdaySoFar)} locale={L} label={d.vsYesterday} />
            )}
          </div>
          <div className="mt-5 grid grid-cols-3 gap-3 border-t border-line pt-4 md:mt-auto">
            <Fact label={d.sales} value={String(salesToday.count)} />
            <Fact label={d.avgTicket} value={money(salesToday.averageTicket, cur, L)} />
            {profitToday !== null ? <Fact label={d.profit} value={money(profitToday, cur, L)} /> : null}
          </div>
        </div>
        <HourlyBars
          today={data.hoursToday}
          yesterday={data.hoursYesterday}
          hour={data.hour}
          currency={cur}
          locale={L}
          labels={{ today: d.today, yesterday: d.yesterday, byHour: d.byHour, hours }}
        />
      </div>
    </section>
  );
}

/** Pendientes del negocio para hoy (los atrasados primero). Los personales del dueño no se muestran aquí. */
function TasksCard({ agenda, d, locale }: { agenda: Ready["agenda"]; d: Dict; locale: string }) {
  const items = [...agenda.overdue, ...agenda.today];
  return (
    <Card
      title={d.tasks}
      aside={items.length > 0 ? <span className="tabular rounded-full bg-wash px-2 py-0.5 text-[13px] font-medium text-ink">{items.length}</span> : null}
    >
      {items.length === 0 ? (
        <p className="text-[15px] text-ink-2">{d.tasksNone}</p>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {items.slice(0, 8).map((task) => (
            <li key={task.number} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
              {task.overdue ? (
                <TriangleAlert aria-hidden className="mt-1 size-4 shrink-0 text-warning" />
              ) : (
                <Circle aria-hidden className="mt-1 size-4 shrink-0 text-ink-2" />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-base">{task.text}</p>
                {task.overdue && task.dueOn ? <p className="mt-0.5 text-[13px] text-warning-text">{d.tasksOverdue(longDay(task.dueOn, locale))}</p> : null}
              </div>
              {task.dueTime ? (
                <span className="tabular inline-flex shrink-0 items-center gap-1 text-[13px] text-ink-2">
                  <Clock aria-hidden className="size-3.5" />
                  {task.dueTime}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-[13px] text-ink-2">
        {agenda.undated.length > 0 ? `${d.tasksUndated(agenda.undated.length)} · ` : ""}
        {d.tasksHint}
      </p>
    </Card>
  );
}

function RestockCard({ items, d, locale }: { items: NonNullable<Ready["forecast"]>; d: Dict; locale: string }) {
  const shown = items.slice(0, 5);
  return (
    <Card
      title={d.restock}
      aside={
        items.length > 0 ? (
          <span className="tabular rounded-full bg-wash px-2 py-0.5 text-[13px] font-medium text-ink">{items.length}</span>
        ) : null
      }
    >
      {shown.length === 0 ? (
        <p className="text-[15px] text-ink-2">{d.restockNone}</p>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {shown.map((item) => {
            const out = item.stock <= 0;
            const urgent = out || item.belowMin || (item.daysLeft !== null && item.daysLeft <= 2);
            const level = item.minStock && item.minStock > 0 ? item.stock / (item.minStock * 2) : item.daysLeft !== null ? item.daysLeft / 14 : 0;
            const Icon = out ? PackageX : TriangleAlert;
            return (
              <li key={item.variantId} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-start gap-3">
                  <Icon aria-hidden className={`mt-0.5 size-4 shrink-0 ${urgent ? "text-critical" : "text-warning"}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="truncate text-base font-medium">{item.name}</p>
                      <p className="tabular shrink-0 text-[13px] text-ink-2">
                        {out ? d.outOfStock : d.left(withUnit(item.stock, item.unit, locale), item.stock)}
                      </p>
                    </div>
                    <p className={`mt-0.5 text-[13px] ${urgent ? "text-critical-text" : "text-warning-text"}`}>
                      {item.daysLeft !== null ? d.runsOut(item.daysLeft) : item.minStock !== null ? d.belowMin(quantity(item.minStock, locale)) : ""}
                      {item.daysLeft !== null && item.belowMin && item.minStock !== null ? <span className="text-ink-2"> · {d.belowMin(quantity(item.minStock, locale))}</span> : null}
                    </p>
                    <div className="mt-2">
                      <Meter value={level} tone={urgent ? "critical" : "warning"} />
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {items.length > 0 ? (
        <Link
          href="/inventory?low=1"
          className="press mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line px-4 text-[13px] font-medium hover:border-line-strong"
        >
          {d.restockAll}
          <ArrowRight aria-hidden className="size-4" />
        </Link>
      ) : null}
    </Card>
  );
}

function TopProducts({ items, d, currency, locale }: { items: NonNullable<Ready["topProducts"]>; d: Dict; currency: string; locale: string }) {
  const max = Math.max(1, ...items.map((p) => p.total));
  return (
    <Card title={d.topProducts} aside={d.thisMonth}>
      {items.length === 0 ? (
        <p className="text-[15px] text-ink-2">{d.noData}</p>
      ) : (
        <ol className="space-y-3.5">
          {items.map((p, i) => (
            <li key={p.productId}>
              <div className="flex items-baseline gap-3">
                <span className="tabular w-4 shrink-0 text-[13px] text-ink-2">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{p.productName}</span>
                <span className="tabular shrink-0 text-[15px]">{money(p.total, currency, locale)}</span>
              </div>
              <div className="mt-1.5 flex items-center gap-3 pl-7">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-wash">
                  <div className="hbar h-full rounded-full bg-series-1" style={{ width: `${Math.max((p.total / max) * 100, 3)}%` }} />
                </div>
                <span className="tabular w-14 shrink-0 text-right text-[13px] text-ink-2">{d.units(quantity(p.quantity, locale))}</span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function PaymentMix({ items, d, currency, locale }: { items: NonNullable<Ready["paymentMix"]>; d: Dict; currency: string; locale: string }) {
  const total = items.reduce((a, p) => a + p.total, 0);
  // Más de cinco medios: el resto se junta en uno ("Otros" lleva el último color).
  const shown = items.slice(0, 5);
  return (
    <Card title={d.payments} aside={d.thisMonth}>
      {total <= 0 ? (
        <p className="text-[15px] text-ink-2">{d.noData}</p>
      ) : (
        <>
          <div className="flex h-3 gap-[2px] overflow-hidden rounded-full" role="img" aria-label={shown.map((p) => `${p.method ?? d.unspecified} ${percent(p.total / total, locale)}`).join(", ")}>
            {shown.map((p) => (
              <div key={p.method ?? "none"} className={`hbar h-full ${p.method ? SLOT_COLORS[Math.min(p.slot, 4)] : "bg-ink-2"}`} style={{ width: `${(p.total / total) * 100}%` }} />
            ))}
          </div>
          <ul className="mt-4 space-y-2.5">
            {shown.map((p) => (
              <li key={p.method ?? "none"} className="flex items-center gap-3 text-[15px]">
                <span aria-hidden className={`size-2.5 shrink-0 rounded-[3px] ${p.method ? SLOT_COLORS[Math.min(p.slot, 4)] : "bg-ink-2"}`} />
                <span className="min-w-0 flex-1 truncate">{p.method ?? d.unspecified}</span>
                <span className="tabular text-[13px] text-ink-2">{percent(p.total / total, locale)}</span>
                <span className="tabular w-28 shrink-0 text-right">{money(p.total, currency, locale)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
