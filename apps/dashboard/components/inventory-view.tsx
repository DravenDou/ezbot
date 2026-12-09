"use client";

import { PackageX, Search, TriangleAlert, X } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { money, percent, quantity } from "@/lib/format.ts";
import { t } from "@/lib/i18n.ts";
import { Segmented } from "./segmented.tsx";
import { haptic } from "./telegram-shell.tsx";
import { Card, Fact, Meter } from "./ui.tsx";

export type InventoryVariant = {
  id: string;
  label: string | null;
  stock: number;
  minStock: number | null;
  price: number | null;
  cost: number | null;
  isLow: boolean;
  daysLeft: number | null;
};

export type InventoryProduct = {
  id: string;
  name: string;
  unit: string;
  categoryId: string;
  categoryName: string;
  attributes: Record<string, string>;
  variants: InventoryVariant[];
};

type Sort = "name" | "stock" | "value";

/** Sin tildes ni mayúsculas: "galon" encuentra "Galón". */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function status(v: InventoryVariant): "out" | "low" | "soon" | "ok" {
  if (v.stock <= 0) return "out";
  if (v.isLow) return "low";
  if (v.daysLeft !== null && v.daysLeft <= 7) return "soon";
  return "ok";
}

function needsRestock(p: InventoryProduct): boolean {
  return p.variants.some((v) => status(v) !== "ok");
}

/** Qué tan urgente es reponer un producto: su variante más urgente manda. */
function urgency(p: InventoryProduct): number {
  return Math.min(
    ...p.variants.map((v) => {
      const s = status(v);
      if (s === "out") return -1;
      if (s === "low") return v.minStock ? v.stock / v.minStock : 0;
      return 1 + (v.daysLeft ?? 999);
    }),
  );
}

