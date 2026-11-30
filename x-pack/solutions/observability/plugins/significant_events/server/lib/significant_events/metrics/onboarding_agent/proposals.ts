/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ExploreSource } from './known_knowledge';
import { MetricsOnboardingBudget } from './run_budget';
import { runBudgetedQuery, type QueryRow } from './run_query';
import { buildCheckQueries } from './safe_query';

const text = (max: number) => z.string().max(max);

export const METRICS_PROPOSAL_ROLES = [
  'detect',
  'corroborate',
  'size_impact',
  'group',
  'detect_earlier',
  'confirm_recovery',
  'describe_normal',
] as const;

export const metricsProposalSchema = lazySchema(() =>
  z.object({
    metric: text(300).describe('The metric field, or a short name for a derived value.'),
    origin: z
      .enum(['known_definition', 'extends_known', 'new'])
      .describe(
        'known_definition: a known definition as is. extends_known: a known formula applied to other fields or entities. new: neither.'
      ),
    roles: z.array(z.enum(METRICS_PROPOSAL_ROLES)).min(1).max(7),
    why: text(1000).describe('Why this is worth watching, in one or two sentences.'),
    entity_fields: z
      .array(text(300))
      .max(8)
      .describe(
        'Fields that identify one monitored thing (one series). Empty only when the data shows the source has a single one.'
      ),
    entity_type: text(100).nullable(),
    metric_type: z.enum(['gauge', 'counter', 'state']),
    unit: text(40),
    direction: z.enum(['higher_is_worse', 'lower_is_worse']),
    bounded: z.boolean(),
    esql_pipeline: text(4000).describe(
      'The check query: ES|QL commands that follow the source, without FROM and without any @timestamp range or NOW() (the engine adds its own window). Aggregates with STATS into a column named value BY the entity fields, so it returns one row per monitored entity.'
    ),
    window_minutes: z
      .number()
      .int()
      .min(1)
      .max(60)
      .describe('The check window the engine applies to the check query.'),
    suggested_check: z.object({
      kind: z.enum(['fixed_threshold', 'learned_normal', 'change_point', 'state']),
      why: text(1000),
      comparison: z.enum(['>', '>=', '<', '<=', '==']).optional(),
      threshold: z.number().optional(),
      threshold_source: z
        .enum(['tool_result', 'known_definition', 'observed_spread'])
        .optional()
        .describe('Required with a threshold: where the number comes from.'),
    }),
    links: z
      .array(
        z.object({
          ki_id: text(300),
          relation: z.enum(['same_entity', 'same_symptom', 'dependency']),
        })
      )
      .max(10),
    evidence: z.object({
      tool: text(100),
      query: text(4000).optional(),
      observed: text(1000),
    }),
    confidence: z.enum(['low', 'medium', 'high']),
  })
);

export type MetricsProposalInput = z.infer<typeof metricsProposalSchema>;

export interface MetricsProposal extends Omit<
  MetricsProposalInput,
  'esql_pipeline' | 'window_minutes'
> {
  /** The check query, without a time range. */
  esql: string;
  window: string;
  /** The windowed copy that validation ran. */
  validation: { query: string; row_count: number; took_ms: number; sample: QueryRow[] };
}

export interface RejectedProposal {
  index: number;
  metric: string;
  error: string;
}

const VALIDATION_BUDGET_MS = 120_000;

const proposalKey = ({
  metric,
  entity_fields: entityFields,
  suggested_check: check,
}: MetricsProposalInput) => [metric, [...entityFields].sort().join(','), check.kind].join('|');

/** Runs every proposal's query and keeps the ones that run and cite their threshold. */
export const validateProposals = async ({
  esClient,
  source,
  proposals,
  maxProposals,
  signal,
}: {
  esClient: ElasticsearchClient;
  source: ExploreSource;
  proposals: MetricsProposalInput[];
  maxProposals: number;
  signal?: AbortSignal;
}): Promise<{ accepted: MetricsProposal[]; rejected: RejectedProposal[] }> => {
  const budget = new MetricsOnboardingBudget({
    maxToolCalls: Number.MAX_SAFE_INTEGER,
    maxQueryMs: VALIDATION_BUDGET_MS,
    maxProposals,
  });
  const accepted: MetricsProposal[] = [];
  const rejected: RejectedProposal[] = [];
  const seen = new Set<string>();

  for (const [index, proposal] of proposals.entries()) {
    const reject = (error: string) => rejected.push({ index, metric: proposal.metric, error });
    if (accepted.length >= maxProposals) {
      reject(`Only ${maxProposals} proposals fit in one run.`);
      continue;
    }
    const key = proposalKey(proposal);
    if (seen.has(key)) {
      reject('Duplicate of an earlier proposal (same metric, entity fields and check kind).');
      continue;
    }
    const { threshold, threshold_source: thresholdSource } = proposal.suggested_check;
    if (threshold !== undefined && !thresholdSource) {
      reject(
        'A threshold needs threshold_source; leave the threshold empty when nothing backs it.'
      );
      continue;
    }
    try {
      const { check, runnable } = buildCheckQueries(
        source.esql,
        proposal.esql_pipeline,
        proposal.window_minutes
      );
      const result = await runBudgetedQuery({ esClient, query: runnable, budget, signal });
      if (result.row_count === 0) {
        reject('The query ran but returned no rows over its window.');
        continue;
      }
      const [firstRow] = result.rows;
      if (!Object.prototype.hasOwnProperty.call(firstRow, 'value')) {
        reject('The query must return a column named value.');
        continue;
      }
      const missingEntityColumns = proposal.entity_fields.filter(
        (field) => !Object.prototype.hasOwnProperty.call(firstRow, field)
      );
      if (missingEntityColumns.length > 0) {
        reject(
          `The query must return the entity fields as columns: ${missingEntityColumns.join(', ')}.`
        );
        continue;
      }
      const { esql_pipeline: _pipeline, window_minutes: windowMinutes, ...rest } = proposal;
      seen.add(key);
      accepted.push({
        ...rest,
        esql: check,
        window: `${windowMinutes} minutes`,
        validation: {
          query: runnable,
          row_count: result.row_count,
          took_ms: result.took_ms,
          sample: result.rows.slice(0, 3),
        },
      });
    } catch (error) {
      reject(error instanceof Error ? error.message : String(error));
    }
  }
  return { accepted, rejected };
};
