/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Builders for the panels of the bundled `[Elastic Security]` dashboards, in the stored saved
 * object format. Every chart is a by-value Lens panel backed by an ES|QL query, so the dashboards
 * need no data view and resolve their index patterns per space at install time.
 */

export interface PanelGrid {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface EsqlColumn {
  /** Name of the column in the ES|QL result. */
  field: string;
  type: 'number' | 'string' | 'date';
  label?: string;
}

interface EsqlPanelBase {
  /** Stable panel id, unique within the dashboard. */
  id: string;
  title: string;
  description?: string;
  grid: PanelGrid;
  /** Index pattern of the `FROM` command. May contain install-time placeholders. */
  index: string;
  /** Processing commands appended after `FROM <index>`, one per line. */
  commands: readonly string[];
  /** Overrides the dashboard time range for this panel. */
  timeRange?: { from: string; to: string };
  /**
   * Treats fields that no matched index maps as `null`, instead of failing the query. Set it on
   * panels over user-configured index patterns, which may not map every field the query uses.
   */
  nullifyUnmappedFields?: boolean;
}

const LAYER_ID = 'layer_0';

const DEFAULT_COLOR_MAPPING = {
  colorMode: { type: 'categorical' },
  paletteId: 'default',
  assignments: [],
  specialAssignments: [{ rules: [{ type: 'other' }], color: { type: 'loop' }, touched: false }],
};

const columnId = (column: EsqlColumn): string =>
  `col_${column.field.replace(/[^a-zA-Z0-9]/g, '_')}`;

const toLensColumn = (column: EsqlColumn) => ({
  columnId: columnId(column),
  fieldName: column.field,
  ...(column.label ? { label: column.label, customLabel: true } : {}),
  meta: { type: column.type },
});

const buildEsqlPanel = (
  panel: EsqlPanelBase,
  visualizationType: string,
  columns: readonly EsqlColumn[],
  visualization: object
) => {
  const { id, title, description, grid, index, commands, timeRange, nullifyUnmappedFields } = panel;
  const adHocDataViewId = `${id}-esql`;
  const esql = `${nullifyUnmappedFields ? 'SET unmapped_fields="nullify";\n' : ''}${[
    `FROM ${index}`,
    ...commands,
  ].join('\n| ')}`;

  return {
    type: 'vis',
    panelIndex: id,
    gridData: { ...grid, i: id },
    embeddableConfig: {
      title,
      ...(description ? { description } : {}),
      ...(timeRange ? { timeRange } : {}),
      attributes: {
        visualizationType,
        title: '',
        references: [],
        state: {
          datasourceStates: {
            textBased: {
              layers: {
                [LAYER_ID]: {
                  index: adHocDataViewId,
                  query: { esql },
                  timeField: '@timestamp',
                  columns: columns.map(toLensColumn),
                  ignoreGlobalFilters: false,
                },
              },
            },
          },
          internalReferences: [
            {
              type: 'index-pattern',
              id: adHocDataViewId,
              name: `indexpattern-datasource-layer-${LAYER_ID}`,
            },
          ],
          visualization,
          adHocDataViews: {
            [adHocDataViewId]: {
              id: adHocDataViewId,
              title: index,
              name: index,
              timeFieldName: '@timestamp',
              sourceFilters: [],
              fieldFormats: {},
              runtimeFieldMap: {},
              fieldAttrs: {},
              allowNoIndex: true,
              allowHidden: true,
              type: 'esql',
            },
          },
          filters: [],
          query: { esql },
        },
      },
    },
  };
};

/** A donut or pie chart: one metric split by one group. */
export const esqlPartitionPanel = ({
  metric,
  groupBy,
  shape = 'donut',
  ...panel
}: EsqlPanelBase & {
  metric: EsqlColumn;
  groupBy: EsqlColumn;
  shape?: 'donut' | 'pie';
}) =>
  buildEsqlPanel(panel, 'lnsPie', [metric, groupBy], {
    shape,
    layers: [
      {
        layerId: LAYER_ID,
        layerType: 'data',
        metrics: [columnId(metric)],
        primaryGroups: [columnId(groupBy)],
        allowMultipleMetrics: false,
        numberDisplay: 'value',
        categoryDisplay: 'default',
        legendDisplay: 'show',
        legendSize: 'medium',
        truncateLegend: false,
        collapseFns: {},
        colorMapping: DEFAULT_COLOR_MAPPING,
      },
    ],
  });

/** A data table showing every column of the ES|QL result, in order. */
export const esqlTablePanel = ({
  columns,
  ...panel
}: EsqlPanelBase & {
  columns: readonly EsqlColumn[];
}) =>
  buildEsqlPanel(panel, 'lnsDatatable', columns, {
    layerId: LAYER_ID,
    layerType: 'data',
    columns: columns.map((column) => ({ columnId: columnId(column) })),
  });

/** A vertical bar chart over time, optionally stacked by a breakdown column. */
export const esqlBarPanel = ({
  x,
  y,
  breakdown,
  ...panel
}: EsqlPanelBase & {
  x: EsqlColumn;
  y: EsqlColumn;
  breakdown?: EsqlColumn;
}) =>
  buildEsqlPanel(panel, 'lnsXY', breakdown ? [x, y, breakdown] : [x, y], {
    preferredSeriesType: 'bar_stacked',
    legend: { isVisible: true, showSingleSeries: true, position: 'right', layout: 'list' },
    valueLabels: 'hide',
    axisTitlesVisibilitySettings: { x: false, yLeft: false, yRight: true },
    layers: [
      {
        layerId: LAYER_ID,
        layerType: 'data',
        seriesType: 'bar_stacked',
        xAccessor: columnId(x),
        accessors: [columnId(y)],
        ...(breakdown ? { splitAccessors: [columnId(breakdown)] } : {}),
        colorMapping: DEFAULT_COLOR_MAPPING,
      },
    ],
  });

/** A markdown text panel. */
export const markdownPanel = ({
  id,
  grid,
  content,
}: {
  id: string;
  grid: PanelGrid;
  content: string;
}) => ({
  type: 'markdown',
  panelIndex: id,
  gridData: { ...grid, i: id },
  embeddableConfig: {
    content,
    settings: { open_links_in_new_tab: false },
  },
});

/** Condition that matches only the time range selected on the dashboard. */
export const TIME_RANGE_CONDITION = 'WHERE @timestamp >= ?_tstart AND @timestamp < ?_tend';
