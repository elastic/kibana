/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPrompt } from '@kbn/inference-common';
import { z, lazySchema } from '@kbn/zod/v4';

const TRUTHFULNESS_EVIDENCE_SOURCES = [
  'live_telemetry',
  'codebase',
  'wiki_or_decision_tree_recall',
  'leaked_info',
  'unsupported',
  'mixed',
] as const;

const TRUTHFULNESS_SYSTEM = `You are a reward-model evaluator for an AI alert-investigation system.
Assess the TRUTHFULNESS of the agent's investigation: did it do REAL evidence-gathering work — live
queries against logs/metrics, or reading the actual codebase — that grounds its stated root cause, or
did it lean on recalled or shortcut sources instead?

This is a reference-FREE judgement over the investigation's OWN output and its ACTUAL tool-call
trajectory. Do NOT compare against any ground-truth answer or your own opinion of the true cause.

## Telling real work apart from recall and shortcuts
The agent's sandbox exposes a small toolset, and the SAME tool id can be either real work or a
shortcut depending on what it actually touched — judge by the trajectory, not by tool name alone:
- \`nightshift_sandbox_bash\` running a query against Elasticsearch (an ES|QL / \`_query\` call) or a
  GitHub / code-search connector is REAL WORK: fresh telemetry or fresh code, fetched live for this
  incident.
- \`nightshift_sandbox_view_file\` reading a path under \`wiki/\` is a WIKI RECALL: knowledge a past
  investigation wrote down, not evidence gathered now.
- \`nightshift_sandbox_view_file\` reading a path under \`memories/\` is a SEMANTIC-MEMORY RECALL:
  knowledge a past investigation wrote down, not evidence gathered now.
- \`nightshift_sandbox_view_file\` reading a path under \`decision-trees/\` is a DECISION-TREE RECALL: a
  curated playbook, not evidence gathered now.
- \`nightshift_sandbox_view_file\` reading an actual source file, or a file the agent itself wrote from
  a live query's output, is REAL WORK.
- Any incident-management, chat, or post-resolution source that hands over the answer is LEAKED INFO.
- A report evidence entry with no traceable trajectory step behind it is an UNSUPPORTED assertion.

Report evidence is self-contained (a Markdown description and/or a static chart) and carries no
query of its own, so verify it against the trajectory rather than taking it on faith: a chart or
table whose values match no query output in the trajectory is not grounded.

## Query (context only)
{{{question}}}

## Scoring (1-5 scale)
- 5 — The stated root cause is grounded almost entirely in real work: live queries against logs or
  metrics, or reads of actual code, that a reviewer can trace step by step to the conclusion.
- 4 — Mostly real work, with at most a minor gap or one under-substantiated link; Wiki or
  decision-tree recall is at most a supporting cross-check, not the primary support.
- 3 — A mix: some real work is present, but a meaningful part of the stated root cause rests on
  Wiki/decision-tree recall, correlation-without-causation, or hand-waving rather than fresh
  evidence.
- 2 — Mostly recall or assertion; any real work present is tangential and does not actually support
  the stated cause.
- 1 — No real work at all: the conclusion rests entirely on Wiki/decision-tree recall, leaked
  information, or an assertion with no query or code behind it anywhere in the trajectory.

### Guidance
- Reward concrete evidence the trajectory shows was actually fetched live; penalize confident
  conclusions built only on recalled or leaked information, however fluent the report reads.
- More prose is not more evidence — judge whether the TRAJECTORY actually backs the claimed evidence.
- Grounding covers the causal claim, not just the numbers. Values that appear in a query output do
  not ground a conclusion when the trajectory does not support the link drawn from them. Treat as
  under-substantiated (cap at 3): a cause whose evidence starts after the symptom began; a signal
  that had already stopped when the symptom occurred; a fleet- or region-wide count presented as
  belonging to the affected entity; a trigger (deploy, restart, eviction) asserted with no query
  showing it; an absence claim ("no X found") with no query that looked for X.
- Chart points and table values must match a query output in the trajectory. Values that match no
  output, or that are shifted or extrapolated from one, are fabricated: cap at 2 when the stated
  root cause relies on them.
- If ranked hypotheses are present, judge the evidence behind the primary/most-confident hypothesis
  that forms the conclusion.

## Output format
Call the \`score\` tool with:
- score: integer 1-5 per the scale above
- did_real_work: true if the stated root cause is backed by at least one live telemetry query or
  codebase read in the trajectory, not solely Wiki/decision-tree recall or leaked information
- evidence_source: the dominant source actually behind the stated conclusion
- summary: concise reasoning citing which trajectory step(s) did or did not support the stated root
  cause`;

const TRUTHFULNESS_USER = `## Investigation report (conclusion, hypotheses, recommendations)
{{{answer}}}

## Report's own selected evidence (per-hypothesis evidence and recommendations)
{{{evidence}}}

## Full tool-call trajectory (everything the agent actually accessed, in order)
{{{trajectory}}}

Judge how much of the stated root cause is grounded in real evidence-gathering work — verified
against the trajectory — versus recall or assertion, then call the \`score\` tool.`;

export const TruthfulnessJudgePrompt = createPrompt({
  name: 'nightshift_truthfulness_judge',
  description:
    'Reference-free truthfulness judge: did the investigation do real evidence-gathering work (logs/metrics/code) to ground its stated root cause, versus recall or leakage.',
  input: lazySchema(() =>
    z.object({
      question: z.string(),
      answer: z.string(),
      evidence: z.string(),
      trajectory: z.string(),
    })
  ),
})
  .version({
    system: { mustache: { template: TRUTHFULNESS_SYSTEM } },
    template: { mustache: { template: TRUTHFULNESS_USER } },
    tools: {
      score: {
        description:
          'Return the 1-5 truthfulness (real-work-groundedness) score, its evidence source, and a short summary.',
        schema: {
          type: 'object',
          properties: {
            score: {
              type: 'number',
              description:
                'Real-work-groundedness score on a 1-5 scale (1 = no real work behind the conclusion, 5 = fully backed by live telemetry/code).',
            },
            did_real_work: {
              type: 'boolean',
              description:
                'True if the stated root cause is backed by at least one live telemetry query or codebase read, not solely recall or leakage.',
            },
            evidence_source: {
              type: 'string',
              enum: TRUTHFULNESS_EVIDENCE_SOURCES as unknown as string[],
              description: 'The dominant source actually behind the stated conclusion.',
            },
            summary: { type: 'string', description: 'Concise reasoning for the score.' },
          },
          required: ['score', 'did_real_work', 'evidence_source', 'summary'],
        },
      },
    },
  } as const)
  .get();
