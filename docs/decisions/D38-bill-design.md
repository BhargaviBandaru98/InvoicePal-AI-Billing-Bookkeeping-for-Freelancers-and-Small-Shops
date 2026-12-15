# D38 · Bill design: the shop's own look

**Decision (2026-12-15), asked for by the owner:**
- **Settings → Bill design** sets how new bills look (`billStyle`), on the customer's page and in the PDF alike:
  - **Style:** Simple (the bill of D14), Letterhead (the shop's name large across the top) or Bill book (a frame, ruled
    table and the name in a coloured band, as on printed bill pads).
  - **Colour:** black, blue, green or maroon. All four are dark enough to read on white.
  - **Letters:** Modern (Noto Sans) or Traditional (Noto Serif), both with Hindi and Telugu, from the same
    `@fontsource` packages family as D14.
  - **Heading:** one line of the owner's own, up to 80 letters, above the shop's name.
- **Only the look changes.** The shop's name, address, GSTIN and every field of `docs/gst-invoice-fields.md` are printed in
  each style; there is nothing to switch off. The name itself is changed in Shop details (D28).
- **Copied onto the bill on Issue**, like the shop's details, so a bill and its stored PDF always agree. Bills issued
  before stay Simple and black.
- **Fixed choices, not free CSS or a free editor:** nothing the owner types reaches the style sheet; the heading is
  escaped text.
- **API:** `billStyle` may be left out of `PUT /business`; the saved one then stays. The APK built before this does not
  send it.

**Why:** shops are used to their own printed bill pads, and a bill that looks like theirs is one their customers know.

**Not built:** a logo or picture, free colours, moving the parts of a bill around.
