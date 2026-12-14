# D34 · The day a month starts in the reports

**Decision (2026-12-12), asked for by the owner, for FR-7.1:**
- A shop can choose the day its month starts in the reports, 1 to 28, saved with the business (`monthStartDay`).
  Without a choice it is the **1st**. Up to 28, so that every month has the day.
- A month is named after the month its first day is in: with day 15, November 2026 is 15 November to 14 December.
- It applies to the monthly summary, its text, its PDF and CSV, and "this month" of the top sellers. Such a file shows
  both dates instead of the month's name.
- The **Expenses** page stays by calendar month, and bills, reminders and the financial year do not change.
- **GST returns are for calendar months**, so the page says to keep day 1 for the CA.
- Changing the day changes every past summary too. Nothing is stored except the AI text, which is then offered again.

Contract: `monthStartDay` on the business, `from` and `to` on the monthly report.
