import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { Card } from "@/components/ui.tsx";
import { loadInventory } from "@/lib/data.ts";
import { money, quantity } from "@/lib/format.ts";
import { t } from "@/lib/i18n.ts";

type SearchParams = Promise<{ category?: string; low?: string }>;

/**
 * Las columnas salen de la configuración: los campos de producto que tenga el negocio
 * (los de la plantilla y los que el agente agregó después) aparecen aquí sin tocar código.
 */
export default async function InventoryPage({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const data = await loadInventory();
  if (!data) redirect("/");
  const { category, low } = await searchParams;
  const { business, categories, productFields, products } = data;
  const d = t(business.locale);
  const L = business.locale;
  const cur = business.currency;
  const onlyLow = low === "1";

  const visible = products.filter((p) => (!category || p.category.id === category) && (!onlyLow || p.variants.some((v) => v.isLow)));
  const filterHref = (next: { category?: string | null; low?: boolean }) => {
    const params = new URLSearchParams();
    const c = next.category === undefined ? category : next.category;
    const l = next.low === undefined ? onlyLow : next.low;
    if (c) params.set("category", c);
    if (l) params.set("low", "1");
    const q = params.toString();
    return q ? `/inventory?${q}` : "/inventory";
  };
  const chip = (active: boolean) => `shrink-0 rounded-full border px-3 py-1.5 text-xs sm:py-1 ${active ? "border-transparent bg-ink text-surface" : "border-line text-ink-2 hover:text-ink"}`;
  const single = (label: string) => label === "Única" || label === "Default";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-lg font-semibold">{d.inventory}</h1>
        {/* En el teléfono las categorías van en su propia fila deslizable en vez de ocupar media pantalla. */}
        <div className="order-last -mx-4 flex w-[calc(100%+2rem)] gap-2 overflow-x-auto px-4 pb-1 sm:contents">
          <Link href={filterHref({ category: null })} className={chip(!category)}>
            {d.allCategories}
          </Link>
          {categories.map((c) => (
            <Link key={c.id} href={filterHref({ category: c.id })} className={chip(category === c.id)}>
              {c.name}
            </Link>
          ))}
        </div>
        <Link href={filterHref({ low: !onlyLow })} className={`${chip(onlyLow)} ml-auto inline-flex items-center gap-1`}>
          <TriangleAlert aria-hidden className="size-3.5" />
          {d.onlyLow}
        </Link>
      </div>

      <Card className="overflow-x-auto p-0">
        {visible.length === 0 ? (
          <p className="p-6 text-sm text-ink-2">{d.noProducts}</p>
        ) : (
          <table className="w-full text-left text-sm sm:min-w-[720px]">
            <thead className="border-b border-line text-xs text-ink-2">
              <tr>
                <th className="sticky left-0 z-[1] bg-surface px-2 py-2 font-normal sm:static sm:min-w-48 sm:px-4">{d.product}</th>
                <th className="hidden px-2 py-2 sm:px-4 font-normal sm:table-cell">{d.category}</th>
                {productFields.map((f) => (
                  <th key={f.id} className="hidden px-2 py-2 sm:px-4 font-normal sm:table-cell">
                    {f.label}
                  </th>
                ))}
                <th className="px-2 py-2 sm:px-4 font-normal">{d.variant}</th>
                <th className="px-2 py-2 sm:px-4 text-right font-normal">{d.stock}</th>
                <th className="hidden px-2 py-2 sm:px-4 text-right font-normal sm:table-cell">{d.min}</th>
                <th className="px-2 py-2 sm:px-4 text-right font-normal">{d.price}</th>
                <th className="hidden px-2 py-2 sm:px-4 text-right font-normal sm:table-cell">{d.cost}</th>
              </tr>
            </thead>
            <tbody className="tabular">
              {visible.flatMap((p) =>
                p.variants.map((v, i) => (
                  <tr key={v.id} className={`${i === 0 ? "border-t border-line" : ""} hover:bg-wash`}>
                    {i === 0 ? (
                      <>
                        <td rowSpan={p.variants.length} className="sticky left-0 z-[1] bg-surface px-2 py-2 sm:px-4 align-top font-medium sm:static sm:bg-transparent">
                          {p.name}
                          <span className="block text-xs font-normal text-ink-2">{p.unit}</span>
                        </td>
                        <td rowSpan={p.variants.length} className="hidden px-2 py-2 sm:px-4 align-top text-ink-2 sm:table-cell">
                          {p.category.name}
                        </td>
                        {productFields.map((f) => (
                          <td key={f.id} rowSpan={p.variants.length} className="hidden px-2 py-2 sm:px-4 align-top sm:table-cell">
                            {formatAttribute(p.attributes[f.key], L)}
                          </td>
                        ))}
                      </>
                    ) : null}
                    <td className="px-2 py-2 sm:px-4">{single(v.label) ? <span className="text-ink-2">—</span> : v.label}</td>
                    <td className="px-2 py-2 sm:px-4 text-right">
                      <span className="inline-flex items-center justify-end gap-1.5">
                        {v.isLow ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-wash px-2 py-0.5 text-xs text-ink">
                            <TriangleAlert aria-label={d.low} className="size-3 text-warning" />
                            <span className="hidden sm:inline">{d.low}</span>
                          </span>
                        ) : null}
                        {quantity(v.stock, L)}
                      </span>
                    </td>
                    <td className="hidden px-2 py-2 sm:px-4 text-right text-ink-2 sm:table-cell">{quantity(v.minStock, L)}</td>
                    <td className="px-2 py-2 sm:px-4 text-right">{v.price == null ? "—" : money(v.price, cur, L)}</td>
                    <td className="hidden px-2 py-2 sm:px-4 text-right text-ink-2 sm:table-cell">{v.cost == null ? "—" : money(v.cost, cur, L)}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function formatAttribute(value: unknown, locale: string): string {
  if (value === undefined || value === null || value === "") return "—";
  if (typeof value === "boolean") return value ? (locale === "es" ? "Sí" : "Yes") : "No";
  return String(value);
}
