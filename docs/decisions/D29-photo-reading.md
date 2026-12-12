# D29 · Reading the photo of a bill: the model copies, code adds up

**Decision (2026-12-12):**
- **Photos have their own instructions and reply schema** (`src/agents/extractor/photo.ts`, prompt `photo-1`). The model
  copies what is on the paper: each row's quantity, rate and amount, the GST added under the rows, the discount taken off
  the whole bill, and the final total. Notes keep their prompt (`extract-4`) and the eval's results unchanged.
- **Code does the sums** (`readingOfPhoto`). A row's price per unit is its amount divided by its quantity. GST added under
  the rows and a discount on the whole bill are spread over the rows in proportion, but only when that gives the bill's own
  total to the rupee. Otherwise the rows stay as read and the owner is told that the total differs, as before (D21).
- **A row whose quantity, rate and amount do not agree** gets a confidence under the highlight bar, so the owner checks it.
- **An old balance on a bill is not an item.** It goes to the notes; udhaar is kept in the ledger (D15).
- **The app shrinks a photo before sending it,** to at most 2,000 pixels a side at 85% JPEG quality, as the requirements
  asked: a made-up 8.6 MB photo became 1.0 MB.

**Why:** the first version was tried on 42 photos of real bills (2026-12-12). It mostly read the rows and the total, but
asked the model for a price per unit and had no place for a discount on the whole bill or GST added at the end. So only 15 of
41 drafts with a total added up to it.

**Real bills are private.** They hold names, phone numbers and health details, so neither the photos nor what was read from
them is in this repo; the figures are. They were sent only to Groq, which the product itself uses for photos (D20).

**Known limit:** for an item in the list whose price is set as "before GST", GST added under the rows is counted twice. The
total then differs and the owner is told. The shops this is for price with GST included.

**Cost:** one photo uses about 3,400 tokens. Groq's free plan gives this model 200,000 a day (its own error message,
2026-12-12), so about 58 photos a day for all shops together. Past that a capture waits, and the owner can enter the bill by
hand (D19, D20).
