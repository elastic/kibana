/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPrompt } from '@kbn/inference-common';
import { z, lazySchema } from '@kbn/zod/v4';

const MECHANISM_CLASSES = [
  'false_positive',
  'deployment',
  'config_change',
  'traffic_surge',
  'transient_blip',
  'combined_cause',
  'infrastructure_fault',
  'incident_link',
  'capacity_pressure',
  'experiment_artifact',
  'software_defect',
  'unknown',
] as const;

const CAUSE_COMPLETENESS_SYSTEM = `You are a reward-model evaluator for an AI alert-investigation system.
Your job is to score the agent's investigation answer across multiple reward dimensions.

Mechanism classes (use exactly one per answer):
${MECHANISM_CLASSES.join(', ')}

Definitions:
- false_positive: alert fired but metric is actually normal / no real issue
- deployment: a code/image/artifact deploy caused the incident
- config_change: a runtime config, feature flag, or kill-switch change caused it
- traffic_surge: organic or load-test traffic increase caused it
- transient_blip: short-lived spike with no identifiable cause
- combined_cause: two or more independent causes together caused it
- infrastructure_fault: hardware, JVM GC storm, OOM, disk, network issue
- incident_link: alert is a symptom of a separately-declared incident
- capacity_pressure: sustained demand exceeding capacity (not a single deploy)
- experiment_artifact: a Z-score / WoW comparison anomaly caused by an experiment affecting the baseline
- software_defect: a code bug (race, leak, wrong logic) that is not tied to a specific recent deploy
- unknown: cannot determine from available evidence

Reference answer: {{{reference}}}
Query: {{{question}}}

Score cause completeness as follows:
- When is_combined_cause=true: fraction of reference sub-causes found in the agent answer (0.0-1.0).
- When is_combined_cause=false: 1.0 if the primary cause matches the reference, 0.0 otherwise.

A cause "matches" when the agent names the same faulty component AND the same specific mechanism
(synonyms and a more specific explanation of the same mechanism count). Sharing only the mechanism
class (for example both are infrastructure_fault), the region, or the symptom is NOT a match and
scores 0.0. Details only reachable from source code, tickets, or PRs (function names, PR numbers)
are not required when the agent's mechanism is otherwise the same.`;

const CAUSE_COMPLETENESS_USER = `Agent trajectory (evidence gathered):
{{{evidence}}}

Agent final answer:
{{{answer}}}

Call the \`score\` tool with the mechanism classes, whether the reference is a combined cause, and the cause completeness score.`;

export const CauseCompletenessJudgePrompt = createPrompt({
  name: 'nightshift_rca_cause_completeness_judge',
  description:
    'Deductive rca_cause_completeness judge: fraction of reference sub-causes identified.',
  input: lazySchema(() =>
    z.object({
      question: z.string(),
      reference: z.string(),
      answer: z.string(),
      evidence: z.string(),
    })
  ),
})
  .version({
    system: { mustache: { template: CAUSE_COMPLETENESS_SYSTEM } },
    template: { mustache: { template: CAUSE_COMPLETENESS_USER } },
    tools: {
      score: {
        description: 'Return the mechanism classes and the cause completeness score.',
        schema: {
          type: 'object',
          properties: {
            reference_mechanism_class: {
              type: 'string',
              enum: MECHANISM_CLASSES as unknown as string[],
              description: 'Mechanism class of the REFERENCE answer.',
            },
            agent_mechanism_class: {
              type: 'string',
              enum: MECHANISM_CLASSES as unknown as string[],
              description: 'Mechanism class of the AGENT answer.',
            },
            is_combined_cause: {
              type: 'boolean',
              description: 'True if the reference requires multiple independent causes.',
            },
            cause_completeness_score: {
              type: 'number',
              description: 'Fraction of reference sub-causes found (0.0-1.0).',
            },
            reasoning: { type: 'string', description: 'One sentence justifying the score.' },
          },
          required: [
            'reference_mechanism_class',
            'agent_mechanism_class',
            'is_combined_cause',
            'cause_completeness_score',
            'reasoning',
          ],
        },
      },
    },
  } as const)
  .get();
