/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import type {
  FramePublicAPI,
  VisualizationLayerWidgetProps,
  VisualizationMap,
} from '@kbn/lens-common';
import { StaticHeader } from '../../../shared_components/static_header';
import { ChartSwitchPopover } from './chart_switch/chart_switch_popover';
import { useEditorFrameService } from '../../editor_frame_service_context';

export function LayerHeader({
  activeVisualizationId,
  layerConfigProps,
  onlyAllowSwitchToSubtypes,
}: {
  activeVisualizationId: string;
  layerConfigProps: VisualizationLayerWidgetProps;
  onlyAllowSwitchToSubtypes?: boolean;
}) {
  const { visualizationMap } = useEditorFrameService();
  const activeVisualization = visualizationMap[activeVisualizationId];

  const availableVisualizationMap = useMemo(
    () =>
      filterVisualizationMap(
        visualizationMap,
        activeVisualization?.id,
        layerConfigProps.frame,
        onlyAllowSwitchToSubtypes
      ),
    [visualizationMap, activeVisualization?.id, layerConfigProps.frame, onlyAllowSwitchToSubtypes]
  );

  if (!activeVisualization) {
    return null;
  }
  const customLayerHeader = activeVisualization.getCustomLayerHeader?.(layerConfigProps);
  if (customLayerHeader) {
    return customLayerHeader;
  }

  const hasOnlyOneVisAvailable =
    Object.keys(availableVisualizationMap).length === 1 &&
    Object.values(availableVisualizationMap)[0].visualizationTypes.length === 1;

  if (hasOnlyOneVisAvailable) {
    const description = activeVisualization.getDescription(layerConfigProps.state);
    return <StaticHeader label={description.label} icon={description.icon} />;
  }

  // `getSubtypeSwitch` returns an element, not a component. Rendering it in place keeps the
  // `SubtypeSwitch` component type stable across header re-renders (e.g. when new chart data
  // arrives), so React reconciles instead of remounting and an open popover stays open.
  const subtypeSwitch = activeVisualization.getSubtypeSwitch?.(layerConfigProps);

  return subtypeSwitch ? (
    <EuiFlexGroup gutterSize="s">
      <EuiFlexItem>
        <ChartSwitchPopover
          filteredVisualizationMap={availableVisualizationMap}
          framePublicAPI={layerConfigProps.frame}
          layerId={layerConfigProps.layerId}
        />
      </EuiFlexItem>
      <EuiFlexItem>{subtypeSwitch}</EuiFlexItem>
    </EuiFlexGroup>
  ) : (
    <ChartSwitchPopover
      filteredVisualizationMap={availableVisualizationMap}
      framePublicAPI={layerConfigProps.frame}
      layerId={layerConfigProps.layerId}
    />
  );
}

const filterVisualizationMap = (
  visualizationMap: VisualizationMap,
  activeVisualizationId: string,
  frame: FramePublicAPI,
  onlyAllowSwitchToSubtypes?: boolean
) => {
  // TODO: for Discover, we should only show the active visualization subtypes till we fix how the communication with Discover works
  if (onlyAllowSwitchToSubtypes) {
    return {
      [activeVisualizationId]: visualizationMap[activeVisualizationId],
    };
  }

  const availableVisualizationMap = { ...visualizationMap };

  // hides legacy metric for ES|QL charts
  Object.keys(availableVisualizationMap).forEach((key) => {
    if (availableVisualizationMap[key]?.hideFromChartSwitch?.(frame)) {
      delete availableVisualizationMap[key];
    }
  });

  return availableVisualizationMap;
};
