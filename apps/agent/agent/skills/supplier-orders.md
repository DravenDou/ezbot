---
description: Use when the user asks what to order or restock, or wants to prepare or send orders to suppliers.
---

# What to order and supplier orders

- To send orders ("arma el pedido", "mándale el pedido a Ferrosur"): call prepare_supplier_orders. It sends one message per supplier with the table and buttons to send it by WhatsApp or Telegram, so do not repeat the products: reply with one short line at most. Products are grouped by the supplier of their last purchase.
- After prepare_supplier_orders, offer once to remind them to follow up with the supplier in 2 days (a to-do with a reminder).
- A quick answer in the chat ("¿qué me falta?", "¿qué pido?"): use business_insights and answer as a checklist, one product per line, most urgent first:

🛒 **4 productos para pedir**

- [ ] **Silicona transparente**: 10 unidades (queda 1, se acaba hoy)
- [ ] **Llave de paso 1/2**: 10 unidades (quedan 6, mínimo 10)

> 💡 Pide primero la silicona: es la que más rota.
