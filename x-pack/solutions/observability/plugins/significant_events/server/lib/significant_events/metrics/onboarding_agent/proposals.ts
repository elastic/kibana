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
import type { ResolvedProposalQuery } from './proposal_query';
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
    metric: text(300),
    origin: z.enum(['known_definition', 'extends_known', 'new']),
    roles: z.array(z.enum(METRICS_PROPOSAL_ROLES)).min(1).max(7),
    why: text(1000),
    entity_fields: z.array(text(300)).max(8).describe('Fields that identify one series.'),
    entity_type: text(100).nullable(),
    unit: text(40),
    direction: z.enum(['higher_is_worse', 'lower_is_worse']),
    bounded: z.boolean(),
    query: z
      .object({
        kind: z.enum(['spec', 'known_definition', 'esql']),
        field: text(300).optional(),
        aggregation_intent: z.enum(['level', 'rate', 'ratio', 'state']).optional(),
        denominator_field: text(300).optional(),
        filter: text(1000).optional().describe('ES|QL condition that fixes dimensions.'),
        across: z.array(text(300)).max(8).optional(),
        combine: z.enum(['sum', 'max', 'min', 'avg']).optional(),
        signal: text(200).optional(),
        esql_pipeline: text(4000).optional(),
        justification: text(1000).optional(),
      })
      .describe(
        'spec: field and aggregation_intent; code writes the query. known_definition: signal (and entity_type). esql: your own check pipeline after FROM, no time range, STATS value = ... BY the entity fields, with a justification why spec cannot express it.'
      ),
    window_minutes: z.number().int().min(1).max(60),
    suggested_check: z.object({
      kind: z.enum(['fixed_threshold', 'learned_normal', 'change_point', 'state']),
      why: text(1000),
      comparison: z.enum(['>', '>=', '<', '<=', '==']).optional(),
      threshold: z.number().optional(),
      threshold_source: z.enum(['tool_result', 'known_definition', 'observed_spread']).optional(),
    }),
    links: z
      .array(
        z.object({
          metric_field: text(300),
          ki_id: text(300),
          ki_field: text(300),
          shared_values_sample: z.array(text(300)).max(5),
          shared_count: z.number().int().min(0),
        })
      )
      .max(20)
      .describe(
        'Field-level links from match_log_entities. metric_field is the entity column of this proposal that carries the shared values.'
      ),
    evidence: z.object({
      tool: text(100),
      query: text(4000).optional(),
      observed: text(1000),
    }),
    confidence: z.enum(['low', 'medium', 'high']),
  })
);

export type MetricsProposalInput = z.infer<typeof metricsProposalSchema>;

export type MetricsProposalLink = MetricsProposalInput['links'][number];

export interface MetricsProposal extends Omit<MetricsProposalInput, 'window_minutes' | 'links'> {
  /** Who wrote the check query, and the field facts code used. */
  built_by: ResolvedProposalQuery['built_by'];
  time_series: boolean;
  facts?: ResolvedProposalQuery['facts'];
  /** Links whose shared values were checked against the metrics source at submission. */
  links: Array<MetricsProposalLink & { verified_shared_count: number; found_by: 'agent' | 'code' }>;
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
  resolveQuery,
  verifyLink,
  findLinks,
  signal,
}: {
  esClient: ElasticsearchClient;
  source: ExploreSource;
  proposals: MetricsProposalInput[];
  maxProposals: number;
  /** The check pipeline for a proposal; throws with a reason the agent can act on. */
  resolveQuery: (proposal: MetricsProposalInput) => Promise<ResolvedProposalQuery>;
  /** Counts the KI's values for ki_field that occur in metric_field. */
  verifyLink: (
    link: MetricsProposalLink,
    proposal: MetricsProposalInput,
    resolved: ResolvedProposalQuery
  ) => Promise<number>;
  /** Links found in code for an accepted proposal, added to the agent's own. */
  findLinks?: (
    proposal: MetricsProposalInput,
    resolved: ResolvedProposalQuery
  ) => Promise<MetricsProposal['links']>;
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
      const resolved = await resolveQuery(proposal);
      const { check, runnable } = buildCheckQueries(
        source.esql,
        resolved.pipeline,
        proposal.window_minutes,
        { timeSeries: resolved.timeSeries }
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
      const unusable = proposal.links.find(
        ({ metric_field: metricField }) => !proposal.entity_fields.includes(metricField)
      );
      if (unusable) {
        reject(`Link metric_field ${unusable.metric_field} must be one of the entity fields.`);
        continue;
      }
      const verified: MetricsProposal['links'] = await Promise.all(
        proposal.links.map(async (link) => ({
          ...link,
          verified_shared_count: await verifyLink(link, proposal, resolved),
          found_by: 'agent' as const,
        }))
      );
      const broken = verified.find(({ verified_shared_count: count }) => count === 0);
      if (broken) {
        reject(
          `Link to ${broken.ki_id} shares no ${broken.ki_field} value with ${broken.metric_field} in the last hour.`
        );
        continue;
      }
      const linkKey = ({ metric_field: field, ki_id: kiId }: MetricsProposalLink) =>
        `${field}|${kiId}`;
      const agentLinks = new Set(verified.map(linkKey));
      const found = findLinks
        ? (await findLinks(proposal, resolved)).filter((link) => !agentLinks.has(linkKey(link)))
        : [];
      const { window_minutes: windowMinutes, links: _links, ...rest } = proposal;
      seen.add(key);
      accepted.push({
        ...rest,
        built_by: resolved.built_by,
        time_series: resolved.timeSeries,
        ...(resolved.facts ? { facts: resolved.facts } : {}),
        links: [...verified, ...found],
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
