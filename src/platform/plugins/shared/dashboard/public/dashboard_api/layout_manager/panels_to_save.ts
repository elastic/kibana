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
import type { EmbeddablePublicDefinition } from '@kbn/embeddable-plugin/public';
import { asyncForEach } from '@kbn/std';
import { embeddableService } from '../../services/kibana_services';
import {
  getAllPanels,
  replaceDashboardPanels,
  type DashboardPanels,
} from '../replace_dashboard_panels';
import type { DashboardLayout } from './types';

/** The `getPanelToSave` member of each loaded panel type's embeddable definition, if it has one. */
export type PanelToSaveGetters = Map<string, EmbeddablePublicDefinition['getPanelToSave']>;

/**
 * Loads the `getPanelToSave` members of the panel types into `getters`. Serializing is synchronous,
 * so they are loaded ahead of time.
 */
export const loadPanelToSaveGetters = async (
  panelTypes: string[],
  getters: PanelToSaveGetters = new Map()
): Promise<PanelToSaveGetters> => {
  await asyncForEach([...new Set(panelTypes)], async (type) => {
    if (getters.has(type)) return;
    try {
      const definition = await embeddableService.getEmbeddableDefinition(type);
      getters.set(type, definition?.getPanelToSave);
    } catch (e) {
      // a type without a definition is stored unchanged
    }
  });
  return getters;
};

/** The types of a dashboard's panels, including the panels in sections and the pinned panels. */
export const getPanelTypes = (dashboard: DashboardPanels): string[] =>
  getAllPanels(dashboard).map(({ type }) => type);

/**
 * Maps serialized panels to the panels to store, using the `getPanelToSave` member of each panel
 * type's embeddable definition. The members of the loaded panels' types are loaded with the
 * dashboard, and those of panel types added to the layout later as they appear.
 */
export const initializePanelsToSave = (
  layout$: Observable<DashboardLayout>,
  panelToSaveGetters: PanelToSaveGetters = new Map()
): {
  getPanelsToSave: (dashboard: DashboardPanels) => DashboardPanels;
  cleanup: () => void;
} => {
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
      void loadPanelToSaveGetters(panelTypes, panelToSaveGetters);
    });

  return {
    getPanelsToSave: (dashboard) =>
      replaceDashboardPanels(dashboard, ({ type, config }) =>
        panelToSaveGetters.get(type)?.(config)
      ),
    cleanup: () => subscription.unsubscribe(),
  };
};
