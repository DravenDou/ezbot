import type { Tx } from "./db.ts";

/**
 * Contratos de eventos entre módulos. Un módulo publica, otros reaccionan.
 * Los handlers corren de forma síncrona DENTRO de la misma transacción que el
 * publicador: si un handler falla, toda la operación se revierte. Así una venta
 * y su ingreso en finanzas se guardan juntos o no se guarda ninguno.
 */
export type DomainEvents = {
  "business.configured": {
    businessType: string;
    modules: string[];
    currency: string;
    timezone: string;
  };
  "business.settings_updated": { changes: Record<string, unknown> };
  "module.enabled": { module: string };
  "module.disabled": { module: string };
  "category.created": { categoryId: string; module: string; name: string };
  "category.updated": { categoryId: string; module: string; name: string; changes: Record<string, unknown> };
  "field.added": { fieldId: string; entity: string; key: string; label: string; type: string };
  "field.option_added": { fieldId: string; entity: string; key: string; option: string };
  "product.created": { productId: string; name: string; variantCount: number };
  "product.updated": { productId: string; name: string; changes: Record<string, unknown> };
  "prices.changed": {
    count: number;
    basis: "price" | "cost";
    percent: number | null;
    amount: number | null;
    roundTo: number | null;
    /** Categoría o texto que eligió los productos; null si fue todo el catálogo. */
    scope: string | null;
  };
  "stock.adjusted": {
    variantId: string;
    productName: string;
    variantLabel: string;
    delta: number;
    stockAfter: number;
    reason: string | null;
  };
  "stock.low": {
    variantId: string;
    productName: string;
    variantLabel: string;
    stock: number;
    minStock: number;
  };
  "purchase.recorded": {
    purchaseId: string;
    supplier: string | null;
    total: number;
    lineCount: number;
    occurredOn: string;
    paymentMethod: string | null;
  };
  "purchase.voided": { purchaseId: string; total: number; reason: string | null };
  "sale.created": {
    saleId: string;
    number: number;
    total: number;
    paymentMethod: string | null;
    lines: { variantId: string; productName: string; variantLabel: string; quantity: number; unitPrice: number }[];
  };
  "sale.voided": { saleId: string; number: number; total: number; reason: string | null };
  "transaction.recorded": {
    transactionId: string;
    kind: "income" | "expense";
    amount: number;
    categoryName: string;
    description: string | null;
    source: string;
  };
  "recurring.added": {
    recurringId: string;
    kind: "income" | "expense";
    amount: number;
    description: string;
    frequency: string;
    nextOn: string;
  };
  "recurring.cancelled": { recurringId: string; description: string; amount: number };
  "transaction.voided": { transactionId: string; kind: "income" | "expense"; amount: number; reason: string | null };
  "draw.recorded": { drawId: string; amount: number; description: string | null; goal: string | null };
  "draw.voided": { drawId: string; amount: number; reason: string | null };
};

export type DomainEventName = keyof DomainEvents;

export type EventEnvelope<N extends DomainEventName = DomainEventName> = {
  name: N;
  payload: DomainEvents[N];
  occurredAt: Date;
};

type Handler<N extends DomainEventName> = (tx: Tx, event: EventEnvelope<N>) => Promise<void>;
type AnyHandler = (tx: Tx, event: EventEnvelope) => Promise<void>;

export class EventBus {
  private readonly handlers = new Map<DomainEventName, Handler<DomainEventName>[]>();
  private readonly wildcard: AnyHandler[] = [];

  on<N extends DomainEventName>(name: N, handler: Handler<N>): void {
    const list = this.handlers.get(name) ?? [];
    list.push(handler as unknown as Handler<DomainEventName>);
    this.handlers.set(name, list);
  }

  /** Se suscribe a todos los eventos (lo usa el módulo de actividad). */
  onAny(handler: AnyHandler): void {
    this.wildcard.push(handler);
  }

  async publish<N extends DomainEventName>(tx: Tx, name: N, payload: DomainEvents[N]): Promise<void> {
    const event: EventEnvelope<N> = { name, payload, occurredAt: new Date() };
    for (const handler of this.handlers.get(name) ?? []) {
      await (handler as unknown as Handler<N>)(tx, event);
    }
    for (const handler of this.wildcard) {
      await handler(tx, event as unknown as EventEnvelope);
    }
  }
}
