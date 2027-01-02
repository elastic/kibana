/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SavedObjectReference } from '@kbn/core/server';
import {
  isQueryAnnotationConfig,
  isRangeAnnotationConfig,
  isEsqlAnnotationConfig,
} from '@kbn/event-annotation-common';
import type {
  EsqlEventAnnotationConfig,
  PointInTimeEventAnnotationConfig,
  PointStyleProps,
  RangeEventAnnotationConfig,
} from '@kbn/event-annotation-common';
import type {
  FormBasedLayer,
  SeriesType,
  StaticValueIndexPatternColumn,
  TextBasedLayer,
  XYAnnotationLayerConfig,
  XYByValueAnnotationLayerConfig,
  XYDataLayerConfig,
  XYPersistedAnnotationLayerConfig,
  XYReferenceLineLayerConfig,
  YConfig,
} from '@kbn/lens-common';
import {
  isPersistedByReferenceAnnotationsLayer,
  isPersistedLinkedByValueAnnotationsLayer,
  isRuntimeByReferenceAnnotationsLayer,
} from '@kbn/lens-common';
import { DataViewNotFoundError } from '../../../errors';
import type {
  AnnotationLayerByValueType,
  AnnotationLayerType,
  DataLayerType,
  DataLayerTypeESQL,
  DataLayerTypeNoESQL,
  ReferenceLineLayerType,
  ReferenceLineLayerTypeESQL,
  ReferenceLineLayerTypeNoESQL,
} from '../../../schema/charts/xy';
import { LENS_IGNORE_GLOBAL_FILTERS_DEFAULT_VALUE } from '../../../schema/constants';
import type { DataSourceTypeNoESQL } from '../../../schema/data_source';
import type { LensApiStaticValueOperation } from '../../../schema/metric_ops';
import { isEsqlTableTypeDataSource } from '../../../utils';
import {
  AUTO_COLOR,
  fromColorMappingLensStateToAPI,
  fromStaticColorLensStateToAPI,
} from '../../coloring';
import { DEFAULT_REFERENCE_LINE_AXIS, getDefaultBreakdownColorMapping } from './defaults';
import { getValueApiColumn } from '../../columns/esql_column';
import { toApiFilterLanguage } from '../../columns/filter';
import {
  isAPIColumnOfBucketType,
  isAPIColumnOfReferenceType,
  isAPIColumnOfType,
} from '../../columns/utils';
import {
  buildDataSourceState,
  buildDataViewDataSource,
  generateApiLayer,
  getXYAnnotationLayerReferenceName,
  isFormBasedLayer,
  isTextBasedLayer,
  nonNullable,
  operationFromColumn,
  resolveDataViewId,
} from '../../utils';
import { stripUndefined } from '../utils';
import { getYAccessorAxisModeMap, type ResolveAxisId } from './chart';
import { getAnnotationIconAPIName } from './helpers';

