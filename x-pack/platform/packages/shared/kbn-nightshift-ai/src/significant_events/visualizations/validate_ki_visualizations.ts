/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { ESQLSearchResponse } from '@kbn/es-types';
import type {
  Feature,
  KnowledgeIndicatorVisualization,
  VisualizationChartType,
} from '@kbn/significant-events-schema';
import { MAX_VISUALIZATION_Y_COLUMNS } from '@kbn/significant-events-schema';
import { replaceFromSources } from '@kbn/streams-schema';

export const DEFAULT_VISUALIZATION_VALIDATION_TIMEOUT_MS = 15_000;

/** The time range a chart is checked over: the last day, the default range of a generated dashboard. */
const VALIDATION_RANGE_MS = 24 * 60 * 60 * 1000;

const DATE_TYPES = new Set(['date', 'date_nanos']);
const KEYWORD_TYPES = new Set(['keyword', 'text', 'ip', 'version', 'boolean']);
const NUMERIC_TYPES = new Set([
  'long',
  'integer',
  'double',
  'unsigned_long',
  'float',
  'half_float',
  'scaled_float',
  'counter_long',
  'counter_integer',
  'counter_double',
]);

/** A chart the agent proposes, before it is checked against the source. */
export interface CandidateKIVisualization {
  title: string;
  description: string;
  esql: string;
  chart_type: VisualizationChartType;
  x?: string;
  y: string[];
  breakdown?: string;
  feature_ids: string[];
}

/** A chart that runs on the source and plots columns its query returns. It gets an id when stored. */
export type ValidatedKIVisualization = Omit<KnowledgeIndicatorVisualization, 'id' | 'expires_at'>;

export interface VisualizationValidationResult {
  visualization: CandidateKIVisualization;
  valid: boolean;
  error?: string;
}

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Why the chart spec cannot work whatever the data, or undefined. Checked before running the query. */
function getSpecError(
  candidate: CandidateKIVisualization,
  knownFeatureIds: Set<string>
): string | undefined {
  if (!candidate.feature_ids.some((id) => knownFeatureIds.has(id))) {
    return `feature_ids must reference at least one feature of this source. Unknown IDs: [${candidate.feature_ids.join(
      ', '
    )}]`;
  }
  if (candidate.chart_type !== 'metric' && !candidate.x) {
    return `A ${candidate.chart_type} chart needs an x column. Only a metric chart omits it.`;
  }
  if (candidate.y.length === 0 || candidate.y.length > MAX_VISUALIZATION_Y_COLUMNS) {
    return `y must name between 1 and ${MAX_VISUALIZATION_Y_COLUMNS} columns.`;
  }
  const { root, errors } = Parser.parse(candidate.esql);
  if (errors.length > 0) {
    return `The ES|QL does not parse: ${errors.map(({ message }) => message).join('; ')}`;
  }
  if (!root.commands.some(({ name }) => name.toLowerCase() === 'stats')) {
    return 'The query must aggregate with STATS: a chart plots aggregated values, not log lines.';
  }
  return undefined;
}

/** Why the query's output cannot be plotted as the spec says, or undefined. */
function getColumnsError(
  candidate: CandidateKIVisualization,
  columns: ESQLSearchResponse['columns']
): string | undefined {
  const typeByName = new Map(columns.map(({ name, type }) => [name, String(type)]));
  const available = `The query returns: ${columns.map(({ name, type }) => `${name} (${type})`).join(', ')}.`;

  const check = (
    role: string,
    name: string,
    allowed: Set<string>,
    expected: string
  ): string | undefined => {
    const type = typeByName.get(name);
    if (type === undefined) return `${role} column "${name}" is not in the output. ${available}`;
    if (!allowed.has(type))
      return `${role} column "${name}" is ${type}, not ${expected}. ${available}`;
    return undefined;
  };

  const errors = [
    candidate.x
      ? check('x', candidate.x, new Set([...DATE_TYPES, ...KEYWORD_TYPES]), 'a date or keyword')
      : undefined,
    ...candidate.y.map((name) => check('y', name, NUMERIC_TYPES, 'numeric')),
    candidate.breakdown
      ? check('breakdown', candidate.breakdown, KEYWORD_TYPES, 'a keyword')
      : undefined,
  ].filter((error): error is string => error !== undefined);
  return errors.length > 0 ? errors.join(' ') : undefined;
}

/**
 * Checks each proposed chart against the source: it references a known feature, aggregates, runs
 * over the last day, and returns the columns it plots with chartable types. `FROM` is rewritten to
 * the source, and `?_tstart` / `?_tend` are bound to that day, as a dashboard binds them to its
 * time range.
 */
export async function validateKIVisualizations({
  visualizations,
  features,
  targetSources,
  esClient,
  signal,
  logger,
  timeoutMs = DEFAULT_VISUALIZATION_VALIDATION_TIMEOUT_MS,
}: {
  visualizations: CandidateKIVisualization[];
  features: Array<Pick<Feature, 'id' | 'run_id'>>;
  targetSources: string[];
  esClient: ElasticsearchClient;
  signal: AbortSignal;
  logger: Logger;
  timeoutMs?: number;
}): Promise<{
  results: VisualizationValidationResult[];
  acceptedVisualizations: ValidatedKIVisualization[];
}> {
  const runIdByFeatureId = new Map(features.map(({ id, run_id: runId }) => [id, runId]));
  const knownFeatureIds = new Set(runIdByFeatureId.keys());
  const end = Date.now();
  const params = [
    { _tstart: new Date(end - VALIDATION_RANGE_MS).toISOString() },
    { _tend: new Date(end).toISOString() },
  ];

  const acceptedVisualizations: ValidatedKIVisualization[] = [];
  const results = await Promise.all(
    visualizations.map(async (candidate): Promise<VisualizationValidationResult> => {
      const specError = getSpecError(candidate, knownFeatureIds);
      if (specError) {
        return { visualization: candidate, valid: false, error: specError };
      }

      const esql = replaceFromSources(candidate.esql, targetSources);
      try {
        const response = (await esClient.esql.query(
          { query: `${esql}\n| LIMIT 0`, format: 'json', params },
          { signal, requestTimeout: timeoutMs }
        )) as unknown as ESQLSearchResponse;

        const columnsError = getColumnsError(candidate, response.columns);
        if (columnsError) {
          return { visualization: candidate, valid: false, error: columnsError };
        }
      } catch (error) {
        logger.debug(
          () => `ES|QL validation for chart "${candidate.title}" failed: ${getErrorMessage(error)}`
        );
        return { visualization: candidate, valid: false, error: getErrorMessage(error) };
      }

      acceptedVisualizations.push({
        title: candidate.title,
        description: candidate.description,
        esql: { query: esql },
        chart_type: candidate.chart_type,
        x: candidate.x,
        y: candidate.y,
        breakdown: candidate.breakdown,
        features: candidate.feature_ids
          .filter((id) => knownFeatureIds.has(id))
          .map((id) => ({ id, run_id: runIdByFeatureId.get(id) })),
      });
      return { visualization: { ...candidate, esql }, valid: true };
    })
  );

  return { results, acceptedVisualizations };
}
