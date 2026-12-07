/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DashboardPanel, DashboardState } from '@kbn/as-code-dashboard-schema';
import { isDashboardSection } from '../../../common';
import { embeddableService } from '../../services/kibana_services';

type PinnedPanel = Required<DashboardState>['pinned_panels'][number];

const getReplacementPanel = async <Panel extends DashboardPanel | PinnedPanel>(
  panel: Panel
): Promise<Panel> => {
  try {
    const definition = await embeddableService.getEmbeddableDefinition(panel.type);
    const replacement = await definition?.getReplacementPanel?.(panel.config);
    return replacement ? { ...panel, type: replacement.type, config: replacement.config } : panel;
  } catch (e) {
    return panel; // never block loading the dashboard on a replacement
  }
};

/**
 * Replaces the panels of a dashboard read from the dashboards API with the panels their embeddable
 * definitions replace them with, if any.
 */
export const getReplacementPanels = async ({
  panels,
  pinned_panels: pinnedPanels,
}: Pick<DashboardState, 'panels' | 'pinned_panels'>): Promise<
  Pick<DashboardState, 'panels' | 'pinned_panels'>
> => {
  const [replacedPanels, replacedPinnedPanels] = await Promise.all([
    Promise.all(
      (panels ?? []).map(async (panel) =>
        isDashboardSection(panel)
          ? { ...panel, panels: await Promise.all(panel.panels.map(getReplacementPanel)) }
          : getReplacementPanel(panel)
      )
    ),
    pinnedPanels && Promise.all(pinnedPanels.map(getReplacementPanel)),
  ]);
  return {
    ...(panels && { panels: replacedPanels }),
    ...(pinnedPanels && { pinned_panels: replacedPinnedPanels }),
  };
};
