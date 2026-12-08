/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectReference } from '@kbn/core/server';
import type { QueryPointEventAnnotationConfig } from '@kbn/event-annotation-common';
import { getAnnotationGroupSavedObjectId } from './constants';

/** Attributes of an `event-annotation-group` saved object, as stored. */
export interface AnnotationGroupAttributes {
  title: string;
  description: string;
  ignoreGlobalFilters: boolean;
  annotations: QueryPointEventAnnotationConfig[];
  /** Null: the group points at a saved data view through its references. */
  dataViewSpec: null;
}

export interface AnnotationGroup {
  attributes: AnnotationGroupAttributes;
  references: SavedObjectReference[];
}

/**
 * Library groups only support manual and query annotations. A query annotation is a filter on
 * the group's data view that marks each matching document as a point. This one matches every
 * evaluation of an alert while it is `active`: the first evaluation of an episode cannot be told
 * apart, because `alert.status_count` is only written for the pending and recovering phases.
 * The data view spans every space, so the filter carries the space.
 */
export const buildAlertTriggeredQuery = (spaceId: string): string =>
  `type : "alert" and episode.status : "active" and space_id : ${JSON.stringify(spaceId)}`;

export const buildAnnotationGroup = (spaceId: string, dataViewId: string): AnnotationGroup => ({
  attributes: {
    title: 'Alerting v2 alerts',
    description:
      'Marks when each alerting v2 alert of this space triggers. Managed by the alerting v2 annotation group task: edits are overwritten.',
    // Dashboard filters and queries target the chart's data, not the rule events stream.
    ignoreGlobalFilters: true,
    annotations: [
      {
        id: `${getAnnotationGroupSavedObjectId(spaceId)}-triggered`,
        type: 'query',
        label: 'Alert triggered',
        key: { type: 'point_in_time' },
        filter: {
          type: 'kibana_query',
          language: 'kuery',
          query: buildAlertTriggeredQuery(spaceId),
        },
        timeField: '@timestamp',
        textField: 'rule.id',
        extraFields: ['severity', 'episode.id', 'reason'],
        icon: 'alert',
        color: '#BD271E',
      },
    ],
    dataViewSpec: null,
  },
  references: [
    {
      type: 'index-pattern',
      id: dataViewId,
      name: `event-annotation-group_dataView-ref-${dataViewId}`,
    },
  ],
});