function convertDataLayerToAPI(
  visualization: XYDataLayerConfig,
  layer: Omit<FormBasedLayer, 'indexPatternId'>,
  resolveAxisId: ResolveAxisId
): Omit<DataLayerTypeNoESQL, 'type' | 'data_source'>;
function convertDataLayerToAPI(
  visualization: XYDataLayerConfig,
  layer: TextBasedLayer,
  resolveAxisId: ResolveAxisId
): Omit<DataLayerTypeESQL, 'type' | 'data_source'>;
function convertDataLayerToAPI(
  visualization: XYDataLayerConfig,
  layer: Omit<FormBasedLayer, 'indexPatternId'> | TextBasedLayer,
  resolveAxisId: ResolveAxisId
):
  | Omit<DataLayerTypeNoESQL, 'type' | 'data_source'>
  | Omit<DataLayerTypeESQL, 'type' | 'data_source'> {
  const yConfigMap = new Map(visualization.yConfig?.map((y) => [y.forAccessor, y]));
  const yAccessorModesMap = getYAccessorAxisModeMap(visualization, (accessor) => accessor);
  const defaultColorMapping = getDefaultBreakdownColorMapping(visualization.seriesType);
  // The runtime ignores the static Y color while the breakdown is active (not collapsed), and the
  // breakdown color mapping while it is collapsed.
  const hasActiveBreakdown =
    (visualization.splitAccessors?.length ?? 0) > 0 && !visualization.collapseFn;

  if (isFormBasedLayer(layer)) {
    const x = visualization.xAccessor
      ? operationFromColumn(visualization.xAccessor, layer)
      : undefined;

    if (x && !isAPIColumnOfBucketType(x)) {
      throw new Error('X axis must be a bucket operation');
    }

    // eslint-disable-next-line @kbn/compat/typescript-naming-convention
    const breakdown_by =
      visualization.splitAccessors && visualization.splitAccessors.length > 0
        ? operationFromColumn(visualization.splitAccessors[0], layer) // TODO temp fix for this PR until XY API will be upgraded to support multiple splits
        : undefined;

    if (breakdown_by && !isAPIColumnOfBucketType(breakdown_by)) {
      throw new Error('Breakdown by axis must be a bucket operation');
    }

    const y =
      visualization.accessors
        ?.map((accessor) => {
          const apiOperation = operationFromColumn(accessor, layer);
          if (
            !apiOperation ||
            isAPIColumnOfBucketType(apiOperation) ||
            isAPIColumnOfType<LensApiStaticValueOperation>('static_value', apiOperation)
          ) {
            return undefined;
          }
          const yConfig = yConfigMap.get(accessor);

          const onAxis = resolveAxisId(yAccessorModesMap.get(accessor) ?? 'left');
          return {
            ...apiOperation,
            ...(hasActiveBreakdown
              ? {}
              : { color: fromStaticColorLensStateToAPI(yConfig?.color) ?? AUTO_COLOR }),
            axis: onAxis,
          };
        })
        .filter(nonNullable) ?? [];
    // eslint-disable-next-line @kbn/compat/typescript-naming-convention
    const aggregate_first =
      visualization.splitAccessors &&
      visualization.splitAccessors.length > 0 &&
      visualization.xAccessor &&
      layer.columnOrder[0] === visualization.splitAccessors[0]; // TODO temp fix for this PR until XY API will be upgraded to support multiple splits

    const color =
      fromColorMappingLensStateToAPI(visualization.colorMapping, visualization.palette) ??
      defaultColorMapping;
    return {
      ...generateApiLayer(layer),
      ...(x ? { x } : {}),
      y,
      ...(breakdown_by
        ? {
            breakdown_by: {
              ...breakdown_by,
              ...(visualization.collapseFn ? { collapse_by: visualization.collapseFn } : {}),
              ...(aggregate_first ? { aggregate_first: true } : {}),
              ...(hasActiveBreakdown ? { color } : {}),
            },
          }
        : {}),
    };
  }

  const x = visualization.xAccessor ? getValueApiColumn(visualization.xAccessor, layer) : undefined;
  // eslint-disable-next-line @kbn/compat/typescript-naming-convention
  const breakdown_by =
    visualization.splitAccessors && visualization.splitAccessors.length > 0
      ? getValueApiColumn(visualization.splitAccessors[0], layer) // TODO temp fix for this PR until XY API will be upgraded to support multiple splits
      : undefined;
  const y = visualization.accessors?.map((accessor) => {
    const { color: yColor } = yConfigMap.get(accessor) || {};
    const axis = resolveAxisId(yAccessorModesMap.get(accessor) ?? 'left');
    return {
      ...getValueApiColumn(accessor, layer),
      ...(hasActiveBreakdown ? {} : { color: fromStaticColorLensStateToAPI(yColor) ?? AUTO_COLOR }),
      axis,
    };
  });

  const color =
    fromColorMappingLensStateToAPI(visualization.colorMapping, visualization.palette) ??
    defaultColorMapping;
  return {
    ...generateApiLayer(layer),
    ...(x ? { x } : {}),
    y: y || [],
    ...(breakdown_by
      ? {
          breakdown_by: {
            ...breakdown_by,
            ...(hasActiveBreakdown ? { color } : {}),
            ...(visualization.collapseFn ? { collapse_by: visualization.collapseFn } : {}),
          },
        }
      : {}),
  };
}

