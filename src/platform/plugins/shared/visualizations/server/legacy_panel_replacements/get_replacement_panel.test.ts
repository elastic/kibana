/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SerializedVis } from '../../common';
import { getTransforms } from '../../common/embeddable/transforms/get_transforms';
import { getLegacyVisReplacementPanel } from './get_replacement_panel';
import { getLegacyPanelReplacementRegistry } from './registry';

const getSavedVis = (type: string): SerializedVis => ({
  title: `${type} vis`,
  type,
  params: {},
  data: { aggs: [], searchSource: {} },
});

describe('legacy_vis getReplacementPanel', () => {
  const replace = jest.fn();
  const registry = getLegacyPanelReplacementRegistry();
  registry.registerLegacyPanelReplacement('vega', { to: 'vega', replace });
  const getReplacementPanel = getLegacyVisReplacementPanel(registry.getLegacyPanelReplacement);

  beforeEach(() => {
    replace.mockReset();
    replace.mockReturnValue({ spec: 'replaced' });
  });

  test('replaces a by-value panel with the handler for its vis type', async () => {
    const savedVis = getSavedVis('vega');

    expect(
      await getReplacementPanel({
        title: 'Panel title',
        hide_border: true,
        time_range: { from: 'now-15m', to: 'now' },
        uiState: {},
        savedVis,
      })
    ).toEqual({ type: 'vega', config: { spec: 'replaced' } });
    expect(replace).toHaveBeenCalledWith({
      savedVis,
      panelConfig: {
        title: 'Panel title',
        hide_border: true,
        time_range: { from: 'now-15m', to: 'now' },
        uiState: {},
      },
    });
  });

  test('replaces the by-value panel state that the legacy_vis transforms store and read back', async () => {
    const { transformIn, transformOut } = getTransforms({
      transformIn: (state) => ({ state, references: [] }),
      transformOut: (state) => state,
    });
    const readBack = (state: Parameters<typeof transformIn>[0]) => {
      const stored = transformIn(state);
      return transformOut(stored.state, stored.references);
    };

    const byValueConfig = readBack({
      title: 'Panel title',
      savedVis: {
        title: 'vega vis',
        type: 'vega',
        params: {},
        data: {
          aggs: [],
          searchSource: {
            filter: [
              {
                meta: { index: 'logs-data-view', key: 'host.name', type: 'phrase' },
                query: { match_phrase: { 'host.name': 'web-1' } },
              },
            ],
          },
        },
      },
    });
    const byReferenceConfig = readBack({ title: 'By reference', savedObjectId: 'vis-id' });

    expect(await getReplacementPanel(byReferenceConfig)).toBeUndefined();
    expect(await getReplacementPanel(byValueConfig)).toEqual({
      type: 'vega',
      config: { spec: 'replaced' },
    });
    expect(replace).toHaveBeenCalledTimes(1);
    const [{ savedVis, panelConfig }] = replace.mock.calls[0];
    expect(savedVis.data.searchSource.filter[0].meta.index).toBe('logs-data-view');
    expect(panelConfig).toEqual({ title: 'Panel title' });
  });

  test('leaves a by-reference panel unchanged', async () => {
    expect(
      await getReplacementPanel({ savedObjectId: 'vis-id', savedVis: getSavedVis('vega') })
    ).toBeUndefined();
    expect(replace).not.toHaveBeenCalled();
  });

  test('leaves a panel unchanged when its vis type has no handler', async () => {
    expect(await getReplacementPanel({ savedVis: getSavedVis('pie') })).toBeUndefined();
  });

  test('leaves a panel unchanged when the handler returns undefined', async () => {
    replace.mockReturnValue(undefined);

    expect(await getReplacementPanel({ savedVis: getSavedVis('vega') })).toBeUndefined();
  });

  test('rejects when the handler throws', async () => {
    replace.mockImplementation(() => {
      throw new Error('Invalid spec');
    });

    await expect(getReplacementPanel({ savedVis: getSavedVis('vega') })).rejects.toThrow(
      'Invalid spec'
    );
  });
});
