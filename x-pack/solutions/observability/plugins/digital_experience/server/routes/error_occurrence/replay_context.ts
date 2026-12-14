/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { AT_TIMESTAMP } from '@kbn/apm-types';
import { termQuery } from '@kbn/es-query';
import { clusterOfIndex, indicesOfSession } from '../../../common/indices';
import {
  BROWSER_TAB_ID,
  EVENT_REPLAY_EVENT,
  REPLAY_SEGMENT_ID,
  REPLAY_SEQUENCE,
  attributeField,
} from '../../../common/otel_data';
import {
  SOURCE_EVENT_NAME_FIELD,
  SOURCE_SERVICE_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
} from '../../../common/otel_source_fields';
import { SESSIONS_MAX_ID_LENGTH } from '../../../common/sessions';
import type { JsErrorOccurrence, JsErrorReplay } from '../../../common/types/errors';
import { otelSearchDefaults } from '../../lib/otel/queries';
import type { ApplicationSearch } from '../application_tab_route';
import { attributeString, timestampMsOf } from '../sessions/event_fields';

export const getErrorReplayContext = async (
  { esClient, indices, serviceName }: ApplicationSearch,
  { sessionId, timestamp, tabId }: JsErrorOccurrence
): Promise<JsErrorReplay | undefined> => {
  const errorMs = Date.parse(timestamp);
  if (!sessionId || sessionId.length > SESSIONS_MAX_ID_LENGTH || !Number.isFinite(errorMs)) {
    return;
  }

  // Match the player's first playable tab, even if the recording began before the time picker.
  const events = [
    ...termQuery(SOURCE_SERVICE_NAME_FIELD, serviceName),
    ...termQuery(SOURCE_SESSION_ID_FIELD, sessionId),
    ...termQuery(SOURCE_EVENT_NAME_FIELD, EVENT_REPLAY_EVENT),
    { exists: { field: attributeField(REPLAY_SEGMENT_ID) } },
    { exists: { field: attributeField(REPLAY_SEQUENCE) } },
  ];
  const readEvent = async (
    index: string,
    order: 'asc' | 'desc',
    filter: QueryDslQueryContainer[]
  ) => {
    const response = await esClient.search('get_digital_experience_error_replay_context', {
      ...otelSearchDefaults(index),
      allow_no_indices: true,
      size: 1,
      _source: false,
      docvalue_fields: [
        AT_TIMESTAMP,
        attributeField(BROWSER_TAB_ID),
        attributeField(REPLAY_SEGMENT_ID),
      ],
      sort: [{ [AT_TIMESTAMP]: { order, unmapped_type: 'date' } }],
      query: { bool: { filter } },
    });
    const [hit] = response.hits.hits;
    if (!hit?.fields || response.timed_out || response._shards.failed) {
      return;
    }
    const tab = attributeString(hit.fields, BROWSER_TAB_ID);
    if (tabId && tab && tabId !== tab) {
      return;
    }
    return {
      cluster: clusterOfIndex(hit._index),
      tab,
      segment: attributeString(hit.fields, REPLAY_SEGMENT_ID),
      time: timestampMsOf(hit.fields),
    };
  };

  try {
    const first = await readEvent(indices.replay, 'asc', events);
    if (!first || first.time === null || first.time > errorMs) {
      return;
    }
    const { cluster, tab } = first;
    const { replay } = indicesOfSession(indices, cluster);
    const recording = tab ? [...events, ...termQuery(attributeField(BROWSER_TAB_ID), tab)] : events;

    // Events on either side must belong to one segment, not straddle a gap between page loads.
    const [before, after] = await Promise.all([
      readEvent(replay, 'desc', [...recording, { range: { [AT_TIMESTAMP]: { lte: timestamp } } }]),
      readEvent(replay, 'asc', [...recording, { range: { [AT_TIMESTAMP]: { gte: timestamp } } }]),
    ]);
    if (!before?.segment || before.segment !== after?.segment) {
      return;
    }
    return { offsetMs: errorMs - first.time, cluster };
  } catch {
    return;
  }
};
