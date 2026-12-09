/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectReference } from '@kbn/core/server';
import type { EsqlEventAnnotationConfig } from '@kbn/event-annotation-common';
import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import { getAnnotationGroupSavedObjectId } from './constants';

/** Attributes of an `event-annotation-group` saved object, as stored. */
export interface AnnotationGroupAttributes {
  title: string;
  description: string;
  ignoreGlobalFilters: boolean;
  annotations: EsqlEventAnnotationConfig[];
  /** Null with no data view reference: ES|QL annotations carry their own query. */
  dataViewSpec: null;
}

export interface AnnotationGroup {
  attributes: AnnotationGroupAttributes;
  references: SavedObjectReference[];
}

const STARTED_AT = 'started_at';
const RECOVERED_AT = 'recovered_at';
const ENDED_AT = 'ended_at';
const REASON = 'reason';
const EXTRA_COLUMNS = ['episode.id', 'episode_state', REASON];

/**
 * The episodes of the space's alerts: each episode's first active event, its recovery, and an end
 * that is the recovery or now while the episode is open. The rule events stream spans every space,
 * so the query carries the space.
 */
export const buildEpisodesQuery = (spaceId: string): string =>
  [
    `FROM ${ALERT_EVENTS_DATA_STREAM}`,
    `| WHERE type == "alert" AND space_id == ${JSON.stringify(spaceId)}`,
    `| STATS ${STARTED_AT} = MIN(@timestamp) WHERE episode.status == "active",` +
      ` ${RECOVERED_AT} = MIN(@timestamp) WHERE episode.status == "inactive",` +
      // The last non-null reason, so a recovered episode keeps the reason of its last breach.
      ` ${REASON} = LAST(${REASON}, @timestamp) WHERE ${REASON} IS NOT NULL BY episode.id, rule.id`,
    `| WHERE ${STARTED_AT} IS NOT NULL`,
    `| EVAL ${ENDED_AT} = COALESCE(${RECOVERED_AT}, NOW()),` +
      ` episode_state = CASE(${RECOVERED_AT} IS NULL, "ongoing", "recovered")`,
  ].join('\n');

/**
 * Three ES|QL annotations over the same query: a shaded range per episode, a marker where it
 * started, and a marker where it ended. They need no data view, so the group works on data view
 * and ES|QL charts alike.
 */
export const buildAnnotationGroup = (spaceId: string): AnnotationGroup => {
  const idPrefix = getAnnotationGroupSavedObjectId(spaceId);
  const query = { esql: buildEpisodesQuery(spaceId) };
  return {
    attributes: {
      title: 'Alerting v2 alerts',
      description:
        'Shows each alerting v2 alert episode of this space: a range while it is active, and markers where it started and ended. Managed by the alerting v2 annotation group task: edits are overwritten.',
      // Dashboard filters and queries target the chart's data, not the rule events stream.
      ignoreGlobalFilters: true,
      annotations: [
        {
          id: `${idPrefix}-episode`,
          type: 'esql',
          key: { type: 'range' },
          label: 'Alert episode',
          query,
          timeColumn: STARTED_AT,
          endTimeColumn: ENDED_AT,
          textColumn: 'rule.id',
          extraColumns: EXTRA_COLUMNS,
          color: '#BD271E1A',
          outside: false,
        },
        {
          id: `${idPrefix}-started`,
          type: 'esql',
          key: { type: 'point_in_time' },
          label: 'Alert episode started',
          query,
          timeColumn: STARTED_AT,
          textColumn: 'rule.id',
          extraColumns: EXTRA_COLUMNS,
          icon: 'alert',
          color: '#BD271E',
          textVisibility: false,
        },
        {
          // Open episodes have no recovery yet; rows without one are not drawn
          id: `${idPrefix}-ended`,
          type: 'esql',
          key: { type: 'point_in_time' },
          label: 'Alert episode ended',
          query,
          timeColumn: RECOVERED_AT,
          textColumn: 'rule.id',
          extraColumns: EXTRA_COLUMNS,
          icon: 'flag',
          color: '#00BFB3',
          textVisibility: false,
        },
      ],
      dataViewSpec: null,
    },
    references: [],
  };
};
