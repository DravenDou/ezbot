import assert from "node:assert/strict";
import { test } from "node:test";
import { plainText, richMarkdown } from "../agent/lib/markdown.ts";

test("each line of the model stays on its own line and bullets become a list", () => {
  assert.equal(richMarkdown("✅ Venta registrada\n💵 Efectivo\n• Cemento\n• Martillo"), "✅ Venta registrada\n\n💵 Efectivo\n\n- Cemento\n- Martillo");
});

test("number columns of a table are right-aligned and the table is kept apart from the text", () => {
  const input = ["Listo:", "| Producto | Cant. | Importe |", "|---|---|---|", "| Cemento 50 kg | 2 bolsas | Bs 116,00 |", "| **Total** | | **Bs 181,00** |", "💵 Efectivo"].join("\n");
  assert.equal(
    richMarkdown(input),
    ["Listo:", "", "| Producto | Cant. | Importe |", "|:--|--:|--:|", "| Cemento 50 kg | 2 bolsas | Bs 116,00 |", "| **Total** | | **Bs 181,00** |", "", "💵 Efectivo"].join("\n"),
  );
});

test("a centered column is kept; the rest follow their content even if the model aligned them", () => {
  assert.equal(richMarkdown("| A | B |\n|:-:|---|\n| 1 | x |"), "| A | B |\n|:-:|:--|\n| 1 | x |");
  const sales = richMarkdown("| # | Productos | Total |\n|:--|--:|--:|\n| 53 | Cemento 50 kg | Bs 174,00 |\n| 54 | Martillo | Bs 65,00 |");
  assert.match(sales, /\|--:\|:--\|--:\|/);
});

test("money in other currencies counts as a number", () => {
  const out = richMarkdown("| Item | Price |\n|---|---|\n| Hammer | $12.50 |\n| Saw | S/ 20 |\n| Glue | US$ 3 |");
  assert.match(out, /\|:--\|--:\|/);
  assert.match(out, /\\\$12\.50/);
});

test("a price column with a missing price stays right-aligned", () => {
  const out = richMarkdown("| Producto | Variante | Stock | Precio |\n|---|---|---|---|\n| Camisa | S blanco | 8 | Bs 150,00 |\n| Gorra | | 5 | Bs 20,00 |\n| Hoodie | | 7 | Bs 120,00 |\n| Pantalón | | 4 | sin precio |");
  assert.match(out, /\|:--\|:--\|--:\|--:\|/);
});

test("two tips in a quote stay on separate lines", () => {
  assert.equal(richMarkdown("> 💡 Pide cemento\n> 💡 Sube el precio"), "> 💡 Pide cemento\n>\n> 💡 Sube el precio");
});

test("the content of a collapsible block is its own block", () => {
  const input = "<details>\n<summary>Ver 3 más</summary>\n- a\n- b\n</details>";
  assert.equal(richMarkdown(input), "<details><summary>Ver 3 más</summary>\n\n- a\n- b\n\n</details>");
});

test("a quote after a list is its own block", () => {
  assert.equal(richMarkdown("### 🛒 Para pedir\n- [ ] **Silicona**: 10\n- [ ] Cemento: 20\n> 💡 Pide hoy"), "### 🛒 Para pedir\n\n- [ ] **Silicona**: 10\n- [ ] Cemento: 20\n\n> 💡 Pide hoy");
});

test("code blocks are left alone", () => {
  const input = "```\nlun ████ $10\nmar ██   $5\n```";
  assert.equal(richMarkdown(input), input);
});

test("plain text drops the markup", () => {
  const input = "### 📊 Ventas\n\n| Producto | Total |\n|:--|--:|\n| Cemento | **Bs 116,00** |\n\n- [ ] **Silicona**: 10\n- [x] Cemento\n\n> 💡 Pide ==hoy==\n\n<details>\n<summary>Ver más</summary>\n\n- a\n</details>";
  assert.equal(plainText(input), "📊 Ventas\n\nProducto · Total\nCemento · Bs 116,00\n\n☐ Silicona: 10\n☑ Cemento\n\n💡 Pide hoy\n\nVer más:\n\n- a");
});
