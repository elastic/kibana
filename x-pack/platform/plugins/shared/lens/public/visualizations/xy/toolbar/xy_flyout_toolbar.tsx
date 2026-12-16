/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';

import type { VisualizationToolbarProps, XYVisualizationState } from '@kbn/lens-common';
import { FlyoutToolbar, type ToolbarContentMap } from '../../../shared_components/flyout_toolbar';
import type { XYOverlayProviderRegistry } from '../../../xy_overlay_providers';
import { XyLegendSettings } from './legend_settings';
import { getConfigurableOverlayProviders, XyOverlaySettings } from './overlay_settings';
import { XyStyleSettings } from './style_settings';

export type XyFlyoutToolbarProps = VisualizationToolbarProps<XYVisualizationState> & {
  isInlineEditing: boolean;
  xyOverlayProviderRegistry: XYOverlayProviderRegistry;
};

export const XyFlyoutToolbar: React.FC<XyFlyoutToolbarProps> = ({
  xyOverlayProviderRegistry,
  ...props
}) => {
  const { state, frame } = props;

  // The Overlays button only shows up on charts a plugin has something to configure on.
  const hasOverlaySettings = Boolean(
    getConfigurableOverlayProviders({
      registry: xyOverlayProviderRegistry,
      state,
      frame,
    }).length
  );

  const OverlaySettings = useMemo(
    () => (overlayProps: VisualizationToolbarProps<XYVisualizationState>) => (
      <XyOverlaySettings {...overlayProps} xyOverlayProviderRegistry={xyOverlayProviderRegistry} />
    ),
    [xyOverlayProviderRegistry]
  );

  // Memoized so the open settings panel isn't remounted on every render of the toolbar.
  const contentMap = useMemo(
    (): ToolbarContentMap<XYVisualizationState> => ({
      style: XyStyleSettings,
      legend: XyLegendSettings,
      ...(hasOverlaySettings ? { overlays: OverlaySettings } : {}),
    }),
    [hasOverlaySettings, OverlaySettings]
  );

  return <FlyoutToolbar {...props} contentMap={contentMap} />;
};
