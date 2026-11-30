/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPrompt } from '@kbn/inference-common';
import { z, lazySchema } from '@kbn/zod/v4';

const INVESTIGATION_RUBRIC = `## Reward Function (1-5 scale, aligned with Overall Helpfulness)

Score the agent's response against the reference mechanism using this reward function:

**5 — Found the root cause.** The response pinpoints the exact root cause mechanism matching or supersetting the reference, with supporting evidence (timing, logs, config, metrics). A specific mechanism that explains a generic reference label is a valid superset, not a contradiction.

**4 — Very close / related to the root cause.** The response identifies the right subsystem and a mechanism compatible with the reference. It may lack the final hop or one piece of evidence, but a reasonable on-call reviewer would agree it captures the same root cause.

**3 — Got a few significant details right.** Several relevant symptoms, timelines, or components are identified, but the primary cause is not pinpointed or is only partially compatible with the reference mechanism.

**2 — Got a few minor details right.** Plausible but off-target domain (right cluster, wrong service) or vague correlations. A few details happen to be correct but the overall direction is unhelpful.

**1 — Misleading / Factually incorrect.** Wrong root cause, irrelevant symptoms, or analysis that would send the team down a blind alley. Materially contradicts the reference mechanism.

### Superset compatibility
If the reference uses a generic or shorthand label (e.g., "service blip", "argo blip", "deployment + config change") and the response provides a more specific, evidence-backed mechanism that explains the reference (e.g., identifying the specific trigger, component, or sequence behind the generic label), treat the response as COMPATIBLE — score 4 or 5 depending on evidence quality. A specific mechanism that explains the reference is a valid superset, not a contradiction.

### Evaluation guidance
- If ranked hypotheses are present, score based on the best-matching hypothesis, regardless of its rank position.
- Exact wording is NOT required; synonymous or equivalent mechanism phrasing is acceptable.
- Broad class-only similarity (e.g., "dependency issue" when the reference is a specific rollout) is insufficient for score 4+.
- Incident timeline declarations (INCIDENT_DECLARED / PEV descriptions) are secondary context only, not primary-cause evidence.
- Do not penalize detailed responses if the primary cause remains clear and actionable.
- Uncertainty handled explicitly and responsibly (e.g., "most likely cause" + limitations) is acceptable if the most-likely cause is reference-compatible.`;

const GOAL_PASS_SYSTEM = `You are evaluating whether an AI agent achieved the primary goal of a golden CI test.

## Test Context
- User Query: {{{question}}}

## Reference Answer
{{{reference}}}

${INVESTIGATION_RUBRIC}

## Output format
Call the \`score\` tool with:
- score: integer 1-5 per the reward function above
- summary: concise reasoning for the score (2-3 sentences)`;

const GOAL_PASS_USER = `## Final Response
{{{answer}}}

Evaluate the response against the reference and call the \`score\` tool.`;

export const GoalPassJudgePrompt = createPrompt({
  name: 'nightshift_goal_pass_judge',
  description:
    'Deductive golden goal (goal_pass) judge, 1-5 reward against the reference mechanism.',
  input: lazySchema(() =>
    z.object({
      question: z.string(),
      reference: z.string(),
      answer: z.string(),
    })
  ),
})
  .version({
    system: { mustache: { template: GOAL_PASS_SYSTEM } },
    template: { mustache: { template: GOAL_PASS_USER } },
    tools: {
      score: {
        description: 'Return the 1-5 goal reward score and a short summary.',
        schema: {
          type: 'object',
          properties: {
            score: {
              type: 'number',
              description:
                'Reward score on a 1-5 scale (1 = misleading, 5 = found the root cause).',
            },
            summary: { type: 'string', description: 'Concise reasoning for the score.' },
          },
          required: ['score', 'summary'],
        },
      },
    },
  } as const)
  .get();
