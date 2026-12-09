/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  getLegacyReferencePanelToSave,
  isLegacyReferenceState,
  toLegacyReferenceState,
} from './legacy_reference';

const panelSettings = {
  title: 'Panel title',
  hide_title: true,
  time_range: { from: 'now-7d', to: 'now' },
  drilldowns: [{ label: 'Go to discover', trigger: 'on_apply_filter', type: 'discover' }],
};
const uiState = { vis: { legendOpen: false } };

describe('legacy-referencing panels', () => {
  it('replaces a by-reference legacy_vis panel with its settings, id and uiState', () => {
    expect(toLegacyReferenceState('legacy-vis', { ...panelSettings, uiState })).toEqual({
      ...panelSettings,
      legacy_ref_id: 'legacy-vis',
      legacy_ui_state: uiState,
    });
  });

  it('leaves out legacy_ui_state when the legacy panel has no uiState', () => {
    expect(toLegacyReferenceState('legacy-vis', panelSettings)).not.toHaveProperty(
      'legacy_ui_state'
    );
  });

  it('stores a legacy-referencing panel as the legacy_vis panel it replaced', () => {
    const legacyPanel = { savedObjectId: 'legacy-vis', ...panelSettings, uiState };
    const { savedObjectId, ...rest } = legacyPanel;

    expect(getLegacyReferencePanelToSave(toLegacyReferenceState(savedObjectId, rest))).toEqual({
      type: 'legacy_vis',
      config: legacyPanel,
    });
  });

  it('stores other panels unchanged', () => {
    expect(getLegacyReferencePanelToSave({ ref_id: 'library-item' })).toBeUndefined();
    expect(getLegacyReferencePanelToSave(panelSettings)).toBeUndefined();
  });

  it('tells legacy-referencing panels from others', () => {
    expect(isLegacyReferenceState({ legacy_ref_id: 'legacy-vis' })).toBe(true);
    expect(isLegacyReferenceState({ ref_id: 'library-item' })).toBe(false);
  });
});