const seriesTypeFromStateToAPIMap: Record<SeriesType, DataLayerType['type']> = {
  bar: 'bar',
  bar_stacked: 'bar_stacked',
  bar_percentage_stacked: 'bar_percentage',
  bar_horizontal: 'bar_horizontal',
  bar_horizontal_stacked: 'bar_horizontal_stacked',
  bar_horizontal_percentage_stacked: 'bar_horizontal_percentage',
  line: 'line',
  area: 'area',
  area_stacked: 'area_stacked',
  area_percentage_stacked: 'area_percentage',
};

function convertSeriesTypeToAPIFormat(seriesType: SeriesType): DataLayerType['type'] {
  return seriesTypeFromStateToAPIMap[seriesType];
}

export function buildAPIDataLayer(
  visualization: XYDataLayerConfig,
  layer: Omit<FormBasedLayer, 'indexPatternId'> | TextBasedLayer,
  adHocDataViews: Record<string, unknown>,
  references: SavedObjectReference[],
  adhocReferences: SavedObjectReference[] | undefined,
  resolveAxisId: ResolveAxisId
): DataLayerType {
  const type = convertSeriesTypeToAPIFormat(visualization.seriesType);
  if (isTextBasedLayer(layer)) {
    const dataSource = buildDataSourceState(
      layer,
      visualization.layerId,
      adHocDataViews,
      references,
      adhocReferences
    );
    const baseLayer = convertDataLayerToAPI(visualization, layer, resolveAxisId);
    if (isEsqlTableTypeDataSource(dataSource)) {
      return {
        type,
        data_source: dataSource,
        ...baseLayer,
      };
    }
    // this should be a never as schema should ensure this scenario never happens
    throw new Error('Text based layers can only be used with ESQL or Table datasets');
  }
  const dataSource = buildDataSourceState(
    layer,
    visualization.layerId,
    adHocDataViews,
    references,
    adhocReferences
  );

  if (isEsqlTableTypeDataSource(dataSource)) {
    // this should be a never as schema should ensure this scenario never happens
    throw new Error('Form based layers cannot be used with ESQL or Table datasets');
  }
  const baseLayer = convertDataLayerToAPI(visualization, layer, resolveAxisId);

  return {
    type,
    data_source: dataSource,
    ...baseLayer,
  };
}

type ReferenceLineDef = ReferenceLineLayerType['thresholds'][number];

function convertReferenceLinesDecorationsToAPIFormat(
  yConfig: Omit<YConfig, 'forAccessor'>,
  resolveAxisId: ResolveAxisId
): Pick<
  ReferenceLineDef,
  'color' | 'stroke_dash' | 'stroke_width' | 'icon' | 'position' | 'fill' | 'axis' | 'text'
> {
  const resolvedOnAxis = (): ReferenceLineDef['axis'] => {
    if (!yConfig.axisMode || yConfig.axisMode === 'auto') return DEFAULT_REFERENCE_LINE_AXIS;
    if (yConfig.axisMode === 'bottom') return 'x';
    return resolveAxisId(yConfig.axisMode);
  };
  return stripUndefined({
    color: fromStaticColorLensStateToAPI(yConfig.color) ?? AUTO_COLOR,
    stroke_dash: yConfig.lineStyle,
    stroke_width: yConfig.lineWidth,
    icon: getAnnotationIconAPIName(yConfig.icon),
    position: yConfig.iconPosition,
    fill: yConfig.fill && yConfig.fill !== 'none' ? yConfig.fill : undefined,
    axis: resolvedOnAxis(),
    text: yConfig.textVisibility != null ? { visible: yConfig.textVisibility } : undefined,
  });
}

