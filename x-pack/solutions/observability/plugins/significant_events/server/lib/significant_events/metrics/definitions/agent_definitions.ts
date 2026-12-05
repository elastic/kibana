/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { conditionSchema } from '@kbn/streamlang';
import type { Condition } from '@kbn/streamlang';
import type { MetricDefinition } from '@kbn/significant-events-schema';
import { definitionId } from '../bindings/build_bindings';
import type { FieldFacts } from '../field_facts/describe_field';
import { canonicalName } from '../field_facts/names';

export const MAX_AGENT_PROPOSALS = 40;

/** What the agent decides. Everything else in a definition comes from code. */
export const agentProposalSchema = lazySchema(() =>
  z.object({
    signal: z
      .string()
      .min(3)
      .max(128)
      .regex(/^[a-z0-9_.]+$/)
      .describe('Dotted lower-case name for what is watched, for example kafka.consumer.lag'),
    field: z
      .string()
      .min(1)
      .max(512)
      .describe('The metric field, exactly as the catalogue lists it'),
    entity_field: z
      .string()
      .max(512)
      .nullable()
      .optional()
      .describe(
        'A dimension that names the watched thing; omit to let code pick the service field'
      ),
    filters: conditionSchema
      .nullable()
      .optional()
      .describe('A streamlang condition on dimensions, never ES|QL text'),
    symptom_class: z.enum(['errors', 'latency', 'traffic', 'saturation', 'availability']),
    direction: z.enum(['higher_is_worse', 'lower_is_worse', 'both']),
    why: z.string().min(1).max(300).describe('One sentence: what goes wrong when this moves'),
  })
);

export type AgentProposal = z.infer<typeof agentProposalSchema>;

export interface RejectedAgentProposal {
  signal: string;
  field: string;
  reason: string;
}

/** Field names a streamlang condition reads, at any depth. */
const conditionFields = (condition: unknown): string[] => {
  if (!condition || typeof condition !== 'object') return [];
  const node = condition as Record<string, unknown>;
  const own = typeof node.field === 'string' ? [node.field] : [];
  const nested = ['and', 'or']
    .flatMap((key) => (Array.isArray(node[key]) ? (node[key] as unknown[]) : []))
    .concat(node.not ? [node.not] : []);
  return [...own, ...nested.flatMap(conditionFields)];
};

const readFor = (
  proposal: AgentProposal,
  facts: FieldFacts
):
  | {
      read: MetricDefinition['read'];
      unit: MetricDefinition['unit'];
      scale: number;
      combine: MetricDefinition['combine_series'];
    }
  | { reason: string } => {
  const conversion =
    facts.mapping_type === 'histogram'
      ? ({ histogram_conversion: 'TO_EXPONENTIAL_HISTOGRAM' } as const)
      : {};
  const mode = facts.time_series ? 'TS' : 'FROM';
  const perSecondUnit = facts.unit === 'bytes' ? 'bytes_per_s' : 'count_per_s';
  switch (facts.read_recipe) {
    case 'histogram_percentile':
      if (proposal.symptom_class === 'latency' || facts.unit_class === 'latency') {
        return {
          read: { query_mode: mode, recipe: 'percentile', percentile: 95, ...conversion },
          unit: facts.unit,
          scale: 1,
          combine: 'merge_distribution',
        };
      }
      return {
        read: { query_mode: mode, recipe: 'histogram_count_rate', ...conversion },
        unit: 'count_per_s',
        scale: 1,
        combine: 'merge_distribution',
      };
    case 'rate':
      if (!facts.time_series)
        return { reason: 'a cumulative counter needs a time series mapping to be read as a rate' };
      return {
        read: { query_mode: 'TS', recipe: 'rate' },
        unit: perSecondUnit,
        scale: 1,
        combine: 'sum',
      };
    case 'delta_sum':
      return {
        read: { query_mode: 'FROM', recipe: 'delta_sum' },
        unit: perSecondUnit,
        scale: 1 / 60,
        combine: 'sum',
      };
    case 'gauge': {
      const agg =
        proposal.direction === 'lower_is_worse'
          ? 'min'
          : proposal.direction === 'higher_is_worse'
            ? 'max'
            : 'avg';
      return {
        read: { query_mode: mode, recipe: 'gauge', gauge_agg: agg },
        unit: facts.unit,
        scale: 1,
        combine: facts.combine === 'merge_distribution' ? 'max' : facts.combine,
      };
    }
    default:
      return { reason: 'the field cannot be read as a metric (part B says not_readable)' };
  }
};

const sameDefinitionTarget = (a: MetricDefinition, b: MetricDefinition): boolean =>
  a.field === b.field &&
  a.entity.name_field === b.entity.name_field &&
  JSON.stringify(a.filters) === JSON.stringify(b.filters);

/**
 * Turns the agent's proposals into definitions: code fills every field fact from part B and checks
 * that the field reads, the entity and filter dimensions exist, the class fits the reading, and the
 * catalog does not already cover it. Errors pair with the unfiltered request definition of the field.
 */
