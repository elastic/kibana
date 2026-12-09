/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EventTypeOpts } from '@elastic/ebt/client';
import type {
  ESQLStatsQueryMetaExclusionReason,
  SkippedAggregateFilterReason,
} from '@kbn/esql-utils';

export const CASCADE_EVENT_TYPE = 'discover_cascade';

export enum CascadeEventName {
  EXPANDED = 'cascaded_documents_expanded',
  COLLAPSED = 'cascaded_documents_collapsed',
  OPT_OUT = 'cascaded_documents_opt_out',
  OPEN_IN_NEW_TAB_CLICKED = 'cascaded_documents_open_in_new_tab_clicked',
  /**
   * The query describes a cascade we deliberately don't support,
   * so the experience was withheld from the user.
   */
  UNSUPPORTED_QUERY = 'cascaded_documents_unsupported_query',
  /**
   * The values an aggregate displayed for a row did not constrain the documents fetched for it,
   * so those documents are not narrowed to what the row displayed.
   */
  AGGREGATE_FILTER_SKIPPED = 'cascaded_documents_aggregate_filter_skipped',
}

export const TRACKED_CASCADE_EXCLUSION_REASONS = new Set<ESQLStatsQueryMetaExclusionReason>([
  'timeseries_multiple_stats',
  'fork_command',
]);

export enum CascadeEventDataKeys {
  CASCADE_EVENT_NAME = 'eventName',
  TAB_ID = 'tabId',
  NODE_ID = 'nodeId',
  EXCLUSION_REASON = 'exclusionReason',
  AGGREGATE_VALUE_COUNT = 'aggregateValueCount',
  AGGREGATE_SKIP_REASON = 'aggregateSkipReason',
}

export interface CascadeEBTEvent {
  [CascadeEventDataKeys.CASCADE_EVENT_NAME]: CascadeEventName;
  [CascadeEventDataKeys.TAB_ID]: string;
  [CascadeEventDataKeys.NODE_ID]?: string;
  [CascadeEventDataKeys.EXCLUSION_REASON]?: ESQLStatsQueryMetaExclusionReason;
  [CascadeEventDataKeys.AGGREGATE_VALUE_COUNT]?: number;
  [CascadeEventDataKeys.AGGREGATE_SKIP_REASON]?: SkippedAggregateFilterReason;
}

export const cascadeEventType: EventTypeOpts<Record<string, unknown>> = {
  eventType: CASCADE_EVENT_TYPE,
  schema: {
    [CascadeEventDataKeys.CASCADE_EVENT_NAME]: {
      type: 'keyword',
      _meta: {
        description: 'The cascade action that occurred',
        optional: false,
      },
    },
    [CascadeEventDataKeys.TAB_ID]: {
      type: 'keyword',
      _meta: {
        description: 'The ID of the tab where the cascade interaction occurred',
        optional: false,
      },
    },
    [CascadeEventDataKeys.NODE_ID]: {
      type: 'keyword',
      _meta: {
        description: 'The ID of the node that was expanded',
        optional: true,
      },
    },
    [CascadeEventDataKeys.EXCLUSION_REASON]: {
      type: 'keyword',
      _meta: {
        description:
          'Why the cascade experience was withheld for the query, reported with the "cascaded_documents_unsupported_query" event',
        optional: true,
      },
    },
    [CascadeEventDataKeys.AGGREGATE_VALUE_COUNT]: {
      type: 'long',
      _meta: {
        description:
          'How many distinct values an aggregate displayed when those values did not constrain the documents, reported with the "cascaded_documents_aggregate_filter_skipped" event',
        optional: true,
      },
    },
    [CascadeEventDataKeys.AGGREGATE_SKIP_REASON]: {
      type: 'keyword',
      _meta: {
        description:
          'Why the values an aggregate displayed did not constrain the documents, reported with the "cascaded_documents_aggregate_filter_skipped" event',
        optional: true,
      },
    },
  },
};