function convertReferenceLineLayerToAPI(
  visualization: XYReferenceLineLayerConfig,
  layer: Omit<FormBasedLayer, 'indexPatternId'>,
  resolveAxisId: ResolveAxisId
): Omit<ReferenceLineLayerTypeNoESQL, 'type' | 'data_source'> | undefined;
function convertReferenceLineLayerToAPI(
  visualization: XYReferenceLineLayerConfig,
  layer: TextBasedLayer,
  resolveAxisId: ResolveAxisId
): Omit<ReferenceLineLayerTypeESQL, 'type' | 'data_source'> | undefined;
function convertReferenceLineLayerToAPI(
  visualization: XYReferenceLineLayerConfig,
  layer: Omit<FormBasedLayer, 'indexPatternId'> | TextBasedLayer,
  resolveAxisId: ResolveAxisId
): Omit<ReferenceLineLayerType, 'type' | 'data_source'> | undefined {
  const yConfigMap = new Map(visualization.yConfig?.map((y) => [y.forAccessor, y]));
  const thresholds = (visualization.accessors
    ?.map((accessor): ReferenceLineDef | undefined => {
      const { forAccessor, ...yConfigRest } = yConfigMap.get(accessor) || {};
      const decorationConfig = convertReferenceLinesDecorationsToAPIFormat(
        yConfigRest,
        resolveAxisId
      );

      // this is very annoying as TS cannot seem to narrow the type correctly here
      // if we move this check outside the loop
      if (isFormBasedLayer(layer)) {
        const column = layer.columns[accessor];
        if (column?.operationType === 'static_value') {
          // Check before numeric conversion turns a blank input into zero.
          const value = (column as StaticValueIndexPatternColumn).params?.value;
          if (value == null || String(value).trim() === '') {
            return undefined;
          }
        }
        const op = operationFromColumn(accessor, layer);
        if (op == null || isAPIColumnOfBucketType(op) || isAPIColumnOfReferenceType(op)) {
          return undefined;
        }
        return {
          ...op,
          ...decorationConfig,
        };
      }
      const op = getValueApiColumn(accessor, layer);
      if (!op) {
        return undefined;
      }
      return {
        ...op,
        ...decorationConfig,
      };
    })
    .filter(nonNullable) ?? []) satisfies ReferenceLineDef[];

  if (thresholds.length === 0) {
    return undefined;
  }

  return {
    ...generateApiLayer(layer),
    // cannot really workout why satisfies works above and not here
    thresholds: thresholds as ReferenceLineLayerType['thresholds'],
  };
}

export function buildAPIReferenceLinesLayer(
  visualization: XYReferenceLineLayerConfig,
  layer: Omit<FormBasedLayer, 'indexPatternId'> | TextBasedLayer,
  adHocDataViews: Record<string, unknown>,
  resolveAxisId: ResolveAxisId,
  references: SavedObjectReference[],
  adhocReferences?: SavedObjectReference[]
): ReferenceLineLayerType | undefined {
  if (!visualization.accessors?.length) {
    return undefined;
  }

  const dataSource = buildDataSourceState(
    layer,
    visualization.layerId,
    adHocDataViews,
    references,
    adhocReferences
  );
  if (isTextBasedLayer(layer)) {
    if (isEsqlTableTypeDataSource(dataSource)) {
      const converted = convertReferenceLineLayerToAPI(visualization, layer, resolveAxisId);
      if (!converted) {
        return undefined;
      }
      return {
        type: 'reference_lines',
        data_source: dataSource,
        ...converted,
      };
    }
    throw new Error('Text based layers can only be used with ESQL or Table datasets');
  }
  if (isEsqlTableTypeDataSource(dataSource)) {
    throw new Error('Form based layers cannot be used with ESQL or Table datasets');
  }
  const converted = convertReferenceLineLayerToAPI(visualization, layer, resolveAxisId);
  if (!converted) {
    return undefined;
  }
  return {
    type: 'reference_lines',
    data_source: dataSource,
    ...converted,
  };
}

const toApiAnnotationAppearance = (annotation: Pick<PointStyleProps, 'color' | 'isHidden'>) => ({
  color: fromStaticColorLensStateToAPI(annotation.color) ?? AUTO_COLOR,
  ...(annotation.isHidden != null ? { visible: !annotation.isHidden } : {}),
});

