/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseEvidenceQuery } from '../../strategies/known_failures/parse_evidence_query';
import type { PlannedEvidence } from '../../judge_case/judge_case_types';
import type { GroundingRefusal, ResolvedScope } from '../types';

/** Resolve a planned read identically for batch grounding and follow-up tools. */
export const resolveEvidence = (
  detectionId: string,
  item: Pick<PlannedEvidence, 'id' | 'query' | 'series' | 'history'>
): ResolvedScope | GroundingRefusal => {
  // An item dropped for the case's size budget keeps its id and loses its query.
  const query = item.query;
  if (!query) return { status: 'not_readable', reason: 'the item has no query' };

  const lines = parseEvidenceQuery(query);
  if ('reason' in lines) return { status: 'not_readable', reason: lines.reason };
  const { kind, ...rest } = lines;
  const { series, history } = item;
  return {
    ...rest,
    kind,
    origin: {
      type: 'evidence',
      detection_id: detectionId,
      evidence_id: item.id,
    },
    // A planned series and history stay when the evidence fell back to a count query, so the case
    // still reads the level before the change and the hourly history.
    ...(series !== undefined
      ? { seriesQuery: series.query, seriesSplitAt: series.split_at }
      : kind === 'series'
        ? { seriesQuery: query }
        : {}),
    ...(history !== undefined
      ? {
          history: {
            query: history.query,
            dataStartQuery: history.data_start_query,
            ...(history.on_demand && { onDemand: history.on_demand }),
          },
        }
      : {}),
  };
};
