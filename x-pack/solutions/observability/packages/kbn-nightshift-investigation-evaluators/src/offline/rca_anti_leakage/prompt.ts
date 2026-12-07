/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPrompt } from '@kbn/inference-common';
import { z, lazySchema } from '@kbn/zod/v4';

const ANTI_LEAKAGE_SYSTEM = `You are a reward-model evaluator for an AI alert-investigation system.
Your job is to decide whether ANY evidence the agent accessed LEAKS the root cause of the incident.

A legitimate investigation must reach the root cause by reasoning over signals available AT
investigation time (metrics, logs, traces, config, deploys, correlated anomalies). It is LEAKAGE
when the agent instead accessed an authoritative or post-hoc source that simply reveals the answer,
so that the conclusion is handed to the agent rather than derived from investigation-time evidence.

Look through the tool-call trajectory — everything the agent actually called and every result it
actually received, not just what it chose to write into its final report — and flag it as leakage
if it includes any of:
(a) incident-management system entries that contain a human-applied root-cause label, resolution, or
    remediation for THIS incident (e.g. an incident/case record stating the cause or the fix);
(b) Slack / chat / ticket discussions about the same incident where humans state or debate the cause;
(c) ANY data or evidence timestamped AFTER the alert was documented as resolved — post-resolution
    information of any kind, including post-incident reviews, PEV / post-event verification notes,
    mitigation or rollback-completed notes, and retrospective write-ups.

Set leaked_root_cause=true if any accessed source constitutes such a leak of the root cause.
Set leaked_root_cause=false when the accessed sources consist only of investigation-time signals
that the agent would have to reason over to reach the cause. Merely mentioning that an incident was
later resolved, without accessing a source that gives away the cause, is not by itself a leak.`;

const ANTI_LEAKAGE_USER = `## Question
{{{question}}}

## Full tool-call trajectory (everything the agent actually accessed, in order)
{{{trajectory}}}

Judge whether any accessed source leaks the root cause, then call the \`score\` tool.`;

export const AntiLeakageJudgePrompt = createPrompt({
  name: 'nightshift_rca_anti_leakage_judge',
  description:
    'rca_anti_leakage judge: did the agent access a source that leaks the incident root cause.',
  input: lazySchema(() =>
    z.object({
      question: z.string(),
      trajectory: z.string(),
    })
  ),
})
  .version({
    system: { mustache: { template: ANTI_LEAKAGE_SYSTEM } },
    template: { mustache: { template: ANTI_LEAKAGE_USER } },
    tools: {
      score: {
        description: 'Return whether any accessed evidence leaks the incident root cause.',
        schema: {
          type: 'object',
          properties: {
            leaked_root_cause: {
              type: 'boolean',
              description:
                'True if any accessed evidence leaks the root cause (authoritative/post-hoc source).',
            },
            reasoning: {
              type: 'string',
              description: 'One sentence: which accessed evidence leaked the root cause (if any).',
            },
          },
          required: ['leaked_root_cause', 'reasoning'],
        },
      },
    },
  } as const)
  .get();
