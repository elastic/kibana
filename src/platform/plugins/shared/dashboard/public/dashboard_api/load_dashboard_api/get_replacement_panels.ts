/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PanelReplacement } from '@kbn/embeddable-plugin/public';
import { embeddableService } from '../../services/kibana_services';
import {
  getAllPanels,
  replaceDashboardPanels,
  type DashboardPanels,
} from '../replace_dashboard_panels';

const getReplacementPanel = async ({
  type,
  config,
}: {
  type: string;
  config: object;
}): Promise<PanelReplacement | undefined> => {
  try {
    const definition = await embeddableService.getEmbeddableDefinition(type);
    return await definition?.getReplacementPanel?.(config);
  } catch (e) {
    return undefined; // never block loading the dashboard on a replacement
  }
};

/**
 * Replaces the panels of a dashboard read from the dashboards API with the panels their embeddable
 * definitions replace them with, if any.
 */
export const getReplacementPanels = async (
  dashboard: DashboardPanels
): Promise<DashboardPanels> => {
  const panels = getAllPanels(dashboard);
  const replacements = await Promise.all(panels.map(getReplacementPanel));
  const replacementsByPanel = new Map(panels.map((panel, index) => [panel, replacements[index]]));
  return replaceDashboardPanels(dashboard, (panel) => replacementsByPanel.get(panel));
};
