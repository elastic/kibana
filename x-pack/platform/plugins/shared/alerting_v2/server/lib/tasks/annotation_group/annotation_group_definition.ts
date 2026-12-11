/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectReference } from '@kbn/core/server';
import type { EsqlEventAnnotationConfig } from '@kbn/event-annotation-common';
import {
  EPISODE_ANNOTATIONS,
  // Used by the episode range, turned off below
  // EPISODE_END_COLUMN,
  EPISODE_DISPLAY_EXTRA_COLUMNS,
  EPISODE_RECOVERED_COLUMN,
  EPISODE_START_COLUMN,
  RULE_DISPLAY_COLUMN,
  buildEpisodesDisplayQuery,
  getAlertEpisodesGroupId,
} from '../../../../common/alert_episode_annotations';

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

/**
 * The episode annotations over the space's episodes query.
 * They need no data view, so the group works on data view and ES|QL charts alike.
 */
export const buildAnnotationGroup = (spaceId: string): AnnotationGroup => {
  const idPrefix = getAlertEpisodesGroupId(spaceId);
  const query = { esql: buildEpisodesDisplayQuery({ spaceId }) };
  const extraColumns = [...EPISODE_DISPLAY_EXTRA_COLUMNS];
  // `episode` styles the range, turned off below
  const { started, ended } = EPISODE_ANNOTATIONS;
  return {
    attributes: {
      title: 'Universal Alerts',
      description:
        'Shows each alerting v2 alert episode of this space: markers where it started and ended. Managed by alerting v2, which reinstalls it on start: edits are overwritten.',
      // Dashboard filters and queries target the chart's data, not the rule events stream.
      ignoreGlobalFilters: true,
      annotations: [
        // POC: the shaded range of each episode is turned off for now, markers only. To bring it
        // back, restore this entry, `episode` above and the `EPISODE_END_COLUMN` import.
        // {
        //   id: `${idPrefix}-episode`,
        //   type: 'esql',
        //   key: { type: 'range' },
        //   label: episode.label,
        //   query,
        //   timeColumn: EPISODE_START_COLUMN,
        //   endTimeColumn: EPISODE_END_COLUMN,
        //   textColumn: RULE_DISPLAY_COLUMN,
        //   extraColumns,
        //   color: episode.color,
        //   outside: false,
        //   // The click popover tells the episode's story, so the range needs no hover on top of it
        //   hideTooltip: true,
        // },
        {
          id: `${idPrefix}-started`,
          type: 'esql',
          key: { type: 'point_in_time' },
          label: started.label,
          query,
          timeColumn: EPISODE_START_COLUMN,
          textColumn: RULE_DISPLAY_COLUMN,
          extraColumns,
          icon: started.icon,
          color: started.color,
          textVisibility: false,
        },
        {
          // Open episodes have no recovery yet; rows without one are not drawn
          id: `${idPrefix}-ended`,
          type: 'esql',
          key: { type: 'point_in_time' },
          label: ended.label,
          query,
          timeColumn: EPISODE_RECOVERED_COLUMN,
          textColumn: RULE_DISPLAY_COLUMN,
          extraColumns,
          icon: ended.icon,
          color: ended.color,
          textVisibility: false,
        },
      ],
      dataViewSpec: null,
    },
    references: [],
  };
};
