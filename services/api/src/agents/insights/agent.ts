import { z } from "zod";
import type { AiRouter } from "../../ai/router.js";
import { LANGUAGES } from "../../data/accounts.js";
import { askRouter, BusyOutput } from "../ask.js";
import { defineAgent, defineStep } from "../runtime.js";
import { fillText } from "./explain.js";
import {
  explainInstructions,
  INSIGHTS_PROMPT_VERSION,
  Reply,
  REPLY_JSON_SCHEMA,
} from "./prompt.js";

export const ExplainInput = z.object({
  language: z.enum(LANGUAGES),
  facts: z.array(z.string()).min(1),
  values: z.record(z.string(), z.string()),
});
export const ExplainOutput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("written"), text: z.string().min(1) }),
  BusyOutput,
]);

/** The Insights agent (D33): every figure is worked out by code; a model only writes the few sentences around them. */
export function createInsights(deps: { router: AiRouter }) {
  return defineAgent({
    name: "insights",
    version: "1",
    steps: {
      explain: defineStep({
        name: "explain",
        captureStep: null,
        input: ExplainInput,
        output: ExplainOutput,
        timeoutMs: 60_000,
        retries: 1,
        run: ({ language, facts, values }, context) =>
          askRouter(
            deps.router,
            { schema: Reply, promptVersion: INSIGHTS_PROMPT_VERSION },
            {
              instructions: explainInstructions(language, context.retryReason),
              jsonSchema: REPLY_JSON_SCHEMA,
              input: facts.join("\n"),
              // Nothing to hide: the facts hold no name and no amount.
              mask: { customerNames: [], itemNames: [] },
            },
            context,
            (reply) => ({
              kind: "written" as const,
              text: fillText(reply.text, values, language),
            }),
          ),
      }),
    },
  });
}
