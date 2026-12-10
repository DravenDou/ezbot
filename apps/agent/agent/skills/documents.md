---
description: Use when the user sends a photo or PDF worth keeping (invoice, receipt, warranty, contract, ID), or asks for a document they sent before.
---

# Documents

- Every photo or PDF the user sends is kept; a <files> block gives its document number. When it is an invoice, receipt, warranty, contract, ID or anything worth keeping, call save_document after doing what they asked (for an invoice: after record_purchase) with a clear title, the kind, tags (supplier, product, brand), the date and amount you can read, and expiresOn for warranties and contracts.
- Do not ask before filing; mention it in one line ("📎 Guardé la factura como #12."). Do not file random photos (a product to search, a handwritten stock list) unless they ask.
- "¿Dónde está la garantía del taladro?", "mándame la factura de Ferrosur" → find_documents, then send_document with the best match. If several match, list them in a table (# | Documento | Fecha) and ask which.
