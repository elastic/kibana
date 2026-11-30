/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Read-only wrappers around the deterministic metrics code (entity types and signal templates).
import type { ElasticsearchClient } from '@kbn/core/server';
import type { ESQLSearchResponse } from '@kbn/es-types';
import type { Feature } from '@kbn/significant-events-schema';
import { ENTITY_KEY_TABLE } from '../entity_key_table';
import {
  buildMetricsSourceQuery,
  getMetricsDatasets,
  keyRowCoversDataset,
} from '../identify_metrics_entities';
import type { EsqlRow } from '../entity_rows/types';
import {
  buildMeasurementDefinitions,
  getApplicableSignalTemplates,
  isMetricsTypeKnowledgeIndicator,
  type MetricsTypeKnowledgeIndicator,
} from '../signals/build_measurement_definitions';
import { checkSignalFields } from '../signals/check_signal_fields';
import { runDefinitionPreviews } from '../signals/run_definition_previews';
import { SIGNAL_TEMPLATES } from '../signals/signal_templates';
import type { MeasurementDefinition } from '../signals/types';

export interface ExploreSource {
  id: string;
  esql: string;
}

export interface ExploreContext {
  esClient: ElasticsearchClient;
  source: ExploreSource;
  signal?: AbortSignal;
  /** Caches results across tool calls in one run. */
  cached?: <T>(key: string, load: () => Promise<T>) => Promise<T>;
}

// Entity-key queries over large remote sources can take longer than the client's default.
const ENTITY_QUERY_TIMEOUT_MS = 120_000;

const rowsOf = (response: ESQLSearchResponse): EsqlRow[] =>
  response.values.map((values) =>
    Object.fromEntries(
      response.columns.map(({ name }, index) => {
        const value = values[index];
        return [name, Array.isArray(value) ? value : ((value as EsqlRow[string]) ?? null)];
      })
    )
  );

export const listDatasets = async ({ esClient, source, signal }: ExploreContext) => {
  const datasets = await getMetricsDatasets({
    esClient,
    sourceQuery: buildMetricsSourceQuery(source.esql),
    signal,
  });
  return datasets.map((dataset) => ({
    dataset,
    known_entity_tables:
      dataset === null
        ? []
        : ENTITY_KEY_TABLE.filter((row) => keyRowCoversDataset(row, dataset)).map(({ id }) => id),
  }));
};

/** Runs the entity-key rows that match the source, without writing type KIs. */
export const getEntityTypeKIs = (
  context: ExploreContext
): Promise<{ datasets: Array<string | null>; typeKIs: MetricsTypeKnowledgeIndicator[] }> =>
  context.cached
    ? context.cached(`type_kis:${context.source.id}`, () => loadEntityTypeKIs(context))
    : loadEntityTypeKIs(context);

const loadEntityTypeKIs = async ({
  esClient,
  source,
  signal,
}: ExploreContext): Promise<{
  datasets: Array<string | null>;
  typeKIs: MetricsTypeKnowledgeIndicator[];
}> => {
  const sourceQuery = buildMetricsSourceQuery(source.esql);
  const datasets = await getMetricsDatasets({ esClient, sourceQuery, signal });
  const keyRows = ENTITY_KEY_TABLE.filter((row) =>
    datasets.some((dataset) => typeof dataset === 'string' && keyRowCoversDataset(row, dataset))
  );
  const features: Feature[] = [];
  for (const keyRow of keyRows) {
    const response = (await esClient.esql.query(
      { query: keyRow.buildQuery(sourceQuery) },
      { signal, requestTimeout: ENTITY_QUERY_TIMEOUT_MS }
    )) as ESQLSearchResponse;
    const folded = keyRow.foldRows(rowsOf(response), { sourceQuery, sourceId: source.id });
    features.push(
      ...folded.features.map((feature) => ({ ...feature, uuid: feature.id, source_id: source.id }))
    );
  }
  return { datasets, typeKIs: features.filter(isMetricsTypeKnowledgeIndicator) };
};

export const summarizeTypeKIs = (typeKIs: readonly MetricsTypeKnowledgeIndicator[]) =>
  typeKIs.map(({ id, subtype, title, properties }) => ({
    id,
    entity_type: subtype,
    title,
    entity_fields: properties.breakdown,
    member_count: properties.member_count,
    list_query: properties.list_query,
  }));

export const getKnownDefinitions = async (context: ExploreContext) => {
  const { datasets, typeKIs } = await getEntityTypeKIs(context);
  const templates = getApplicableSignalTemplates(typeKIs, SIGNAL_TEMPLATES);
  const fieldPresence = await checkSignalFields({
    esClient: context.esClient,
    esql: context.source.esql,
    datasets,
    templates,
    signal: context.signal,
  });
  return buildMeasurementDefinitions({
    esql: context.source.esql,
    typeKIs,
    templates,
    fieldPresence,
  });
};

