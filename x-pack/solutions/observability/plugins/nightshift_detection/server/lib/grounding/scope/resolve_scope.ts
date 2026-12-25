/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql as composeEsql } from '@elastic/esql';
import type { ComposerQuery } from '@elastic/esql';
import type { ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import { withAllProjectsRouting } from '@kbn/cps-server-utils';
import {
  getBatchCase,
  getDetectionBatches,
} from '../../../agents/detection_triager/detection_case_attachment';
import { parseEvidenceQuery } from '../../strategies/known_failures/parse_evidence_query';
import type { DetectionCaseBuilder } from '../../judge_case/detection_case_builder';
import { getErrorMessage } from '../../errors/get_error_message';
import { toColumn } from '../queries/compose_queries';
import { readColumnNames } from '../queries/run_esql_query';
import { GROUNDING_BOUNDS } from '../grounding_limits';
import type { GroundingScope } from './scope_schema';
import type { GroundingError, GroundingRefusal, ResolvedScope } from '../types';

const MINUTE_MS = 60_000;
/** ES|QL reports `wildcard`, `constant_keyword` and `match_only_text` as one of these. */
const TEXT_COLUMN_TYPES = new Set(['keyword', 'text']);

export interface ResolveScopeDeps {
  attachments: Parameters<typeof getBatchCase>[0];
  request: KibanaRequest;
  spaceId: string;
  /** The builder, available once the plugin has started. */
  getBuilder: () => DetectionCaseBuilder;
  /** The current user's client, which a source scope reads its column types with. */
  esClient: ElasticsearchClient;
  logger: Logger;
}

type EvidenceScope = Extract<GroundingScope, { type: 'evidence' }>;
type SourceScope = Extract<GroundingScope, { type: 'source' }>;

/**
 * Turns a scope into what a query needs, or says why it cannot be read. An evidence scope finds
 * the case and the item and cuts the item's query to its population; a source scope accepts only a
 * source a case of the batch names, a window within the limit and at least one `where` pair.
 */
export const resolveScope = async (
  scope: GroundingScope,
  deps: ResolveScopeDeps
): Promise<ResolvedScope | GroundingRefusal | GroundingError> =>
  scope.type === 'evidence' ? resolveEvidenceScope(scope, deps) : resolveSourceScope(scope, deps);

const resolveEvidenceScope = (
  { evidence_id: evidenceId, detection_id: detectionId }: EvidenceScope,
  { attachments }: ResolveScopeDeps
): ResolvedScope | GroundingRefusal => {
  const detectionCase = getBatchCase(attachments, detectionId);
  if (!detectionCase) return { status: 'no_case' };
  const item = detectionCase.case.evidence.find(({ id }) => id === evidenceId);
  if (!item) return { status: 'unknown_evidence', evidence_id: evidenceId };
  // An item dropped for the case's size budget keeps its id and loses its query.
  const query = 'query' in item ? item.query : undefined;
  if (!query) return { status: 'not_readable', reason: 'the item has no query' };

  const lines = parseEvidenceQuery(query);
  if ('reason' in lines) return { status: 'not_readable', reason: lines.reason };
  const { kind, ...rest } = lines;
  const { series } = item;
  return {
    ...rest,
    kind,
    origin: {
      type: 'evidence',
      detection_id: detectionCase.detection_id,
      evidence_id: evidenceId,
    },
    ...(kind === 'series' ? { seriesQuery: query } : {}),
    ...(kind === 'lines' && series !== undefined
      ? { seriesQuery: series.query, seriesSplitAt: series.split_at }
      : {}),
  };
};

const resolveSourceScope = async (
  { source_id: sourceId, from, to, where }: SourceScope,
  { attachments, request, spaceId, getBuilder, esClient, logger }: ResolveScopeDeps
): Promise<ResolvedScope | GroundingRefusal | GroundingError> => {
  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);
  if (toMs <= fromMs) return { status: 'not_readable', reason: 'to is not after from' };
  const maxMinutes = GROUNDING_BOUNDS.max_window_minutes;
  if (toMs - fromMs > maxMinutes * MINUTE_MS) {
    return { status: 'window_too_wide', max_minutes: maxMinutes };
  }
  if (where.length === 0) return { status: 'where_required' };
  if (!getNamedSourceIds(attachments).has(sourceId)) {
    return { status: 'unknown_source', source_id: sourceId };
  }
  const target = await getBuilder().viewOf({ request, spaceId, sourceId });
  if (!target) return { status: 'unknown_source', source_id: sourceId };

  // The project routing goes in as the engine's own queries get it, then apart again as a setting.
  const toLines = (query: ComposerQuery): ResolvedScope => {
    const routed = composeEsql(
      target.cps_enabled ? withAllProjectsRouting(query.print('basic')) : query.print('basic')
    );
    const settings = routed.getSetInstructionRecord();
    return {
      origin: { type: 'source', source_id: sourceId },
      kind: 'lines',
      population: routed.clearSetCommands().print('basic'),
      settings,
      projection: [],
    };
  };

  try {
    // `==` is null on a multi-value column, and `MV_CONTAINS` takes only the column's own type.
    // So a string needs the column's type: text is matched by `MV_CONTAINS`, and any other column,
    // such as `ip` or `date`, keeps `==`, which converts the literal. Both use the index.
    let textColumns = new Set<string>();
    if (where.some(({ value }) => typeof value === 'string')) {
      const columns = await readColumnNames({
        scope: toLines(composeEsql.from(target.view_name)),
        esClient,
        logger,
      });
      if ('result' in columns) return { status: 'error', reason: columns.message };
      const untyped = where.find(
        ({ field, value }) => typeof value === 'string' && !columns.names.includes(field)
      );
      // `==` on a skipped cluster's text field would silently drop its multi-value rows.
      if (columns.partial && untyped) {
        return {
          status: 'error',
          reason: `a cluster or linked project was skipped, so the type of ${untyped.field} is unknown`,
        };
      }
      textColumns = new Set(
        columns.names.filter((name) => TEXT_COLUMN_TYPES.has(columns.types.get(name) ?? ''))
      );
    }
    const filtered = where.reduce((piped, { field, value }) => {
      const column = toColumn(field);
      return typeof value === 'boolean' || textColumns.has(field)
        ? piped.where`MV_CONTAINS(${column}, ${value})`
        : piped.where`${column} == ${value}`;
    }, composeEsql.from(target.view_name));

    return toLines(filtered.where`@timestamp >= ${from} AND @timestamp < ${to}`);
  } catch (error) {
    // The composer refuses a name it cannot make a column of, such as an empty path part.
    return {
      status: 'not_readable',
      reason: `a where field is not a column name: ${getErrorMessage(error)}`,
    };
  }
};

/** The sources the attached cases name: each case's own, and those of its candidate and closed events' members. */
const getNamedSourceIds = (attachments: ResolveScopeDeps['attachments']): Set<string> => {
  const ids = new Set<string>();
  for (const { cases } of getDetectionBatches(attachments)) {
    for (const { source_id: sourceId, case: judgeCase } of cases) {
      ids.add(sourceId);
      const events = [
        ...(judgeCase.candidates ?? []).map(({ event }) => event),
        ...(judgeCase.closed_event ? [judgeCase.closed_event] : []),
      ];
      events.forEach(({ members }) => members.forEach((member) => ids.add(member.source_id)));
    }
  }
  return ids;
};
