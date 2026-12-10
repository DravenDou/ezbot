import { satisfies } from "eve/evals/expect";

/** Lo que nunca debe ver el dueño: JSON, ids internos o nombres de herramientas. */
export const noInternals = satisfies(
  (reply: unknown) => !/[{}]|variantId|"id"|[a-z]+_[a-z]+\(|search_products|record_sale|owner_money|schedule__/.test(String(reply ?? "")),
  "no JSON, ids or tool names",
);
