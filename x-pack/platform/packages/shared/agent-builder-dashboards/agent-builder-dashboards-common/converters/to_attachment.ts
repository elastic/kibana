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
export const isLensAttributesPanel = <T extends Pick<DashboardPanel, 'type' | 'config'>>(
  panel: T
): panel is T & { config: { attributes: LensAttributes } } => {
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

/** The attachment panel id of a legacy Vega panel, which is stored as a Vega panel. */
export const toLegacyVegaPanelId = (id: string): string =>
  uuidv5(id, LEGACY_VEGA_PANEL_ID_NAMESPACE);

type PanelContent = Pick<AttachmentPanel, 'type' | 'config'>;

/**
 * Reads a by-value legacy-vis Vega panel as a native `vega` panel, with the same panel replacement the
 * dashboard runs on read when `vega.legacyPanelReplacement` is on. Returns `undefined` for any other
 * panel, or a Vega panel that the replacement or the `vega` panel cannot take, so it stays legacy-vis.
 */
const toVegaPanelContent = (config: DashboardPanel['config']): PanelContent | undefined => {
  const { savedVis, ...panelConfig } = config as VegaPanelSettings & {
    savedVis?: LegacyVegaSavedVis & { type?: unknown };
  };
  if (savedVis?.type !== VEGA_VIS_NAME) {
    return undefined;
  }
  let result;
  try {
    result = getLegacyVegaReplacementPanel({ savedVis, panelConfig });
  } catch {
    return undefined;
  }
  if (!('config' in result)) {
    return undefined;
  }
  return { type: VEGA_EMBEDDABLE_TYPE, config: result.config };
};

/**
 * Converts a panel's type and config to the attachment format: Lens internal attributes to the API
 * format, and a by-value legacy-vis Vega panel to a native `vega` panel.
 */
export const toAttachmentPanelContent = (
  panel: Pick<DashboardPanel, 'type' | 'config'>
): PanelContent => {
  if (panel.type === VISUALIZE_EMBEDDABLE_TYPE) {
    const vegaContent = toVegaPanelContent(panel.config);
    if (vegaContent) {
      return vegaContent;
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
        config: {
          ...titleFallback,
          ...descriptionFallback,
          ...restConfig,
          ...apiConfig,
        },
      };
    } catch {
      // fall through to generic storage when the Lens attributes cannot be converted to API format
    }
  }

  return { type: panel.type, config: panel.config };
};

/**
 * Converts a DashboardPanel to an AttachmentPanel.
 * For Lens panels with internal attributes format, converts to API format.
 */
export const toAttachmentPanel = (panel: DashboardPanel): AttachmentPanel => {
  const content = toAttachmentPanelContent(panel);
  const id = panel.id ?? '';
  // The dashboard keeps the mounted embeddable of a panel id when only its type changes, so a
  // replaced legacy Vega panel gets a new id. It is derived from the legacy one, so every read gives
  // the same id.
  const isReplacedVega =
    panel.type === VISUALIZE_EMBEDDABLE_TYPE && content.type === VEGA_EMBEDDABLE_TYPE;
  return {
    ...content,
    id: isReplacedVega && id ? toLegacyVegaPanelId(id) : id,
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
