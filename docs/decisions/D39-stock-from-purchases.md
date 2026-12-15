# D39 · Stock from a purchase

**Decision (2026-12-15), asked for by the owner; changes D6:**
- An expense of category **Stock purchase** can list the items it brought in: an item of the shop and a quantity in the
  item's own unit. Optional: a purchase without lines changes no stock, as before.
- **Saving raises stock** by each line, for items that keep stock (as a bill lowers only those). Changing the lines
  changes stock by the difference; deleting the expense takes it out again; another category drops the lines.
- **Each change is a stock movement** (`reason: purchase`, `refId` the expense), written in one transaction with the
  expense. Movements are only added, so the history stays.
- The line keeps the item's name and unit as they were when saved.
- **API:** `stockLines` on `ExpenseFields` and `Expense`. Left out of a change, the saved lines stay, so the APK built
  before this changes no stock.

**Why:** buying 50 kg of rice and also tapping "Came in" is double work; shops forgot the second step and their low-stock
alerts went wrong.

**Not built:** reading the lines from the photo of a purchase bill (D30 reads only the total), and a purchase price per
item.
