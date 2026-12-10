/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PanelReplacement } from '@kbn/embeddable-plugin/common';
import { VISUALIZE_EMBEDDABLE_TYPE } from '@kbn/visualizations-common';
import type { VisualizeByReferenceState } from '../embeddable/types';

/**
 * A legacy-referencing panel: a panel of a newer type that replaces a by-reference `legacy_vis`
 * panel in the Dashboard app read, and renders the legacy visualization by its id. The Dashboard
 * app save stores it as the `legacy_vis` panel it replaced, so it isn't in any panel schema.
 */
export type LegacyReferenceState<PanelSettings extends object = object> = PanelSettings & {
  /** The id of the legacy visualization saved object. */
  legacy_ref_id: string;
  /** The legacy panel's `uiState`, kept unchanged so it is stored again on save. */
  legacy_ui_state?: VisualizeByReferenceState['uiState'];
};

const hasLegacyReference = (state: object): state is LegacyReferenceState =>
  'legacy_ref_id' in state && typeof state.legacy_ref_id === 'string';

/** Whether a panel references a legacy visualization in place of its own content. */
export const isLegacyReferenceState = <State extends object>(
  state: State
): state is Extract<State, LegacyReferenceState> => hasLegacyReference(state);

/**
 * Returns the legacy-referencing panel config for a by-reference `legacy_vis` panel: its panel
 * settings, such as titles, time range and drilldowns, with the legacy visualization's id and the
 * panel's `uiState`.
 */
export const toLegacyReferenceState = <PanelSettings extends object>(
  savedObjectId: string,
  { uiState, ...panelSettings }: PanelSettings & Pick<VisualizeByReferenceState, 'uiState'>
): LegacyReferenceState<Omit<PanelSettings, 'uiState'>> => ({
  ...panelSettings,
  legacy_ref_id: savedObjectId,
  ...(uiState !== undefined && { legacy_ui_state: uiState }),
});

/**
 * A `getPanelToSave` for panel types that replace by-reference `legacy_vis` panels: stores a
 * legacy-referencing panel as the `legacy_vis` panel it replaced, with its current panel settings
 * and its `uiState`. Other panels are stored unchanged.
 */
export const getLegacyReferencePanelToSave = (state: object): PanelReplacement | undefined => {
  if (!hasLegacyReference(state)) return;
  const { legacy_ref_id: savedObjectId, legacy_ui_state: uiState, ...panelSettings } = state;
  return {
    type: VISUALIZE_EMBEDDABLE_TYPE,
    config: { ...panelSettings, savedObjectId, ...(uiState !== undefined && { uiState }) },
  };
};
