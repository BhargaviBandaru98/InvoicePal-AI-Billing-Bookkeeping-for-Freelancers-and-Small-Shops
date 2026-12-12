# D31 · An expense said or typed in one line

**Decision (2026-12-12), for FR-6.1:**
- **Expenses → Speak**, with "Type it instead" on the same page. "Auto Anna ko kal 80 diye, UPI se" opens the expense
  form (D27) filled in, with the note shown above it to compare. Nothing is saved until the owner presses Save.
- **A model reads it, not our own parser.** The parser (D17) reads customers and items, which an expense has not. One
  step (`readExpenseNote`, prompt `expense-note-1`) copies who was paid, the amount, the GST, the day, a category and how
  it was paid. With AI off, used up or failing, the owner fills in the form, which is as short.
- **Code checks it** as it checks a photo (D30): no date after today, no more GST than the 40% rate allows, the shop's own
  spelling of a vendor. A note need not name a vendor or a day, so neither is a doubt; the form then starts at today.
- **The amount must be in the note.** Our own number reader (`numbersIn`) looks for it; if it is not there, the form
  says to check it. In the first trial a model took "అరవై" (60) for 80 and was certain of it.
- **Several amounts and no total** ("petrol 200 and tea 50") are not added up: that is two expenses, for the owner.
- **Privacy** is as for a typed bill (D19): phone numbers never reach a model, and a provider that may use our data gets
  the shop's known vendors as placeholders. The voice note is kept as other voice notes are (D20), not with the expense.

**Trial:** 15 invented notes in English, Hindi and Telugu, on Groq's `gpt-oss-120b`. 14 were answered, and 12 of those
were right in every field. One had the wrong category (tea and snacks as supplies); one had the wrong amount (the same
"అరవై"), and the form warns about it. One was not answered within the free limit. The notes were also used to improve the
prompt, so real notes will score lower. No real voice note has been tried.
