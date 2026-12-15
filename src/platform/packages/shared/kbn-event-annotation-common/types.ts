/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { $Values } from 'utility-types';
import type { DataViewSpec, KibanaQueryOutput } from '@kbn/data-plugin/common';
import type { UserContentCommonSchema } from '@kbn/content-management-table-list-view-common';
import type { LineStyle } from '@kbn/visualization-ui-components';
import type { AUTO_ANNOTATION_COLOR, AvailableAnnotationIcons } from '.';

export type AvailableAnnotationIcon = $Values<typeof AvailableAnnotationIcons>;

export type PointStyleProps = StyleSharedProps & {
  icon?: AvailableAnnotationIcon;
  lineWidth?: number;
  lineStyle?: LineStyle;
  textVisibility?: boolean;
};

export type PointInTimeEventAnnotationConfig = {
  id: string;
  type: ManualAnnotationType;
  key: {
    type: 'point_in_time';
    timestamp: string;
  };
} & PointStyleProps;

export type Fill = 'inside' | 'outside' | 'none';
export type ManualAnnotationType = 'manual';
export type QueryAnnotationType = 'query';
export type KeyType = 'point_in_time' | 'range';

interface StyleSharedProps {
  label: string;
  color?: string | typeof AUTO_ANNOTATION_COLOR;
  isHidden?: boolean;
}

export type RangeStyleProps = StyleSharedProps & {
  outside?: boolean;
  /** Draws the range without the tooltip that otherwise shows on hover. */
  hideTooltip?: boolean;
};

export type RangeEventAnnotationConfig = {
  type: ManualAnnotationType;
  id: string;
  key: {
    type: 'range';
    timestamp: string;
    endTimestamp: string;
  };
} & RangeStyleProps;

export type StyleProps = PointStyleProps & RangeStyleProps;

export type QueryPointEventAnnotationConfig = {
  id: string;
  type: QueryAnnotationType;
  filter: KibanaQueryOutput;
  timeField?: string;
  textField?: string;
  extraFields?: string[];
  key: {
    type: 'point_in_time';
  };
} & PointStyleProps;

export type EsqlEventAnnotationConfig = {
  id: string;
  type: 'esql';
  query: { esql: string };
  /** Source time field used to apply the chart time range, resolved when the query is submitted. */
  timeField?: string;
  timeColumn: string;
  textColumn?: string;
  extraColumns?: string[];
} & (
  | (PointStyleProps & { key: { type: 'point_in_time' } })
  | (RangeStyleProps & { key: { type: 'range' }; endTimeColumn: string })
);

export type EventAnnotationConfig =
  | PointInTimeEventAnnotationConfig
  | RangeEventAnnotationConfig
  | QueryPointEventAnnotationConfig
  | EsqlEventAnnotationConfig;

export interface EventAnnotationGroupConfig {
  annotations: EventAnnotationConfig[];
  /**
   * The data view query annotations run against. A group with no query annotations (only static and
   * ES|QL ones) may have none, which lets it be used on ES|QL charts.
   */
  indexPatternId?: string;
  ignoreGlobalFilters: boolean;
  title: string;
  description: string;
  tags: string[];
  dataViewSpec?: DataViewSpec;
  /** Set on groups that Kibana creates and keeps up to date: they are shown read-only. */
  managed?: boolean;
}

export type EventAnnotationGroupContent = UserContentCommonSchema & {
  attributes: { indexPatternId?: string; dataViewSpec?: DataViewSpec };
};
