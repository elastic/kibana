/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { v4 as uuidv4 } from 'uuid';
import type { DataViewsContract, DataView } from '@kbn/data-views-plugin/public';
import type { Vis, VisTypeDefinition } from '@kbn/visualizations-plugin/public';
import { VIS_EVENT_TO_TRIGGER, VisGroups } from '@kbn/visualizations-plugin/public';
import { RequestAdapter } from '@kbn/inspector-plugin/public';
import type { VisParams } from '@kbn/visualizations-common';
import { TSVB_EDITOR_NAME } from './application/editor_controller';
import { PANEL_TYPES, TOOLTIP_MODES } from '../common/enums';
import {
  extractIndexPatternValues,
  isStringTypeIndexPattern,
} from '../common/index_patterns_utils';
import { TSVB_DEFAULT_COLOR, VIS_TYPE } from '../common/constants';
import { toExpressionAst } from './to_ast';
import { getDataViewsStart } from './services';
import type { TimeseriesVisDefaultParams, TimeseriesVisParams } from './types';
import type { IndexPatternValue, Panel } from '../common/types';

export const withReplacedIds = (
  vis: Vis<TimeseriesVisParams | TimeseriesVisDefaultParams>
): Vis<TimeseriesVisParams> => {
  const doReplace = (
    obj: Partial<{
      id: string | (() => string);
    }>
  ) => {
    if (typeof obj?.id === 'function') {
      obj.id = obj.id();
    }
  };

  doReplace(vis.params);

  vis.params.series?.forEach((series) => {
    doReplace(series);
    series.metrics?.forEach((metric) => doReplace(metric));
  });

  return vis;
};

async function withDefaultIndexPattern(
  vis: Vis<TimeseriesVisParams | TimeseriesVisDefaultParams>
): Promise<Vis<TimeseriesVisParams>> {
  if (vis.params.index_pattern) return vis;
  const dataViews = getDataViewsStart();

  const defaultIndex = await dataViews.getDefaultDataView();
  if (!defaultIndex || !defaultIndex.id) return vis;
  vis.params.index_pattern = {
    id: defaultIndex.id,
  };
  return vis;
}

async function resolveIndexPattern(
  indexPatternValue: IndexPatternValue,
  indexPatterns: DataViewsContract
) {
  if (!indexPatternValue) return;
  if (isStringTypeIndexPattern(indexPatternValue)) {
    return await indexPatterns.find(indexPatternValue, 1);
  }

  if (indexPatternValue.id) {
    return [await indexPatterns.get(indexPatternValue.id)];
  }
}

async function getUsedIndexPatterns(params: VisParams): Promise<DataView[]> {
  const dataViews = getDataViewsStart();

  // only look up the default when some panel/series/annotation actually falls back to it
  const probeId = '__default_probe__';
  const needsDefault = extractIndexPatternValues(params as Panel, probeId).some(
    (value) => typeof value === 'object' && value?.id === probeId
  );
  const defaultIndex = needsDefault ? await dataViews.getDefaultDataView() : null;
  const resolvedIndexPatterns: DataView[] = [];
  const indexPatternValues = extractIndexPatternValues(params as Panel, defaultIndex?.id);
  (
    await Promise.all(
      indexPatternValues.map((indexPatternValue) =>
        resolveIndexPattern(indexPatternValue, dataViews)
      )
    )
  ).forEach((patterns) => patterns && resolvedIndexPatterns.push(...patterns));
  return resolvedIndexPatterns;
}

export const TSVB_ICON = 'productTSVB';
export const TSVB_TITLE = i18n.translate('visTypeTimeseries.kbnVisTypes.metricsTitle', {
  defaultMessage: 'TSVB',
});
export const TSVB_DESCRIPTION = i18n.translate('visTypeTimeseries.kbnVisTypes.metricsDescription', {
  defaultMessage: 'Create visualizations using time series data.',
});

export const metricsVisDefinition: VisTypeDefinition<
  TimeseriesVisParams | TimeseriesVisDefaultParams
> = {
  name: VIS_TYPE,
  title: TSVB_TITLE,
  description: TSVB_DESCRIPTION,
  icon: TSVB_ICON,
  group: VisGroups.LEGACY,
  order: 10,
  visConfig: {
    defaults: {
      id: () => uuidv4(),
      type: PANEL_TYPES.TIMESERIES,
      series: [
        {
          id: () => uuidv4(),
          color: TSVB_DEFAULT_COLOR,
          split_mode: 'everything',
          palette: {
            type: 'palette',
            name: 'default',
          },
          metrics: [
            {
              id: () => uuidv4(),
              type: 'count',
            },
          ],
          separate_axis: 0,
          axis_position: 'right',
          formatter: 'default',
          chart_type: 'line',
          line_width: 1,
          point_size: 1,
          fill: 0.5,
          stacked: 'none',
          override_index_pattern: 0,
          series_drop_last_bucket: 0,
        },
      ],
      time_field: '',
      index_pattern: '',
      use_kibana_indexes: true,
      interval: '',
      axis_position: 'left',
      axis_formatter: 'number',
      axis_scale: 'normal',
      show_legend: 1,
      truncate_legend: 1,
      max_lines_legend: 1,
      show_grid: 1,
      tooltip_mode: TOOLTIP_MODES.SHOW_ALL,
      drop_last_bucket: 0,
    },
  },
  setup: (vis) => withDefaultIndexPattern(withReplacedIds(vis)),
  editorConfig: {
    editor: TSVB_EDITOR_NAME,
  },
  options: {
    showFilterBar: true,
    showIndexSelection: false,
  },
  toExpressionAst,
  getSupportedTriggers: (params?: VisParams) => {
    if (params?.type === PANEL_TYPES.TIMESERIES) {
      return [VIS_EVENT_TO_TRIGGER.filter, VIS_EVENT_TO_TRIGGER.brush];
    }
    return [];
  },
  getExpressionVariables: async (vis, timeFilter) => {
    const { convertTSVBtoLensConfiguration } = await import('./convert_to_lens');
    return {
      canNavigateToLens: Boolean(
        vis?.params
          ? await convertTSVBtoLensConfiguration(vis, timeFilter?.getAbsoluteTime())
          : null
      ),
    };
  },
  navigateToLens: async (vis, timeFilter) => {
    const { convertTSVBtoLensConfiguration } = await import('./convert_to_lens');
    return vis?.params
      ? await convertTSVBtoLensConfiguration(vis, timeFilter?.getAbsoluteTime())
      : null;
  },
  inspectorAdapters: () => ({
    requests: new RequestAdapter(),
  }),
  requiresSearch: true,
  getUsedIndexPattern: getUsedIndexPatterns,
};
