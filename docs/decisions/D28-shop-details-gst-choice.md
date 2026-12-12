# D28 · Shop details on the bill, and whether the shop charges GST

**Decision (2026-12-12):**
- **One question decides it:** "Does your shop have a GST number?", with three answers: no; yes, and I charge GST; yes,
  composition scheme. Nothing is chosen beforehand, as the answer decides what every bill looks like. It is asked at
  setup and can be changed in Settings → Shop details. Bills already issued keep what they were issued with (D13).
- **A shop that does not charge GST never sees it:** no GST rate, "price includes GST" or place of supply on items and
  bills, and no tax rows in the totals. A new item is saved with rate 0; an item that already has a rate or an HSN code
  keeps it, for the day the shop starts charging. A shop with no GST number is not asked for HSN codes either.
- **A shop that starts charging GST** is told to set the rate on its items; they are not changed for it.
- **No switch on a single bill to leave GST out.** A registered shop on the normal scheme must charge it, and a shop
  without a GST number may not collect it (CGST Act, section 32). An item that is exempt has rate 0.
- **GST depends on the item, never on the bill's total.** The app has no rule at ₹5,000 or ₹10,000 because there is
  none. Amounts that do matter: the buyer's name and address from ₹50,000 (Rule 46(e), already checked on Issue), and the
  price of a single piece of clothing or pair of footwear (up to ₹2,500: 5%, above: 18%). The second is left to the
  owner, who gives the item its rate.
- **Titles:** "Tax Invoice" when GST is charged, "Bill of Supply" for a composition dealer, and plain "Bill" for a shop
  with no GST number, as Rule 49 is about registered persons. The stored `docType` stays `bill_of_supply` for both.
- **What is printed at the top:** name, address, state and GSTIN as before, plus a phone number (`billPhone`) and one
  free line (`billLine`, up to 100 letters), both optional. The line is for what some trades must or usually do print: a
  food shop's FSSAI licence, a pharmacy's drug licence. Setup offers to print the owner's own number. The HSN, discount
  and tax columns are printed only when the bill has something in them.
- **The GSTIN is checked, not proved:** its 15-character form, its check digit and that its state is the shop's. No
  certificate is uploaded and nothing is looked up, as that needs a paid GST service.
- **API:** `PUT /business` with the whole record replaces `PATCH /business`, so a field can be cleared (D12's known gap).

**Why:** the shops this is for are mostly kirana stores, freelancers and home businesses with no GST number; GST words on
every form are in their way. A larger shop gets the full GST bill from the same question. Every pharmacy bill among the
owner's 45 sample bills prints a phone number and a drug licence number, which our bill had no place for.

**Other taxes are not handled:** petrol and diesel are outside GST (state VAT and central excise), and so is liquor for
drinking. Cess is not on v1 bills (`docs/gst-invoice-fields.md`).

**For the chartered accountant:** the title "Bill" for a shop with no GST number, and the registration limits named to
owners (generally ₹40 lakh a year for goods and ₹20 lakh for services; ₹20 lakh for goods in Telangana). The app does not
show or check these limits.

**Not decided here:** a logo on the bill.
