import { TriangleAlert } from "lucide-react";
import { connection } from "next/server";
import { ActivityFeed } from "@/components/activity-feed.tsx";
import { FinanceChart, SalesChart } from "@/components/charts.tsx";
import { Card, StatTile } from "@/components/ui.tsx";
import { loadOverview } from "@/lib/data.ts";
import { currencySymbol, money, quantity } from "@/lib/format.ts";
import { t } from "@/lib/i18n.ts";

export default async function OverviewPage() {
  await connection();
  const data = await loadOverview();

  if (!data.configured) {
    const d = t(undefined);
    return (
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <Card>
          <div className="py-10 text-center">
            <h1 className="text-lg font-semibold">{d.waitingTitle}</h1>
            <p className="mx-auto mt-2 max-w-md text-sm text-ink-2">{d.waitingBody}</p>
          </div>
        </Card>
        <ActivityFeed initial={data.recent} locale="es" currency="USD" labels={{ title: d.activity, empty: d.activityEmpty, warning: d.lowStock }} />
      </div>
    );
  }

  const { business, salesToday, salesByDay, finance, financeByDay, inventory, lowStock, topProducts } = data;
  const d = t(business.locale);
  const L = business.locale;
  const cur = business.currency;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <div className="min-w-0 space-y-6">
        <h1 className="sr-only">{d.title}</h1>

        <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
          {salesToday ? (
            <StatTile
              label={d.salesToday}
              value={money(salesToday.total, cur, L)}
              hint={`${d.salesCount(salesToday.count)}${salesToday.count > 0 ? ` · ${d.avgTicket} ${money(salesToday.averageTicket, cur, L)}` : ""}`}
            />
          ) : null}
          {finance ? (
            <>
              <StatTile label={d.monthIncome} value={money(finance.income, cur, L)} />
              <StatTile label={d.monthExpense} value={money(finance.expense, cur, L)} />
              <StatTile label={d.monthBalance} value={money(finance.balance, cur, L)} tone={finance.balance < 0 ? "critical" : finance.balance > 0 ? "good" : undefined} />
            </>
          ) : null}
          {inventory ? (
            <>
              <StatTile label={d.inventoryValue} value={money(inventory.valueAtPrice, cur, L)} hint={`${money(inventory.valueAtCost, cur, L)} ${d.atCost}`} />
              <StatTile
                label={d.lowStock}
                value={String(inventory.lowStockCount)}
                hint={
                  inventory.lowStockCount > 0 ? (
                    <span className="inline-flex items-center gap-1">
                      <TriangleAlert aria-hidden className="size-3.5 text-warning" />
                      {d.lowStockSome(inventory.lowStockCount)}
                    </span>
                  ) : (
                    d.lowStockNone
                  )
                }
              />
            </>
          ) : null}
        </div>

        {salesByDay ? (
          <Card title={`${d.sales14} (${currencySymbol(cur, L)})`}>
            {salesByDay.some((p) => p.count > 0) ? (
              <SalesChart data={salesByDay} currency={cur} locale={L} labels={{ total: d.total, count: d.count, day: d.day, showTable: d.showTable }} />
            ) : (
              <p className="py-8 text-center text-sm text-ink-2">{d.noData}</p>
            )}
          </Card>
        ) : null}

        {financeByDay && finance ? (
          <Card title={`${d.incomeVsExpense} (${currencySymbol(cur, L)})`}>
            {finance.income > 0 || finance.expense > 0 ? (
              <FinanceChart
                data={financeByDay}
                currency={cur}
                locale={L}
                totals={{ income: finance.income, expense: finance.expense }}
                labels={{ income: d.income, expense: d.expense, day: d.day, showTable: d.showTable }}
              />
            ) : (
              <p className="py-8 text-center text-sm text-ink-2">{d.noData}</p>
            )}
          </Card>
        ) : null}

        <div className="grid gap-6 md:grid-cols-2">
          {lowStock ? (
            <Card title={d.restock}>
              {lowStock.length === 0 ? (
                <p className="text-sm text-ink-2">{d.lowStockNone}</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {lowStock.slice(0, 8).map((item) => (
                    <li key={item.variantId} className="flex items-center gap-2">
                      <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-warning" />
                      <span className="min-w-0 flex-1 truncate">
                        {item.productName}
                        {item.variantLabel && item.variantLabel !== "Única" && item.variantLabel !== "Default" ? <span className="text-ink-2"> · {item.variantLabel}</span> : null}
                      </span>
                      <span className="tabular text-ink-2">
                        {quantity(item.stock, L)} / {quantity(item.minStock, L)} {item.unit}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ) : null}
          {topProducts && topProducts.length > 0 ? (
            <Card title={d.topProducts}>
              <ol className="space-y-2 text-sm">
                {topProducts.map((p, i) => (
                  <li key={p.productId} className="flex items-center gap-2">
                    <span className="tabular w-4 text-ink-2">{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate">{p.productName}</span>
                    <span className="tabular text-ink-2">{quantity(p.quantity, L)}</span>
                    <span className="tabular w-24 text-right">{money(p.total, cur, L)}</span>
                  </li>
                ))}
              </ol>
            </Card>
          ) : null}
        </div>
      </div>

      <div className="lg:sticky lg:top-6 lg:h-[calc(100dvh-7rem)]">
        <ActivityFeed initial={data.recent} locale={L} currency={cur} labels={{ title: d.activity, empty: d.activityEmpty, warning: d.lowStock }} />
      </div>
    </div>
  );
}
