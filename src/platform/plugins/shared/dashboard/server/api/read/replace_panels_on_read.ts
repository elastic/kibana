/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
import type { DashboardPanel, DashboardState } from '@kbn/as-code-dashboard-schema';
import { isDashboardSection } from '../../../common';
import { embeddableService, logger } from '../../kibana_services';

/**
 * Replaces each panel, including those in sections, with the panel its type's
 * `loadReplacementPanel` returns. All panels are replaced at once. A panel whose type returns
 * nothing, or throws, is kept.
 */
export const replacePanelsOnRead = async (
  panels: Required<DashboardState>['panels'],
  savedObjectsClient: SavedObjectsClientContract
): Promise<Required<DashboardState>['panels']> => {
  const replacePanel = async (panel: DashboardPanel): Promise<DashboardPanel> => {
    const loadReplacementPanel = embeddableService?.getTransforms(panel.type)?.loadReplacementPanel;
    if (!loadReplacementPanel) return panel;

    try {
      const replacement = await loadReplacementPanel(panel.config, { savedObjectsClient });
      return replacement ? ({ ...panel, ...replacement } as DashboardPanel) : panel;
    } catch (error) {
      logger.warn(
        `Unable to replace panel [${panel.id}] of type [${panel.type}]. Error: ${error.message}`
      );
      return panel;
    }
  };

  return Promise.all(
    panels.map(async (widget) =>
      isDashboardSection(widget)
        ? { ...widget, panels: await Promise.all(widget.panels.map(replacePanel)) }
        : replacePanel(widget)
    )
  );
};
