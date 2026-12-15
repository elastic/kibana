/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useRef } from 'react';
import { i18n } from '@kbn/i18n';
import { useEuiTheme } from '@elastic/eui';
import { IconChartBarReferenceLine, IconChartBarAnnotations } from '@kbn/chart-icons';
import type {
  AnnotationGroupParams,
  LensAnnotationGroupExtension,
  VisualizationLayerHeaderContentProps,
  VisualizationLayerWidgetProps,
} from '@kbn/lens-common';
import {
  getAnnotationGroupExtension,
  resolveAnnotationGroup,
} from '../../../annotation_group_extensions';
import { getIgnoreGlobalFilterIcon } from '../../../shared_components/ignore_global_filter/data_view_picker_icon';
import { isEsqlChart } from '../../../utils';
import type {
  XYVisualizationState,
  XYAnnotationLayerConfig,
  XYByReferenceAnnotationLayerConfig,
} from '../types';
import { ChangeIndexPattern, StaticHeader } from '../../../shared_components';
import {
  getAnnotationLayerTitle,
  isAnnotationsLayer,
  isByReferenceAnnotationsLayer,
  isManagedAnnotationsLayer,
  isReferenceLayer,
} from '../visualization_helpers';

export function LayerHeader(props: VisualizationLayerWidgetProps<XYVisualizationState>) {
  const layer = props.state.layers.find((l) => l.layerId === props.layerId);
  if (!layer) {
    return null;
  }
  if (isReferenceLayer(layer)) {
    return <ReferenceLayerHeader />;
  }
  if (isAnnotationsLayer(layer)) {
    return <AnnotationsLayerHeader title={getAnnotationLayerTitle(layer)} />;
  }
  return null;
}

export function LayerHeaderContent(
  props: VisualizationLayerHeaderContentProps<XYVisualizationState>
) {
  const layer = props.state.layers.find((l) => l.layerId === props.layerId);
  // The owner of a library group may add its own controls to the group's layers
  const extension =
    layer && isAnnotationsLayer(layer) && isByReferenceAnnotationsLayer(layer)
      ? getAnnotationGroupExtension(layer.annotationGroupId)
      : undefined;
  if (extension && layer && isAnnotationsLayer(layer) && isByReferenceAnnotationsLayer(layer)) {
    return (
      <AnnotationGroupExtensionControls
        extension={extension}
        layer={layer}
        state={props.state}
        setState={props.setState}
      />
    );
  }
  if (
    layer &&
    isAnnotationsLayer(layer) &&
    // ES|QL charts do not expose data views, so the data view switcher is hidden
    !isEsqlChart(props.frame.datasourceLayers) &&
    // A managed group's data view is not the user's to change
    !isManagedAnnotationsLayer(layer)
  ) {
    return <AnnotationLayerHeaderContent {...props} />;
  }
  return null;
}

/**
 * The controls a library group's owner adds to the group's layers. A change resolves the layer's
 * annotations from the group and the new choices, then saves both on the layer.
 */
function AnnotationGroupExtensionControls({
  extension: { Controls },
  layer,
  state,
  setState,
}: {
  extension: LensAnnotationGroupExtension;
  layer: XYByReferenceAnnotationLayerConfig;
  state: XYVisualizationState;
  setState: (newState: XYVisualizationState) => void;
}) {
  // The resolution is async: it applies to the state as it is when it lands
  const stateRef = useRef(state);
  stateRef.current = state;
  const { layerId, annotationGroupId, __lastSaved: group } = layer;

  const onChange = useCallback(
    async (params: AnnotationGroupParams | undefined) => {
      const { annotations } = params
        ? await resolveAnnotationGroup(annotationGroupId, group, params)
        : group;
      const current = stateRef.current;
      setState({
        ...current,
        layers: current.layers.map((currentLayer) => {
          if (currentLayer.layerId !== layerId || !isAnnotationsLayer(currentLayer)) {
            return currentLayer;
          }
          const { annotationGroupParams: _previous, ...rest } =
            currentLayer as XYByReferenceAnnotationLayerConfig;
          return {
            ...rest,
            annotations: structuredClone(annotations),
            ...(params ? { annotationGroupParams: params } : {}),
          };
        }),
      });
    },
    [annotationGroupId, group, layerId, setState]
  );

  return (
    <Controls
      groupId={annotationGroupId}
      group={group}
      params={layer.annotationGroupParams}
      onChange={onChange}
    />
  );
}

export function ReferenceLayerHeader() {
  return (
    <StaticHeader
      icon={IconChartBarReferenceLine}
      label={i18n.translate('xpack.lens.xyChart.layerReferenceLineLabel', {
        defaultMessage: 'Reference lines',
      })}
    />
  );
}

export function AnnotationsLayerHeader({ title }: { title: string | undefined }) {
  return (
    <StaticHeader
      icon={IconChartBarAnnotations}
      label={
        title ||
        i18n.translate('xpack.lens.xyChart.layerAnnotationsLabel', {
          defaultMessage: 'Annotations',
        })
      }
    />
  );
}

function AnnotationLayerHeaderContent({
  frame,
  state,
  layerId,
  onChangeIndexPattern,
}: VisualizationLayerHeaderContentProps<XYVisualizationState>) {
  const { euiTheme } = useEuiTheme();
  const notFoundTitleLabel = i18n.translate('xpack.lens.layerPanel.missingDataView', {
    defaultMessage: 'Data view not found',
  });
  const layerIndex = state.layers.findIndex((l) => l.layerId === layerId);
  const layer = state.layers[layerIndex] as XYAnnotationLayerConfig;
  const currentIndexPattern = frame.dataViews.indexPatterns[layer.indexPatternId];

  return (
    <ChangeIndexPattern
      data-test-subj="indexPattern-switcher"
      trigger={{
        label: currentIndexPattern?.name || notFoundTitleLabel,
        title: currentIndexPattern?.title || notFoundTitleLabel,
        'data-test-subj': 'lns_layerIndexPatternLabel',
        size: 's',
        fontWeight: 'normal',
        extraIcons: layer.ignoreGlobalFilters
          ? [
              getIgnoreGlobalFilterIcon({
                color: euiTheme.colors.disabledText,
                dataTestSubj: 'lnsChangeIndexPatternIgnoringFilters',
              }),
            ]
          : undefined,
      }}
      indexPatternId={layer.indexPatternId}
      indexPatternRefs={frame.dataViews.indexPatternRefs}
      isMissingCurrent={!currentIndexPattern}
      onChangeIndexPattern={onChangeIndexPattern}
    />
  );
}
