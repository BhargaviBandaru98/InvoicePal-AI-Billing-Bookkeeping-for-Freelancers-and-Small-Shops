# D12 · Customer and item masters

**Decision (2026-12-11):**
- **Units:** a fixed list mapped to GST UQC codes: `PCS, KGS, GMS, QTL, LTR, MLT, MTR, BOX, PAC, DOZ,
  BAG, BTL, SET, PRS, OTH`. The app shows local names (kg, किलो, కిలో); the code is what GSTR-1 needs.
  `OTH` covers services until the CA confirms what services should carry.
- **Numbers are whole numbers:** money in paise (max 1,000,000,000), quantities in thousandths of a
  unit (2.5 kg = 2500, max 10^12), GST rate in hundredths of a percent (18% = 1800, 0 to 10000).
  HSN/SAC is 4, 6 or 8 digits.
- **GST rate per item:** the owner picks it. The app suggests 0, 5, 18 and 40% (slabs since
  22 Sep 2025) and accepts any other rate (for example 0.25% or 3%), because rates are data (FR-2.5).
- **Price includes GST:** each item has `rateIncludesTax`, on by default (shop prices are usually MRP
  style). The manual invoice (Phase 2, D13) works the tax out of the price when it is on.
- **Stock:** an item can track stock. Stock is set once, as opening stock, when the item is created.
  Saving an item never changes stock; later changes go through stock adjustments in Phase 5 (D6).
- **Customer:** name and state are required. State defaults to the shop's state and language to the
  shop's bill language. WhatsApp number, GSTIN and address are optional; an address is all or nothing
  (line 1, city, PIN code). A GSTIN must match the chosen state.
- **Archive, not delete:** customers and items are archived. Archived records leave lists and search but
  stay readable, so old invoices keep their details.
- **Edits use `PUT` with the whole record**, not `PATCH`. The generated Dart client leaves out optional
  fields that are null, so a `PATCH` could never clear a field (for example remove a WhatsApp number).
  In a `PUT` every field is required and nullable where optional, so a cleared field is sent as `null`.
- **Search:** customers by name, or by WhatsApp number when the text is all digits; items by name and
  other names (aliases, up to 10, in any script). Case does not matter; the text is matched literally.

**Why:** the requirements list the master fields but not units, number formats, how a field is cleared,
or whether a price includes GST.

**Open:** the CA confirms the UQC for services and the 0.25% and 3% special rates.
**Known gap:** `PATCH /business` has the same null problem; it is not used by the app yet and moves to
`PUT` when business settings are built.