export function InventoryView({
  products,
  categories,
  fields,
  summary,
  initialCategory,
  initialLow,
  currency,
  locale,
}: {
  products: InventoryProduct[];
  categories: { id: string; name: string }[];
  fields: { key: string; label: string }[];
  summary: { products: number; valueAtPrice: number; valueAtCost: number };
  initialCategory: string | null;
  initialLow: boolean;
  currency: string;
  locale: string;
}) {
  const d = t(locale);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(initialCategory);
  const [onlyLow, setOnlyLow] = useState(initialLow);
  const [sort, setSort] = useState<Sort>(initialLow ? "stock" : "name");
  const search = useDeferredValue(query);

  // Los filtros quedan en la URL: al recargar o volver, la vista sigue igual.
  const syncUrl = (next: { category: string | null; low: boolean }) => {
    const params = new URLSearchParams();
    if (next.category) params.set("category", next.category);
    if (next.low) params.set("low", "1");
    const q = params.toString();
    window.history.replaceState(null, "", q ? `/inventory?${q}` : "/inventory");
  };
  const pickCategory = (id: string | null) => {
    haptic();
    setCategory(id);
    syncUrl({ category: id, low: onlyLow });
  };
  const toggleLow = () => {
    haptic();
    setOnlyLow(!onlyLow);
    if (!onlyLow) setSort("stock");
    syncUrl({ category, low: !onlyLow });
  };

  // "Por reponer" = sin stock, bajo el mínimo o se acaba en una semana: lo mismo que cuenta el resumen.
  // Columnas de campos que ningún producto llenó: no ocupan espacio.
  const filled = useMemo(() => fields.filter((f) => products.some((p) => p.attributes[f.key] && p.attributes[f.key] !== "—")), [fields, products]);
  const lowCount = useMemo(() => products.filter(needsRestock).length, [products]);
  const visible = useMemo(() => {
    const q = fold(search.trim());
    const list = products.filter(
      (p) =>
        (!category || p.categoryId === category) &&
        (!onlyLow || needsRestock(p)) &&
        (!q || fold(`${p.name} ${p.categoryName} ${p.unit} ${p.variants.map((v) => v.label ?? "").join(" ")} ${Object.values(p.attributes).join(" ")}`).includes(q)),
    );
    const value = (p: InventoryProduct) => p.variants.reduce((a, v) => a + v.stock * (v.price ?? 0), 0);
    return list.sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name, locale) : sort === "value" ? value(b) - value(a) : urgency(a) - urgency(b)));
  }, [products, search, category, onlyLow, sort, locale]);

  const chip = (active: boolean) =>
    `press inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border px-4 text-[13px] font-medium ${
      active ? "border-transparent bg-ink text-surface" : "border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink"
    }`;

  return (
    <div className="space-y-3 sm:space-y-6">
      <Card>
        <div className="grid grid-cols-2 gap-x-3 gap-y-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] md:items-end">
          <div className="col-span-2 min-w-0 md:col-span-1">
            <p className="text-[13px] font-medium text-ink-2">{d.inventoryValue}</p>
            <p className="figure mt-1 text-[32px] leading-none">{money(summary.valueAtPrice, currency, locale)}</p>
            <p className="mt-2 text-[13px] text-ink-2">
              {money(summary.valueAtCost, currency, locale)} {d.atCost}
              {summary.valueAtPrice > 0 && summary.valueAtCost > 0 ? ` · ${d.margin} ${percent((summary.valueAtPrice - summary.valueAtCost) / summary.valueAtPrice, locale)}` : ""}
            </p>
          </div>
          <div className="border-t border-line pt-4 md:border-0 md:pt-0">
            <Fact label={d.products} value={String(summary.products)} />
          </div>
          <div className="border-t border-line pt-4 md:border-0 md:pt-0">
            <Fact label={d.lowStock} value={String(lowCount)} tone={lowCount > 0 ? "critical" : undefined} />
          </div>
        </div>
      </Card>

      <div className="space-y-3">
        <label className="relative block">
          <span className="sr-only">{d.search}</span>
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-4 size-[18px] -translate-y-1/2 text-ink-2" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={d.search}
            enterKeyHint="search"
            className="h-12 w-full rounded-full border border-line bg-surface pr-12 pl-11 text-base outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-ink-2 focus:border-accent focus:shadow-[0_0_0_3px_color-mix(in_oklab,var(--accent)_20%,transparent)] [&::-webkit-search-cancel-button]:hidden"
          />
          {query ? (
            <button
              type="button"
              aria-label={d.clearSearch}
              onClick={() => setQuery("")}
              className="press absolute top-1/2 right-1.5 grid size-9 -translate-y-1/2 place-items-center rounded-full text-ink-2 hover:bg-wash hover:text-ink"
            >
              <X aria-hidden className="size-4" />
            </button>
          ) : null}
        </label>

        <div className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3 sm:mx-0 sm:flex-wrap sm:px-0">
          <button type="button" aria-pressed={onlyLow} onClick={toggleLow} className={chip(onlyLow)}>
            <TriangleAlert aria-hidden className={`size-4 ${onlyLow ? "" : "text-warning"}`} />
            {d.onlyLow}
            <span className="tabular opacity-70">{lowCount}</span>
          </button>
          <span aria-hidden className="my-2 w-px shrink-0 bg-line" />
          <button type="button" aria-pressed={!category} onClick={() => pickCategory(null)} className={chip(!category)}>
            {d.allCategories}
          </button>
          {categories.map((c) => (
            <button key={c.id} type="button" aria-pressed={category === c.id} onClick={() => pickCategory(category === c.id ? null : c.id)} className={chip(category === c.id)}>
              {c.name}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-1 sm:px-0">
          <p className="text-[13px] text-ink-2" aria-live="polite">
            {d.shown(visible.length, products.length)}
          </p>
          <Segmented
            label={d.sortBy}
            value={sort}
            onChange={setSort}
            options={[
              { value: "name", label: d.sortName },
              { value: "stock", label: d.sortStock },
              { value: "value", label: d.sortValue },
            ]}
          />
        </div>
      </div>

      {products.length === 0 || visible.length === 0 ? (
        <Card>
          <p className="py-6 text-center text-[15px] text-ink-2">{products.length === 0 ? d.noProducts : d.noMatch}</p>
        </Card>
      ) : (
        <>
          {/* Teléfono: lista de tarjetas. */}
          <ul className="space-y-2 md:hidden">
            {visible.map((p) => (
              <li key={p.id} className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
                <ProductCard product={p} currency={currency} locale={locale} />
              </li>
            ))}
          </ul>
          {/* Escritorio: tabla. */}
          <div className="hidden overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface md:block">
            <table className="w-full text-left text-[15px]">
              <thead className="border-b border-line text-[13px] text-ink-2">
                <tr>
                  <th className="min-w-56 px-6 py-3 font-medium">{d.product}</th>
                  {filled.map((f) => (
                    <th key={f.key} className="hidden px-3 py-3 font-medium xl:table-cell">
                      {f.label}
                    </th>
                  ))}
                  <th className="px-3 py-3 font-medium">{d.variant}</th>
                  <th className="w-56 px-3 py-3 font-medium">{d.stock}</th>
                  <th className="px-3 py-3 text-right font-medium">{d.price}</th>
                  <th className="hidden px-3 py-3 text-right font-medium lg:table-cell">{d.cost}</th>
                  <th className="hidden px-6 py-3 text-right font-medium lg:table-cell">{d.margin}</th>
                </tr>
              </thead>
              <tbody className="tabular">
                {visible.flatMap((p) =>
                  p.variants.map((v, i) => (
                    <tr key={v.id} className={`${i === 0 ? "border-t border-line first:border-t-0" : ""} transition-colors duration-150 hover:bg-wash`}>
                      {i === 0 ? (
                        <>
                          <td rowSpan={p.variants.length} className="px-6 py-3 align-top">
                            <p className="font-medium">{p.name}</p>
                            <p className="mt-0.5 text-[13px] text-ink-2">
                              {p.categoryName} · {p.unit}
                            </p>
                          </td>
                          {filled.map((f) => (
                            <td key={f.key} rowSpan={p.variants.length} className="hidden px-3 py-3 align-top text-ink-2 xl:table-cell">
                              {p.attributes[f.key]}
                            </td>
                          ))}
                        </>
                      ) : null}
                      <td className="px-3 py-3 align-top text-ink-2">{v.label ?? "—"}</td>
                      <td className="px-3 py-3 align-top">
                        <StockCell variant={v} locale={locale} />
                      </td>
                      <td className="px-3 py-3 align-top text-right">{v.price == null ? "—" : money(v.price, currency, locale)}</td>
                      <td className="hidden px-3 py-3 align-top text-right text-ink-2 lg:table-cell">{v.cost == null ? "—" : money(v.cost, currency, locale)}</td>
                      <td className="hidden px-6 py-3 align-top text-right text-ink-2 lg:table-cell">
                        {v.price && v.cost != null && v.price > 0 ? percent((v.price - v.cost) / v.price, locale) : "—"}
                      </td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function StatusText({ variant, locale }: { variant: InventoryVariant; locale: string }) {
  const d = t(locale);
  const s = status(variant);
  if (s === "ok") return null;
  const Icon = s === "out" ? PackageX : TriangleAlert;
  const text = s === "out" ? d.outOfStock : s === "low" ? d.lowStock : d.runsOut(variant.daysLeft ?? 0);
  return (
    <span className={`inline-flex items-center gap-1 text-[13px] font-medium ${s === "soon" ? "text-warning-text" : "text-critical-text"}`}>
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {text}
    </span>
  );
}

function level(v: InventoryVariant): number {
  if (v.minStock && v.minStock > 0) return v.stock / (v.minStock * 3);
  if (v.daysLeft !== null) return v.daysLeft / 21;
  return v.stock > 0 ? 1 : 0;
}

function tone(v: InventoryVariant): "neutral" | "warning" | "critical" {
  const s = status(v);
  return s === "out" || s === "low" ? "critical" : s === "soon" ? "warning" : "neutral";
}

function StockCell({ variant, locale }: { variant: InventoryVariant; locale: string }) {
  const d = t(locale);
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium">{quantity(variant.stock, locale)}</span>
        {variant.minStock !== null ? <span className="text-[13px] text-ink-2">{d.belowMin(quantity(variant.minStock, locale))}</span> : null}
      </div>
      <Meter value={level(variant)} tone={tone(variant)} />
      <StatusText variant={variant} locale={locale} />
    </div>
  );
}

function ProductCard({ product, currency, locale }: { product: InventoryProduct; currency: string; locale: string }) {
  const d = t(locale);
  const single = product.variants.length === 1 ? product.variants[0]! : null;
  return (
    <div>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-base leading-snug font-medium">{product.name}</p>
          <p className="mt-0.5 truncate text-[13px] text-ink-2">
            {product.categoryName} · {product.unit}
          </p>
        </div>
        {single?.price != null ? <p className="tabular shrink-0 text-base font-medium">{money(single.price, currency, locale)}</p> : null}
      </div>
      {single ? (
        <div className="mt-3 flex items-center gap-3">
          <span className="tabular w-12 shrink-0 text-[15px] font-semibold">{quantity(single.stock, locale)}</span>
          <div className="min-w-0 flex-1">
            <Meter value={level(single)} tone={tone(single)} label={`${d.stock} ${quantity(single.stock, locale)}`} />
          </div>
          <div className="shrink-0 whitespace-nowrap">
            <StatusText variant={single} locale={locale} />
          </div>
        </div>
      ) : (
        <ul className="mt-3 divide-y divide-[var(--border)] border-t border-line">
          {product.variants.map((v) => (
            <li key={v.id} className="flex items-center gap-3 py-2.5 last:pb-0">
              <span className="flex w-20 shrink-0 items-center gap-1 truncate text-[15px]">
                {tone(v) !== "neutral" ? (
                  <TriangleAlert aria-label={status(v) === "soon" ? d.runsOut(v.daysLeft ?? 0) : d.lowStock} className={`size-3.5 shrink-0 ${tone(v) === "critical" ? "text-critical" : "text-warning"}`} />
                ) : null}
                {v.label ?? "—"}
              </span>
              <span className="tabular w-10 shrink-0 text-right text-[15px] font-semibold">{quantity(v.stock, locale)}</span>
              <div className="min-w-0 flex-1">
                <Meter value={level(v)} tone={tone(v)} />
              </div>
              <span className="tabular shrink-0 text-[15px]">{v.price == null ? "—" : money(v.price, currency, locale)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
