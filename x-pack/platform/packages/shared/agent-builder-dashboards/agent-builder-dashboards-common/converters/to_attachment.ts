/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  DashboardPanel,
  DashboardSection,
  DashboardState,
} from '@kbn/as-code-dashboard-schema';
import { v5 as uuidv5 } from 'uuid';
import { LensConfigBuilder, type LensAttributes } from '@kbn/lens-embeddable-utils';
import { LENS_EMBEDDABLE_TYPE } from '@kbn/lens-common';
import { VISUALIZE_EMBEDDABLE_TYPE } from '@kbn/visualizations-common';
import { VEGA_EMBEDDABLE_TYPE, VEGA_VIS_NAME } from '@kbn/vega-constants';
import {
  getLegacyVegaExceededLimit,
  getLegacyVegaReplacementPanel,
  type LegacyVegaSavedVis,
  type VegaPanelSettings,
} from '@kbn/vega-utils';
import type { AttachmentPanel, DashboardSection as DashboardAttachmentSection } from '../types';
import type { DashboardAttachmentData } from '../types';

/**
 * Type guard to check if attributes are in LensAttributes format (internal).
 * LensAttributes have a `visualizationType` property, while LensApiSchemaType does not.
 */
export const isLensAttributesPanel = (
  panel: DashboardPanel
): panel is DashboardPanel & { config: { attributes: LensAttributes } } => {
  const attributes =
    panel.config && typeof panel.config === 'object' && 'attributes' in panel.config
      ? panel.config.attributes
      : undefined;

  return (
    panel.type === LENS_EMBEDDABLE_TYPE &&
    typeof attributes === 'object' &&
    attributes !== null &&
    'visualizationType' in attributes
  );
};

const LEGACY_VEGA_PANEL_ID_NAMESPACE = '013a085a-2f4c-4afa-8ef8-4b43384e6ddf';

/**
 * Reads a by-value legacy-vis Vega panel as a native `vega` panel, with the same panel replacement the
 * dashboard runs on read when `vega.legacyPanelReplacement` is on. Returns `undefined` for any other
 * panel, or a Vega panel without a spec or over the `vega` limits, so it stays legacy-vis.
 */
const toVegaAttachmentPanel = ({
  id,
  grid,
  config,
}: DashboardPanel): AttachmentPanel | undefined => {
  const { savedVis, ...panelConfig } = config as VegaPanelSettings & {
    savedVis?: LegacyVegaSavedVis & { type?: unknown };
  };
  if (savedVis?.type !== VEGA_VIS_NAME) {
    return undefined;
  }
  let replacementConfig;
  try {
    if (getLegacyVegaExceededLimit(savedVis)) {
      return undefined;
    }
    replacementConfig = getLegacyVegaReplacementPanel({ savedVis, panelConfig });
  } catch {
    return undefined;
  }
  return {
    type: VEGA_EMBEDDABLE_TYPE,
    // The dashboard keeps the mounted embeddable of a panel id when only its type changes, so the
    // panel gets a new id. It is derived from the legacy one, so every read gives the same id.
    id: id ? uuidv5(id, LEGACY_VEGA_PANEL_ID_NAMESPACE) : '',
    config: replacementConfig,
    grid,
  };
};

/**
 * Converts a DashboardPanel to an AttachmentPanel.
 * For Lens panels with internal attributes format, converts to API format.
 */
export const toAttachmentPanel = (panel: DashboardPanel): AttachmentPanel | undefined => {
  if (panel.type === VISUALIZE_EMBEDDABLE_TYPE) {
    const vegaPanel = toVegaAttachmentPanel(panel);
    if (vegaPanel) {
      return vegaPanel;
    }
  }

  if (isLensAttributesPanel(panel)) {
    const { attributes, ...restConfig } = panel.config;
    try {
      // Match Lens `transform_out`: panel-level title/description take precedence;
      // attributes title/description are only a legacy fallback when the panel has none.
      // Spreading `toAPIFormat` after `restConfig` would overwrite manual panel edits.
      const {
        title: attributesTitle,
        description: attributesDescription,
        ...apiConfig
      } = new LensConfigBuilder().toAPIFormat(attributes);

      const titleFallback =
        !('title' in restConfig) && attributesTitle ? { title: attributesTitle } : {};
      const descriptionFallback =
        !('description' in restConfig) && attributesDescription
          ? { description: attributesDescription }
          : {};

      return {
        type: LENS_EMBEDDABLE_TYPE,
        id: panel.id ?? '',
        config: {
          ...titleFallback,
          ...descriptionFallback,
          ...restConfig,
          ...apiConfig,
        },
        grid: panel.grid,
      };
    } catch {
      // fall through to generic storage when the Lens attributes cannot be converted to API format
    }
  }

  return {
    type: panel.type,
    id: panel.id ?? '',
    config: panel.config,
    grid: panel.grid,
  };
};

/**
 * Converts a DashboardSection to a DashboardAttachmentSection.
 */
export const toAttachmentSection = (section: DashboardSection): DashboardAttachmentSection => ({
  id: section.id ?? '',
  title: section.title,
  collapsed: section.collapsed ?? false,
  grid: { y: section.grid.y },
  panels: section.panels
    .map(toAttachmentPanel)
    .filter((panel): panel is AttachmentPanel => panel !== undefined),
});

/**
 * Converts a DashboardPanel or DashboardSection to the corresponding attachment type.
 */
export const toAttachmentWidget = (
  widget: DashboardPanel | DashboardSection
): DashboardAttachmentData['panels'][number] | undefined => {
  if ('panels' in widget) {
    return toAttachmentSection(widget);
  }

  return toAttachmentPanel(widget);
};

/**
 * Converts a DashboardState to DashboardAttachmentData.
 * Preserves all dashboard state fields for full round-trip support.
 */
export const dashboardStateToAttachmentData = (state: DashboardState): DashboardAttachmentData => {
  return {
    ...state,
    panels: state.panels
      .map(toAttachmentWidget)
      .filter(
        (widget): widget is DashboardAttachmentData['panels'][number] => widget !== undefined
      ),

    filters: state.filters as DashboardAttachmentData['filters'],
    pinned_panels: state.pinned_panels as DashboardAttachmentData['pinned_panels'],
    access_control: state.access_control as DashboardAttachmentData['access_control'],
  };
};
