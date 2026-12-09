/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DashboardPanel, DashboardState } from '@kbn/as-code-dashboard-schema';
import type { PanelReplacement } from '@kbn/embeddable-plugin/public';
import { isDashboardSection } from '../../common';

type PinnedPanel = Required<DashboardState>['pinned_panels'][number];
type ReplaceablePanel = DashboardPanel | PinnedPanel;

export type DashboardPanels = Pick<DashboardState, 'panels' | 'pinned_panels'>;

/** Every panel of a dashboard: the panels in and outside sections, and the pinned panels. */
export const getAllPanels = ({
  panels = [],
  pinned_panels: pinnedPanels = [],
}: DashboardPanels): ReplaceablePanel[] => [
  ...panels.flatMap((panel) => (isDashboardSection(panel) ? panel.panels : [panel])),
  ...pinnedPanels,
];

/**
 * Replaces the type and config of every panel of a dashboard that `getReplacement` returns a
 * replacement for. The other panels, and the panel ids, grids and sections, are unchanged.
 */
export const replaceDashboardPanels = (
  { panels, pinned_panels: pinnedPanels }: DashboardPanels,
  getReplacement: (panel: ReplaceablePanel) => PanelReplacement | undefined
): DashboardPanels => {
  const replacePanel = <Panel extends ReplaceablePanel>(panel: Panel): Panel => {
    const replacement = getReplacement(panel);
    return replacement ? { ...panel, type: replacement.type, config: replacement.config } : panel;
  };

  return {
    ...(panels && {
      panels: panels.map((panel) =>
        isDashboardSection(panel)
          ? { ...panel, panels: panel.panels.map(replacePanel) }
          : replacePanel(panel)
      ),
    }),
    ...(pinnedPanels && { pinned_panels: pinnedPanels.map(replacePanel) }),
  };
};
