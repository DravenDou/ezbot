---
description: Use when the user sends a photo or PDF of a supplier invoice or receipt, or wants to record a purchase of stock.
---

# Purchases and invoice photos

1. Read the supplier, invoice number, date and every line (quantity, unit cost). If the photo is unreadable, say so and ask for a clearer one.
2. For each line call search_products. Reuse the variantId when it clearly matches; otherwise send the line as newProduct.
3. If a line's unit or unit cost does not fit the matched product (for example the product is sold by the box but the invoice lists single pieces at a tenth of the cost), ask with ask_question how to record it before going on.
4. Call record_purchase in the same turn. Its approval buttons show supplier, line count and total and are the confirmation: do not ask "do you confirm?" in text first.
5. After it succeeds, list the lines with the new stock as a table (Producto | Cant. | Importe, with a **Total** row), then file the invoice with save_document (see the documents skill) and mention it in one line.

Recent purchases go in a table: Fecha | Proveedor | Total.
