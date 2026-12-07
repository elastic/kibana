/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import deepEqual from 'fast-deep-equal';
import { distinctUntilChanged, map, type Observable } from 'rxjs';
import type { DashboardPanel, DashboardState } from '@kbn/as-code-dashboard-schema';
import type { EmbeddablePublicDefinition } from '@kbn/embeddable-plugin/public';
import { asyncForEach } from '@kbn/std';
import { isDashboardSection } from '../../../common';
import { embeddableService } from '../../services/kibana_services';
import type { DashboardLayout } from './types';

type PinnedPanel = Required<DashboardState>['pinned_panels'][number];
type SerializedPanels = Pick<DashboardState, 'panels' | 'pinned_panels'>;

/**
 * Maps serialized panels to the panels to store, using the `getPanelToSave` member of each panel
 * type's embeddable definition. Serializing is synchronous, so the members are loaded ahead of time
 * for the panel types in the layout.
 */
export function initializePanelsToSave(layout$: Observable<DashboardLayout>) {
  const panelToSaveGetters = new Map<string, EmbeddablePublicDefinition['getPanelToSave']>();

  const subscription = layout$
    .pipe(
      map(({ panels, pinnedPanels }) => [
        ...new Set(
          [...Object.values(panels), ...Object.values(pinnedPanels)].map(({ type }) => type)
        ),
      ]),
      distinctUntilChanged<string[]>(deepEqual)
    )
    .subscribe((panelTypes) => {
      void asyncForEach(panelTypes, async (type) => {
        if (panelToSaveGetters.has(type)) return;
        try {
          const definition = await embeddableService.getEmbeddableDefinition(type);
          panelToSaveGetters.set(type, definition?.getPanelToSave);
        } catch (e) {
          // a type without a definition is stored unchanged
        }
      });
    });

  const getPanelToSave = <Panel extends DashboardPanel | PinnedPanel>(panel: Panel): Panel => {
    const panelToSave = panelToSaveGetters.get(panel.type)?.(panel.config);
    return panelToSave ? { ...panel, type: panelToSave.type, config: panelToSave.config } : panel;
  };

  return {
    getPanelsToSave: ({
      panels,
      pinned_panels: pinnedPanels,
    }: SerializedPanels): SerializedPanels => ({
      panels: panels?.map((panel) =>
        isDashboardSection(panel)
          ? { ...panel, panels: panel.panels.map(getPanelToSave) }
          : getPanelToSave(panel)
      ),
      pinned_panels: pinnedPanels?.map(getPanelToSave),
    }),
    cleanup: () => subscription.unsubscribe(),
  };
}