const toApiIconAndLine = (
  annotation: Pick<PointStyleProps, 'icon' | 'lineWidth' | 'lineStyle'>
) => ({
  ...(annotation.icon ? { icon: getAnnotationIconAPIName(annotation.icon) } : {}),
  // lineWidth isn't allowed to be zero, so the truthy check is valid here
  ...(annotation.lineWidth || annotation.lineStyle
    ? {
        line: {
          stroke_width: annotation.lineWidth ? annotation.lineWidth : 1,
          stroke_dash: annotation.lineStyle ? annotation.lineStyle : 'solid',
        },
      }
    : {}),
});

function buildAPIEsqlAnnotation(
  annotation: EsqlEventAnnotationConfig
): Extract<AnnotationLayerByValueType['events'][number], { type: 'esql' }> {
  const common = {
    type: 'esql' as const,
    data_source: { type: 'esql' as const, query: annotation.query.esql },
    time_column: annotation.timeColumn,
    ...(annotation.timeField ? { time_field: annotation.timeField } : {}),
    ...(annotation.extraColumns?.length ? { extra_columns: annotation.extraColumns } : {}),
    ...(annotation.label ? { label: annotation.label } : {}),
    ...toApiAnnotationAppearance(annotation),
  };
  if ('endTimeColumn' in annotation) {
    return {
      ...common,
      end_time_column: annotation.endTimeColumn,
      fill: annotation.outside ? 'outside' : 'inside',
      ...(annotation.textColumn ? { text: { column: annotation.textColumn } } : {}),
    };
  }
  return {
    ...common,
    ...(annotation.textVisibility != null || annotation.textColumn
      ? {
          text: {
            visible: Boolean(annotation.textVisibility),
            ...(annotation.textColumn ? { column: annotation.textColumn } : {}),
          },
        }
      : {}),
    ...toApiIconAndLine(annotation),
  };
}

function getTextConfigurationForQueryAnnotation(
  annotation: XYByValueAnnotationLayerConfig['annotations'][number]
): Pick<
  Extract<AnnotationLayerByValueType['events'][number], { type: 'query' }>,
  'text' | 'label'
> {
  const textConfig = {
    ...('label' in annotation && annotation.label ? { label: annotation.label } : {}),
  };
  if ('textVisibility' in annotation && annotation.textVisibility != null) {
    if ('textField' in annotation && annotation.textField) {
      return {
        ...textConfig,
        text: {
          visible: annotation.textVisibility,
          field: annotation.textField,
        },
      };
    }
    return {
      ...textConfig,
      text: { visible: annotation.textVisibility },
    };
  }
  return textConfig;
}

