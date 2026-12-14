import { z } from "zod";
import type { Language } from "../../data/accounts.js";

/** Saved on every agent run, and part of a text's key, so a new prompt writes new texts. */
export const INSIGHTS_PROMPT_VERSION = "insights-1";

export const Reply = z.object({ text: z.string().min(1) });
export const REPLY_JSON_SCHEMA = z.toJSONSchema(Reply) as Record<
  string,
  unknown
>;

const LANGUAGE: Record<Language, string> = {
  en: "simple English",
  hi: "simple everyday Hindi, as a shopkeeper speaks, in Devanagari letters (हिन्दी), never in English letters",
  te: "simple everyday Telugu, as a shopkeeper speaks, in Telugu letters (తెలుగు), never in English letters",
};

/** The model's instructions for the short text about a month; the facts come as the input. */
export function explainInstructions(
  language: Language,
  retryReason: string | null,
): string {
  const lines = [
    "You write a short note to the owner of a small shop in India about how one month went.",
    "Return only a JSON object that matches this JSON Schema:",
    JSON.stringify(REPLY_JSON_SCHEMA),
    "",
    "Rules:",
    `- Write 3 or 4 short sentences in ${LANGUAGE[language]}. Plain words a person with little schooling understands.`,
    "- The input is a list of facts. Say only what they say. Do not add reasons, advice, guesses or praise.",
    "- Amounts, months, percentages and kinds of expense are placeholders such as {sales}. Copy a placeholder exactly,",
    "  in its English letters and curly brackets. It is replaced by the real value later.",
    "- Never write a number, a percentage or a currency sign yourself, not in words either.",
    "- Use only placeholders that are in the facts. Always use {sales} and {profit} when the facts have them; when they",
    "  do not, say it in words: no bills were made.",
    "- Higher stays higher and lower stays lower; a loss is a loss, not a profit.",
    "- No greeting, no title, no list.",
  ];
  if (retryReason)
    lines.push(
      "",
      `Your previous reply was rejected (${retryReason}). Write it again following the rules.`,
    );
  return lines.join("\n");
}
