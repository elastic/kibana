/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { httpServiceMock } from '@kbn/core/public/mocks';
import type { VisualizeEmbeddableState } from '../../common/embeddable/types';
import { setHttp } from '../services';
import { registerLegacyPanelReplacementGate } from '../legacy_panel_replacement_gates';
import { visualizeEmbeddableFactory } from './visualize_embeddable';

const getReplacementPanel = (config: VisualizeEmbeddableState) =>
  visualizeEmbeddableFactory.getReplacementPanel?.(config);

describe('legacy_vis getReplacementPanel', () => {
  const http = httpServiceMock.createStartContract();
  let replacementEnabled = true;
  registerLegacyPanelReplacementGate(() => false);
  registerLegacyPanelReplacementGate(async () => replacementEnabled);

  const config = {
    savedObjectId: 'legacy-vis',
    title: 'Panel title',
    drilldowns: [{ label: 'Go to discover', trigger: 'on_apply_filter', type: 'discover' }],
  };

  beforeEach(() => {
    replacementEnabled = true;
    http.post.mockReset();
    setHttp(http);
  });

  test('returns the replacement panel from the replacement route', async () => {
    const replacementPanel = { type: 'vega', config: { legacy_ref_id: 'legacy-vis' } };
    http.post.mockResolvedValue({ replacementPanel });

    expect(await getReplacementPanel(config)).toEqual(replacementPanel);
    expect(http.post).toHaveBeenCalledWith('/internal/visualizations/legacy_panel_replacement', {
      version: '1',
      body: JSON.stringify(config),
    });
  });

  test('keeps the panel when the route keeps it', async () => {
    http.post.mockResolvedValue({});

    expect(await getReplacementPanel(config)).toBeUndefined();
  });

  test('keeps a by-value panel without calling the route', async () => {
    expect(
      await getReplacementPanel({
        savedVis: { type: 'vega', title: 'Vega', params: {}, data: { aggs: [], searchSource: {} } },
      })
    ).toBeUndefined();
    expect(http.post).not.toHaveBeenCalled();
  });

  test('keeps the panel without calling the route when no replacement is enabled', async () => {
    replacementEnabled = false;

    expect(await getReplacementPanel(config)).toBeUndefined();
    expect(http.post).not.toHaveBeenCalled();
  });
});