export const buildAgentDefinitions = ({
  proposals,
  facts,
  catalogDefinitions,
  runId,
  model,
  producedBy,
  maxProposals = MAX_AGENT_PROPOSALS,
}: {
  proposals: AgentProposal[];
  facts: readonly FieldFacts[];
  catalogDefinitions: readonly MetricDefinition[];
  runId: string;
  model: string | null;
  producedBy: MetricDefinition['produced_by'];
  maxProposals?: number;
}): { accepted: MetricDefinition[]; rejected: RejectedAgentProposal[] } => {
  const byField = new Map(facts.map((item) => [item.field, item]));
  // The catalogue shows passthrough names (no `metrics.` prefix); resolve them when the match is unique.
  const byCanonical = new Map<string, FieldFacts[]>();
  for (const item of facts)
    byCanonical.set(canonicalName(item.field), [
      ...(byCanonical.get(canonicalName(item.field)) ?? []),
      item,
    ]);
  const resolveField = (field: string): FieldFacts | undefined => {
    const exact = byField.get(field);
    if (exact) return exact;
    const candidates = byCanonical.get(canonicalName(field)) ?? [];
    return candidates.length === 1 ? candidates[0] : undefined;
  };
  const accepted: MetricDefinition[] = [];
  const rejected: RejectedAgentProposal[] = [];
  const reject = (proposal: AgentProposal, reason: string) =>
    rejected.push({ signal: proposal.signal, field: proposal.field, reason });

  for (const proposal of proposals) {
    if (accepted.length >= maxProposals) {
      reject(proposal, `more than ${maxProposals} proposals`);
      continue;
    }
    const fieldFacts = resolveField(proposal.field);
    if (!fieldFacts) {
      reject(proposal, 'unknown field: use a field from the catalogue, spelled exactly');
      continue;
    }
    const resolveDimension = (name: string): string | undefined =>
      fieldFacts.dimensions.includes(name)
        ? name
        : fieldFacts.dimensions.find(
            (dimension) => canonicalName(dimension) === canonicalName(name)
          );
    const entityField = proposal.entity_field
      ? (resolveDimension(proposal.entity_field) ?? proposal.entity_field)
      : fieldFacts.entity.name_field;
    if (entityField !== null && !fieldFacts.dimensions.includes(entityField)) {
      reject(proposal, `entity_field ${entityField} is not a dimension of this field`);
      continue;
    }
    const missing = conditionFields(proposal.filters).filter((field) => !resolveDimension(field));
    if (missing.length > 0) {
      reject(
        proposal,
        `filter reads ${missing.join(', ')}, which is not a dimension of this field`
      );
      continue;
    }
    const read = readFor(proposal, fieldFacts);
    if ('reason' in read) {
      reject(proposal, read.reason);
      continue;
    }
    if (
      proposal.symptom_class === 'latency' &&
      read.read.recipe !== 'percentile' &&
      fieldFacts.unit_class !== 'latency'
    ) {
      reject(proposal, 'a latency signal needs a duration histogram or a time-valued gauge');
      continue;
    }
    if (
      proposal.symptom_class === 'errors' &&
      read.read.recipe === 'gauge' &&
      !proposal.filters &&
      fieldFacts.unit_class !== 'count' &&
      fieldFacts.unit_class !== 'ratio'
    ) {
      reject(
        proposal,
        'an errors signal needs a count, a ratio, or a filter that selects failures'
      );
      continue;
    }
    const entityType: MetricDefinition['entity']['type'] =
      entityField === fieldFacts.entity.name_field ? fieldFacts.entity.type : 'service';
    const definition: MetricDefinition = {
      schema_version: 1,
      origin: 'agent',
      catalog_signal: null,
      catalog_version: null,
      signal: proposal.signal,
      symptom_class: proposal.symptom_class,
      direction: proposal.direction,
      entity: { type: entityType, name_field: entityField },
      native_entity: fieldFacts.native_entity,
      details_fields: fieldFacts.native_entity ? [fieldFacts.native_entity.name_field] : [],
      data_stream: fieldFacts.data_stream || null,
      field: fieldFacts.field,
      mapping_type: fieldFacts.mapping_type,
      metric_type: fieldFacts.metric_type,
      counter_kind: fieldFacts.counter_kind,
      counter_kind_basis: fieldFacts.counter_kind_basis,
      temporality: fieldFacts.temporality,
      unit: read.unit,
      unit_source: fieldFacts.unit_source === 'none' ? 'none' : fieldFacts.unit_source,
      unit_class:
        read.unit === 'count_per_s'
          ? 'count'
          : read.unit === 'bytes_per_s'
            ? 'bytes'
            : fieldFacts.unit_class,
      scale: read.scale,
      bounded: fieldFacts.bounded,
      read: read.read,
      series_split: fieldFacts.series_split.filter((field) => field !== entityField),
      series_key: fieldFacts.series_key.filter((field) => field !== entityField),
      combine_series: read.combine,
      zero_fill: proposal.symptom_class === 'errors' && Boolean(proposal.filters),
      ratio_of: null,
      ratio_denominator_field: null,
      filters: (proposal.filters ?? null) as Condition | null,
      agent: { why: proposal.why, run_id: runId, model },
      checks: {},
      preview_record: null,
      produced_by: producedBy,
    };
    const covered = catalogDefinitions.find((other) => sameDefinitionTarget(other, definition));
    if (covered) {
      reject(proposal, `already covered by catalog signal ${covered.catalog_signal}`);
      continue;
    }
    if (accepted.some((other) => sameDefinitionTarget(other, definition))) {
      reject(proposal, 'duplicate of another proposal on the same field, entity and filter');
      continue;
    }
    accepted.push(definition);
  }

  // A filtered errors definition is divided by the unfiltered reading of the same field.
  for (const definition of accepted) {
    if (definition.symptom_class !== 'errors' || !definition.filters) continue;
    const pool = [...accepted, ...catalogDefinitions];
    const pair = pool.find(
      (other) =>
        other !== definition &&
        other.field === definition.field &&
        other.entity.name_field === definition.entity.name_field &&
        other.filters === null
    );
    definition.ratio_of = pair ? definitionId(pair) : null;
  }
  return { accepted, rejected };
};
