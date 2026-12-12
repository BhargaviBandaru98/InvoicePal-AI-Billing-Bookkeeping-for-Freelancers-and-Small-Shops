# GST invoice fields (FR-2.2)

The checklist the invoice template follows (D14), with where each field comes from. A chartered
accountant reviews this list, D7 and D13 before Phase 2 ends. Rows marked **CA** need their answer.

## Tax invoice (regular GST business) — Rule 46 of the CGST Rules

| Rule 46 | Field | On the bill from | Notes |
|---|---|---|---|
| (a) | Supplier name, address, GSTIN | Business, copied on Issue (`seller`) | |
| (b) | Consecutive serial number, at most 16 characters, unique per financial year | Counter per business and year (D13), e.g. `INV/2026-27/0001` | Letters, digits, `/` and `-` only |
| (c) | Date of issue | `invoiceDate`, India time | DD-MM-YYYY |
| (d) | Recipient name, address and GSTIN if registered | Customer, copied on Issue | |
| (e) | Unregistered recipient, taxable value ₹50,000 or more: name, address, delivery address, state name and code | Customer name, address and state | Issue is refused for a walk-in sale or a customer without an address at ₹50,000 or more. **CA**: confirm we may treat the billing address as the delivery address |
| (f) | Same details below ₹50,000 when the recipient asks | Choose the customer instead of walk-in | |
| (g) | HSN or SAC | Item master, copied on the line | Optional in the master. **CA**: 4 digits needed on B2B bills up to ₹5 crore turnover, 6 above; should Issue refuse B2B lines without it? |
| (h) | Description | Line name | |
| (i) | Quantity and unit (UQC) | Line quantity and unit | Unit printed in the bill's language with the UQC code |
| (j) | Total value | Line gross and invoice total | |
| (k) | Taxable value after discount | Line taxable value | Discount shown per line |
| (l) | Rate of tax (CGST, SGST or IGST) | Line GST rate, split in half for CGST and SGST | |
| (m) | Amount of tax (CGST, SGST or IGST) | Line and invoice tax amounts | |
| (n) | Place of supply with the state name, for inter-state supply | `placeOfSupply` | Printed on every bill, with the state code |
| (o) | Delivery address if different from place of supply | Not captured | **CA**: acceptable for shops that hand goods over the counter? |
| (p) | Whether tax is payable on reverse charge | Fixed text "Reverse charge: No" | InvoicePal does not handle reverse charge |
| (q) | Signature or digital signature of the supplier | "For {shop}, authorised signatory" and "computer-generated invoice" | **CA**: is this enough for a bill shared as a link and PDF, or is a digital signature needed? |
| — | Title "Tax Invoice" | `docType` | |
| — | Round-off line | Invoice totals (FR-2.6) | |
| — | Phone number, and one line such as an FSSAI or drug licence number | Business (`billPhone`, `billLine`), copied on Issue | Optional (D28). FSSAI requires its number on a food business's bills. **CA**: is a drug licence number required on a pharmacy's? |

## Bill of supply (composition dealer) — Rule 49

A shop with no GST number gets the same bill without the GSTIN and the composition line, titled "Bill" (D28).

| Rule 49 | Field | On the bill from | Notes |
|---|---|---|---|
| (a) | Supplier name, address, GSTIN | Business | Phone and licence line as above |
| (b) | Consecutive serial number, at most 16 characters | Same counter as above | |
| (c) | Date of issue | `invoiceDate` | |
| (d) | Recipient name, address and GSTIN if registered | Customer, or "Walk-in customer" | |
| (e) | HSN or SAC | Item master | |
| (f) | Description | Line name | |
| (g) | Value after discount | Line taxable value | No tax columns |
| (h) | Signature or digital signature | As for the tax invoice | **CA** as above |
| — | Composition dealers: "composition taxable person, not eligible to collect tax on supplies" at the top | Printed when `seller.gstType` is composition | **CA**: confirm the wording |
| — | Title "Bill of Supply" | `docType`, and `seller.gstType` | "Bill" for a shop with no GST number. **CA**: confirm |

## Not on v1 bills

- E-invoice IRN and QR code: needed only above ₹5 crore turnover; outside the target users.
- B2C dynamic QR code: needed only above ₹500 crore turnover.
- Cess, UT tax, reverse charge, export and SEZ supplies.
