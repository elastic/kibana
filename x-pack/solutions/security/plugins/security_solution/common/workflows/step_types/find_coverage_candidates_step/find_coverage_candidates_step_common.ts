/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { StepCategory } from '@kbn/workflows';
import type { BaseStepDefinition } from '@kbn/workflows';
import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';

export const FindCoverageCandidatesStepId = 'security.findCoverageCandidates' as const;

export const findCoverageCandidatesInputSchema = lazySchema(() =>
  z.object({
    // Room for a name after the id ("T1562.001 Impair Defenses"); the step keeps only the id.
    techniques: z
      .array(z.string().max(200))
      .max(10)
      .nullish()
      .describe(
        'MITRE ATT&CK technique or sub-technique ids, for example T1059.001. The first three count; a rule mapped to one scores higher than a rule mapped only to its parent'
      ),
    phrases: z
      .array(z.string().max(500))
      .max(10)
      .nullish()
      .describe(
        'Behavior phrases. Each word of the first three counts on its own, more when few rules contain it'
      ),
    word: z
      .string()
      .max(100)
      .optional()
      .describe('The single most distinctive word of the gap: a product, protocol or tool'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(20)
      .default(8)
      .describe('Most candidates returned of each kind: installed and installable'),
  })
);

const candidateSchema = lazySchema(() =>
  z.object({
    rule_id: z.string(),
    id: z.string().optional().describe('Saved object id. Installed rules only'),
    name: z.string(),
    installed: z.boolean(),
    enabled: z.boolean().optional(),
    version: z.number().optional(),
    type: z.string().describe('Rule type, for example query, eql, esql, threshold'),
    language: z.string().optional(),
    index: z.array(z.string()).optional(),
    data_view_id: z.string().optional(),
    integrations: z.array(z.string()).optional(),
    techniques: z.array(z.string()),
    description: z.string(),
    query: z.string().optional().describe('Ends with "…" when cut'),
    filters: z
      .string()
      .optional()
      .describe('The rule filters as JSON, which narrow the query further. Ends with "…" when cut'),
    conditions: z
      .string()
      .optional()
      .describe(
        'What the rule type matches on besides the query, as JSON: the threshold, new terms fields and history window, threat index and mapping, or ML job and anomaly threshold. Ends with "…" when cut'
      ),
    score: z
      .number()
      .describe(
        'How well the rule matches the search terms. It ranks candidates and is not evidence of a match'
      ),
  })
);

export type CoverageCandidate = z.infer<typeof candidateSchema>;

export const findCoverageCandidatesOutputSchema = lazySchema(() =>
  z.object({
    candidates: z.array(candidateSchema),
    installed_total: z
      .number()
      .int()
      .describe('Installed rules that matched any term, before the limit'),
    installable_total: z
      .number()
      .int()
      .describe('Installable prebuilt rules that matched any term, before the limit'),
  })
);

export const findCoverageCandidatesStepCommonDefinition: BaseStepDefinition<
  typeof findCoverageCandidatesInputSchema,
  typeof findCoverageCandidatesOutputSchema
> = {
  id: FindCoverageCandidatesStepId,
  label: i18n.translate('xpack.securitySolution.workflows.steps.findCoverageCandidates.label', {
    defaultMessage: 'Find Coverage Candidates',
  }),
  description: i18n.translate(
    'xpack.securitySolution.workflows.steps.findCoverageCandidates.description',
    {
      defaultMessage:
        'Scores installed detection rules and installable prebuilt rules against the search terms of a detection gap, and returns a short ranked list of candidate rules to judge.',
    }
  ),
  category: StepCategory.KibanaSecurity,
  inputSchema: findCoverageCandidatesInputSchema,
  outputSchema: findCoverageCandidatesOutputSchema,
  documentation: {
    details: i18n.translate(
      'xpack.securitySolution.workflows.steps.findCoverageCandidates.documentation.details',
      {
        defaultMessage:
          'Reads the installed rules and installable prebuilt rules that contain a search word or share a MITRE technique, and scores each against the search terms: each word in its name, description, query, index patterns or integrations, counting more when few rules contain it, the distinctive word, whole phrases, and its techniques. Returns the best installed rules first, then the best installable ones. Fails when the gap has no search terms, or when a list is too long to read whole.',
      }
    ),
    examples: [
      `## Find candidate rules for a gap
\`\`\`yaml
- name: find_candidates
  type: security.findCoverageCandidates
  with:
    techniques:
      - T1059.001
    phrases:
      - "encoded command"
    word: PowerShell
\`\`\``,
    ],
  },
};