export function buildAPIAnnotationsLayer(
  layer: XYPersistedAnnotationLayerConfig | XYAnnotationLayerConfig,
  adHocDataViews: Record<string, unknown>,
  references: SavedObjectReference[],
  adhocReferences?: SavedObjectReference[]
): AnnotationLayerType | undefined {
  if (isRuntimeByReferenceAnnotationsLayer(layer)) {
    return {
      type: 'annotation_group',
      group_id: layer.annotationGroupId,
    };
  }

  if (
    isPersistedByReferenceAnnotationsLayer(layer) ||
    isPersistedLinkedByValueAnnotationsLayer(layer)
  ) {
    const annotationGroupId = references?.find(({ name }) => name === layer.annotationGroupRef)?.id;
    if (!annotationGroupId) {
      throw new Error('XY visualization: library annotation group ID reference is missing');
    }

    return {
      type: 'annotation_group',
      group_id: annotationGroupId,
    };
  }

  if (layer.annotations.length === 0) {
    return undefined;
  }

  // XY annotation layers resolve their data view exactly like data layers, except
  // it is persisted under the `xy-visualization-layer-<layerId>` reference name
  // (in top-level `references` when persisted, in `state.internalReferences` when
  // ad hoc), or carried inline via `indexPatternId` on a runtime by-value layer.
  const inlineDataViewId = 'indexPatternId' in layer ? layer.indexPatternId : undefined;
  const dataViewId = resolveDataViewId(
    references,
    adhocReferences ?? [],
    getXYAnnotationLayerReferenceName(layer.layerId),
    inlineDataViewId
  );

  // Only query annotations actually query an index, so the data view is only
  // meaningful for them. Manual point/range annotations are positioned purely by
  // timestamp and don't need a data view: we omit `data_source` for those layers
  // so the API output isn't polluted with an unused data view, and the data view
  // is re-derived from the chart's data layers when converting back to state.
  const hasQueryAnnotation = layer.annotations.some(isQueryAnnotationConfig);

  if (hasQueryAnnotation && !dataViewId) {
    // A query annotation without a resolvable data view cannot be represented.
    throw new DataViewNotFoundError(layer.layerId);
  }

  const esqlAnnotations = layer.annotations.filter(isEsqlAnnotationConfig);
  const otherAnnotations = layer.annotations.filter(
    (annotation): annotation is Exclude<typeof annotation, EsqlEventAnnotationConfig> =>
      !isEsqlAnnotationConfig(annotation)
  );

  // ES|QL annotations carry their own query, so their layers use the ES|QL layer schema,
  // which has no data view and no DSL query events.
  if (esqlAnnotations.length > 0) {
    return {
      type: 'annotations',
      ignore_global_filters: layer.ignoreGlobalFilters ?? LENS_IGNORE_GLOBAL_FILTERS_DEFAULT_VALUE,
      events: layer.annotations.map((annotation) => {
        if (isEsqlAnnotationConfig(annotation)) return buildAPIEsqlAnnotation(annotation);
        if (isQueryAnnotationConfig(annotation)) {
          throw new Error('ES|QL and DSL query annotations cannot share an annotation layer.');
        }
        return buildAPIManualAnnotation(annotation);
      }),
    };
  }

  const dataSource: DataSourceTypeNoESQL | null =
    !hasQueryAnnotation || !dataViewId ? null : buildDataViewDataSource(dataViewId, adHocDataViews);
  return {
    type: 'annotations',
    ...(dataSource ? { data_source: dataSource } : {}),
    ignore_global_filters: layer.ignoreGlobalFilters ?? LENS_IGNORE_GLOBAL_FILTERS_DEFAULT_VALUE,
    events: otherAnnotations.map((annotation) => {
      if (isQueryAnnotationConfig(annotation)) {
        return {
          type: 'query',
          label: annotation.label,
          query: annotation.filter
            ? {
                language: toApiFilterLanguage(annotation.filter.language),
                // it should never be a non-string here as schema ensures that
                expression:
                  typeof annotation.filter.query === 'string' ? annotation.filter.query : '',
              }
            : { language: 'kql', expression: '' },

          time_field: annotation.timeField!,
          ...(annotation.extraFields ? { extra_fields: annotation.extraFields } : {}),
          ...toApiAnnotationAppearance(annotation),
          ...getTextConfigurationForQueryAnnotation(annotation),
          ...toApiIconAndLine(annotation),
        };
      }
      return buildAPIManualAnnotation(annotation);
    }),
  };
}

function buildAPIManualAnnotation(
  annotation: PointInTimeEventAnnotationConfig | RangeEventAnnotationConfig
): Extract<AnnotationLayerByValueType['events'][number], { type: 'point' | 'range' }> {
  if (isRangeAnnotationConfig(annotation)) {
    return {
      type: 'range',
      interval: {
        from: annotation.key.timestamp,
        to: annotation.key.endTimestamp,
      },
      ...toApiAnnotationAppearance(annotation),
      fill: annotation.outside ? 'outside' : 'inside',
      ...(annotation.label ? { label: annotation.label } : {}),
    };
  }

  return {
    type: 'point',
    timestamp: annotation.key.timestamp,
    ...toApiAnnotationAppearance(annotation),
    ...(annotation.textVisibility != null
      ? {
          text: { visible: annotation.textVisibility },
        }
      : {}),
    ...(annotation.label ? { label: annotation.label } : {}),
    ...toApiIconAndLine(annotation),
  };
}