// The definition's commands after the source: what a proposal's check query reuses.
const toPipeline = (definitionEsql: string, sourceEsql: string): string => {
  const prefix = `${buildMetricsSourceQuery(sourceEsql)}\n| `;
  return definitionEsql.startsWith(prefix) ? definitionEsql.slice(prefix.length) : definitionEsql;
};

const summarizeDefinition = (definition: MeasurementDefinition, sourceEsql: string) => ({
  signal: definition.signal,
  entity_type: definition.entity_type,
  entity_fields: definition.entity_fields,
  metric_type: definition.metric_type,
  unit: definition.unit,
  direction: definition.direction,
  bounded: definition.bounded,
  fields: definition.measurements.map(({ dataset, field, formula }) => ({
    dataset,
    field,
    formula,
  })),
  hint: definition.hint,
  esql_pipeline: toPipeline(definition.esql, sourceEsql),
});

export const describeKnownDefinitions = async (context: ExploreContext) => {
  const { definitions, skipped } = await getKnownDefinitions(context);
  return {
    definitions: definitions.map((definition) =>
      summarizeDefinition(definition, context.source.esql)
    ),
    // Skips repeat per entity type; a sample is enough.
    skipped: skipped.slice(0, 15),
    skipped_total: skipped.length,
  };
};

const spread = (values: number[]) => {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const at = (quantile: number) =>
    Number(
      sorted[Math.min(sorted.length - 1, Math.floor(quantile * sorted.length))].toPrecision(4)
    );
  return { min: at(0), p50: at(0.5), p95: at(0.95), max: at(1), samples: sorted.length };
};

/** Runs the 15 minute per-minute previews and returns a value spread per definition. */
export const previewKnownDefinitions = async (context: ExploreContext, signals?: string[]) => {
  const { definitions, previewPlans } = await getKnownDefinitions(context);
  const selected = definitions
    .map((definition, index) => ({ definition, previewPlan: previewPlans[index] }))
    .filter(({ definition }) => !signals?.length || signals.includes(definition.signal));
  const previewed = await runDefinitionPreviews({
    esClient: context.esClient,
    definitions: selected.map(({ definition }) => definition),
    previewPlans: selected.map(({ previewPlan }) => previewPlan),
    signal: context.signal,
  });
  return previewed.map(({ signal, entity_type: entityType, preview, hint }) => ({
    signal,
    entity_type: entityType,
    window: preview ? { from: preview.from, to: preview.to } : null,
    entities: new Set(preview?.rows.map(({ entity }) => entity)).size,
    entities_truncated: preview?.truncated ?? false,
    value_spread: spread(preview?.rows.map(({ value }) => value) ?? []),
    above_hint:
      preview?.rows.filter(({ value }) =>
        hint.comparison === '<' ? value < hint.threshold : value > hint.threshold
      ).length ?? 0,
    hint: { comparison: hint.comparison, threshold: hint.threshold, window: hint.window },
    error: preview?.error,
  }));
};

const templateDatasets = (variants: ReadonlyArray<{ dataset: string }>) => [
  ...new Set(variants.map(({ dataset }) => dataset)),
];

/** Without a signal: one line per known formula and entity table. With one: its full detail. */
export const readKnownFormulas = (signal?: string) => {
  if (signal) {
    const template = SIGNAL_TEMPLATES.find((candidate) => candidate.signal === signal);
    if (!template) {
      return { signal, error: 'No known formula has this signal.' };
    }
    return {
      signal: template.signal,
      entity_types: template.subtypes,
      metric_type: template.metricType,
      unit: template.unit,
      bounded: template.bounded,
      hint: template.hint,
      variants: template.variants.map(({ schema, dataset, field, formula, source }) => ({
        schema,
        dataset,
        field,
        formula,
        threshold_source: source,
      })),
    };
  }
  return {
    signal_templates: SIGNAL_TEMPLATES.map((template) => ({
      signal: template.signal,
      entity_types: template.subtypes,
      metric_type: template.metricType,
      unit: template.unit,
      datasets: templateDatasets(template.variants),
    })),
    entity_key_table: ENTITY_KEY_TABLE.map(({ id, subtype, datasets, datasetPrefixes }) => ({
      id,
      entity_type: subtype,
      datasets: [...datasets, ...(datasetPrefixes ?? []).map((prefix) => `${prefix}*`)],
    })),
  };
};
