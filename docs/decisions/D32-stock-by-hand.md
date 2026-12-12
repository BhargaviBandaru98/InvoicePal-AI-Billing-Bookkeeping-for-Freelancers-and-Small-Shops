# D32 · Stock by hand and the low-stock alert

**Decision (2026-12-12), for FR-9.1 and FR-9.2:**
- **Change stock**, in an item's form, has three choices: *Came in* adds, *Went out* takes away (damaged, returned or used
  in the shop; bills lower stock on their own), *I counted* sets what is on the shelf. Purchases still do not raise
  stock by themselves (D6).
- **Saved at once**, apart from the rest of the form, and only for an item that already tracks stock.
- **Every change is a stock movement** (`reason: manual`, no bill), written in one transaction with the new stock. *I
  counted* keeps the difference, not the count. A key per change makes a retried request count once, also when two
  arrive at the same moment.
- **Stock may go below zero by hand**, as it may by a bill (D13): refusing would leave a wrong number in place.
- **Low stock is asked, not stored.** The dashboard counts items at or below their level when it is opened, and a card
  opens that list. The planned job `stock.check` is not needed: nothing could become out of date, and no Redis is used.
- **Not built:** a history page of movements. They are kept, so it can be added.

Contract: `POST /items/{id}/stock-adjust`, `lowStock` on `GET /items`, `lowStockCount` on `GET /dashboard`.
