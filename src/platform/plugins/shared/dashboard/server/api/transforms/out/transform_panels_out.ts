/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { flow } from 'lodash';

import type { SavedObjectReference, SavedObjectsClientContract } from '@kbn/core/server';
import { transformTimeRangeOut, transformTitlesOut } from '@kbn/presentation-publishing';
import type {
  DashboardPanel,
  DashboardSection,
  DashboardState,
} from '@kbn/as-code-dashboard-schema';
import type { SavedDashboardPanel, SavedDashboardSection } from '../../../dashboard_saved_object';
import { logger } from '../../../kibana_services';
import type { Warnings } from '../../types';
import { getPanelReferences } from './get_panel_references';
import { panelBwc } from './panel_bwc';
import { getErrorMessage, getPanelTransforms } from '../utils';
import { getReplacementDashboardPanel } from './get_replacement_dashboard_panel';

export interface TransformPanelsOutOptions {
  /** Return panels in the Dashboard app format. */
  isDashboardAppRequest?: boolean;
  /** Replace panels as a read does; omit to return panels as stored. */
  replacePanels?: boolean;
  /** The requesting user's saved objects client, passed to `getReplacementPanel` when panels are replaced. */
  savedObjectsClient?: SavedObjectsClientContract;
}

export async function transformPanelsOut(
  panelsJSON: string = '[]',
  sections: SavedDashboardSection[] = [],
  containerReferences: SavedObjectReference[] = [],
  options: TransformPanelsOutOptions = {}
): Promise<{ panels: DashboardState['panels']; warnings: Warnings }> {
  const topLevelPanels: DashboardPanel[] = [];
  const warnings: Warnings = [];
  const sectionsMap: { [uuid: string]: DashboardSection } = {};
  sections.forEach((section) => {
    const { gridData: grid, ...restOfSection } = section;
    const { i: sectionId, ...restOfGrid } = grid;
    sectionsMap[sectionId] = {
      ...restOfSection,
      collapsed: restOfSection.collapsed ?? false,
      grid: restOfGrid,
      panels: [],
      id: sectionId,
    };
  });

  let parsedPanels;
  try {
    parsedPanels = JSON.parse(panelsJSON);
  } catch (parseError) {
    logger.warn(`Unable to parse panelsJSON. Error: ${parseError.message}`);
    return { panels: [], warnings };
  }

  // Panels are transformed concurrently, then collected in their stored order
  const storedPanels = (parsedPanels as SavedDashboardPanel[]).map((storedPanel) => {
    const storedPanelReferences = getPanelReferences(containerReferences, storedPanel);
    return { storedPanel, ...panelBwc(storedPanel, storedPanelReferences ?? []) };
  });
  const results = await Promise.allSettled(
    storedPanels.map(({ panel, panelReferences }) =>
      transformPanel(panel, panelReferences, containerReferences, options)
    )
  );

  storedPanels.forEach(({ storedPanel, panel, panelReferences }, index) => {
    const result = results[index];
    if (result.status === 'rejected') {
      warnings.push({
        type: 'dropped_panel',
        panel_type: panel.type,
        panel_config: panel.embeddableConfig,
        panel_references: panelReferences,
        message: `Unable to transform panel config. Error: ${getErrorMessage(result.reason)}`,
      });
      return;
    }
    const panelProperties = result.value;
    const { sectionId } = storedPanel.gridData;

    if (sectionId) {
      if (!sectionsMap[sectionId]) {
        warnings.push({
          type: 'dropped_panel',
          panel_type: panelProperties.type,
          panel_config: panelProperties.config,
          message: `Panel references non-existent section '${sectionId}'`,
        });
        return;
      }
      sectionsMap[sectionId].panels.push(panelProperties);
    } else {
      topLevelPanels.push(panelProperties);
    }
  });

  return {
    panels: [...topLevelPanels, ...Object.values(sectionsMap)],
    warnings,
  };
}

const defaultTransform = (
  config: SavedDashboardPanel['embeddableConfig']
): SavedDashboardPanel['embeddableConfig'] => {
  const transformsFlow = flow(transformTitlesOut, transformTimeRangeOut);
  return transformsFlow(config);
};

async function transformPanel(
  panel: SavedDashboardPanel,
  panelReferences: SavedObjectReference[],
  containerReferences: SavedObjectReference[],
  {
    isDashboardAppRequest = false,
    replacePanels = false,
    savedObjectsClient,
  }: TransformPanelsOutOptions
): Promise<DashboardPanel> {
  const { embeddableConfig, gridData, panelIndex, type } = panel;

  const { sectionId, i, ...restOfGrid } = gridData;

  const transforms = getPanelTransforms(type, isDashboardAppRequest);
  const transformedPanel: DashboardPanel = {
    grid: restOfGrid,
    config:
      transforms?.transformOut?.(
        embeddableConfig,
        panelReferences,
        containerReferences,
        undefined
      ) ?? defaultTransform(embeddableConfig),
    id: panelIndex,
    type,
  };

  const replacement = replacePanels
    ? await getReplacementDashboardPanel(transformedPanel, {
        isDashboardAppRequest,
        savedObjectsClient,
      })
    : undefined;
  if (replacement) return replacement;

  const { schema } = transforms ?? {};
  return schema
    ? { ...transformedPanel, config: schema.parse(transformedPanel.config) }
    : transformedPanel;
}
