import type { Explained } from "../../data/reports.js";
import { monthBefore } from "../../domain/reports.js";
import { monthName, percent, wholeRupees } from "../../render/format.js";
import type { Lang } from "../../render/names.js";
import { categoryText } from "../../render/report.js";

// The short text about a month (FR-7.2, D33). The model never sees an amount and never writes one: it gets facts
// worked out here, with placeholders such as {sales}, and code puts the figures in afterwards. So a wrong number is
// not possible, and no shop's figures leave the server.

export type Facts = { facts: string[]; values: Record<string, string> };

/** "{salesChange} higher than in {monthBefore}", or that it is about the same. */
function change(
  now: number,
  before: number,
  name: string,
  values: Record<string, string>,
): string {
  const whole = Math.round((Math.abs(now - before) * 100) / before);
  if (whole === 0) return "about the same as in {monthBefore}";
  const way = now > before ? "higher" : "lower";
  // Ten times as much is clearer in words than as 1,000%.
  if (whole >= 1_000) return `much ${way} than in {monthBefore}`;
  values[name] = percent(whole * 100);
  return `{${name}} ${way} than in {monthBefore}`;
}

export function factsOf(
  { month, over, figures, before }: Explained,
  lang: Lang,
): Facts {
  const { sales, expenses, profitPaise } = figures;
  const values: Record<string, string> = { month: monthName(month, lang) };
  const facts = [
    over
      ? "The note is about {month}. Use the past tense; do not say that the month is over."
      : 'The note is about {month}, which is not over yet: say "so far".',
  ];
  if (before) values["monthBefore"] = monthName(monthBefore(month), lang);
  const compared = (now: number, then: number | undefined, name: string) =>
    then !== undefined && then > 0 && now > 0
      ? `, ${change(now, then, name, values)}`
      : "";

  if (sales.billCount === 0) facts.push("No bills were made.");
  else {
    values["sales"] = wholeRupees(sales.taxablePaise);
    facts.push(
      `Sales were {sales}${compared(sales.taxablePaise, before?.sales.taxablePaise, "salesChange")}.`,
    );
  }

  if (expenses.categories.length === 0) facts.push("No expenses were entered.");
  else {
    values["expenses"] = wholeRupees(expenses.countedPaise);
    facts.push(
      `Expenses were {expenses}${compared(expenses.countedPaise, before?.expenses.countedPaise, "expensesChange")}.`,
    );
    const top = expenses.categories[0];
    if (top && expenses.categories.length > 1) {
      values["topExpense"] = categoryText(top, lang);
      facts.push("The largest kind of expense was {topExpense}.");
    }
  }

  if (profitPaise === 0) facts.push("There was no profit and no loss.");
  else {
    values["profit"] = wholeRupees(Math.abs(profitPaise));
    facts.push(
      profitPaise > 0
        ? "The profit was {profit}: what is left of the sales after the expenses."
        : "There was a loss of {profit}: the expenses were more than the sales.",
    );
  }

  if (sales.gstPaise > 0) {
    values["gst"] = wholeRupees(sales.gstPaise);
    facts.push(
      "GST of {gst} was collected from customers. It is not part of the sales or the profit.",
    );
  }
  return { facts, values };
}

const MAX_TEXT = 700;
const SCRIPT: Record<Lang, RegExp> = {
  en: /[a-z]/,
  hi: /[\u0900-\u097F]/,
  te: /[\u0C00-\u0C7F]/,
};

/** The reply with its figures filled in. Throws a reason the model can act on when the reply may not be used. */
export function fillText(
  reply: string,
  values: Record<string, string>,
  lang: Lang,
): string {
  const text = reply.trim().replace(/\s+/g, " ");
  const used = [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? "");
  const unknown = used.find((name) => values[name] === undefined);
  if (unknown !== undefined)
    throw new Error(`unknown placeholder {${unknown}}`);
  const words = text.replace(/\{\w+\}/g, "");
  if (/[\p{Nd}₹%]/u.test(words))
    throw new Error("a number was written: use only the placeholders");
  if (/[{}]/.test(words))
    throw new Error("a placeholder is not written as {name}");
  if (!SCRIPT[lang].test(words))
    throw new Error("not in the language asked for");
  // What the owner opens the page for is never left out.
  for (const name of ["sales", "profit"]) {
    if (values[name] !== undefined && !used.includes(name))
      throw new Error(`{${name}} is missing`);
  }
  const filled = text.replace(
    /\{(\w+)\}/g,
    (_, name: string) => values[name] ?? "",
  );
  if (filled.length > MAX_TEXT) throw new Error("too long");
  return filled;
}
