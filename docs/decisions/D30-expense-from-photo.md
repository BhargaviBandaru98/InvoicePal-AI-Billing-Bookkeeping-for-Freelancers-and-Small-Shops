# D30 · An expense from the photo of a purchase bill

**Decision (2026-12-12), asked for by the owner:**
- **What photos are for.** Voice stays the main way to make a bill. A photo is for a bill that already exists on paper: a
  handwritten bill to turn into a sale (F1), and above all a bill the shop paid, to keep as an expense (F6).
- **Expenses → Snap a bill.** The capture screen (D22) with `intent` expense: uploading, reading, then the expense form
  (D27) opens on the same page, filled in. Nothing is saved until the owner checks it and presses Save. Voice and typed
  expenses are not built yet.
- **Only what an expense keeps is read:** who gave the bill, its date, its total, its CGST, SGST and IGST, and a category.
  An expense has no items (D27), so a bill of 24 rows needs no longer an answer than a petrol slip. Its own step
  (`readExpense`), schema and prompt (`expense-2`); photos of sales and typed notes are read as before.
- **Code checks, and never corrects.** Code adds up the GST: CGST and SGST, or else IGST, as a bill never has both
  (the cess of a real bill was read as IGST). Left empty for the owner: a total of nothing, a date that does not exist
  or is after today, CGST that is not the same as SGST, and GST that is more than 40/140 of the total, as 40% is the
  highest rate. If the amount, date or vendor is missing, or the model was not confident, the form says that the bill
  was hard to read.
- **The category:** the one last used for the vendor comes first; the AI's guess, one of the eight fixed ones, is for a
  vendor never paid before. The form says which it is, and the owner's own choice is never replaced (FR-6.3). A vendor
  written almost as the shop already has it (D17's sure match) gets the shop's spelling, so it is found again.
- **The photo is kept.** The expense holds its `captureId`; `GET /captures/{id}/photo` gives the photo to the signed-in
  business only, through the API and not by a link to storage. It is kept even when the AI is busy or could not read it.
- **Privacy** is as for other photos (D20): only a provider that does not use our data, and none of the shop's own names
  are sent along.

**Why:** FR-6.1 and FR-6.3. Nearly all the printed real bills the owner gave are purchases, and reading only the totals
asks less of the model than copying every row.

**Known limits:** deleting an expense leaves its photo in storage. How it was paid is not read; the form starts at Cash. A
wrong date that is possible looks right to code, so the owner must check it (seen on a real bill).

**Not decided here:** stock from a purchase bill (D6).
