/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { of } from 'rxjs';
import { coreMock } from '@kbn/core/public/mocks';
import type { LensXYOverlayMatchContext, LensXYOverlayProvider } from '@kbn/lens-common';
import type { LensPublicSetup } from '@kbn/lens-plugin/public';
import { MetricsExemplarsPlugin } from './plugin';

const context: LensXYOverlayMatchContext = {
  layers: [
    {
      type: 'esql',
      layerId: 'layer1',
      esql: 'TS metrics-* | STATS PERCENTILE(http.server.request.duration, 95) BY TBUCKET(100)',
    },
  ],
  executionContext: { type: 'dashboard' },
};

const startPlugin = ({
  isFeatureFlagEnabled,
  solution,
}: {
  isFeatureFlagEnabled: boolean;
  solution: 'oblt' | 'security' | 'es' | null;
}): LensXYOverlayProvider => {
  const registerXYOverlayProvider = jest.fn();
  const plugin = new MetricsExemplarsPlugin();
  plugin.setup(coreMock.createSetup(), {
    lens: { registerXYOverlayProvider } as unknown as LensPublicSetup,
  });

  const core = coreMock.createStart();
  core.featureFlags.getBooleanValue$.mockReturnValue(of(isFeatureFlagEnabled));
  core.chrome.getActiveSolutionNavId.mockReturnValue(solution);
  plugin.start(core);

  return registerXYOverlayProvider.mock.calls[0][0];
};

describe('MetricsExemplarsPlugin', () => {
  it('draws exemplars in the Observability solution with the feature flag on', () => {
    const provider = startPlugin({ isFeatureFlagEnabled: true, solution: 'oblt' });
    expect(provider.isApplicable(context, context.layers[0])).toBe(true);
  });

  it('does not draw exemplars with the feature flag off', () => {
    const provider = startPlugin({ isFeatureFlagEnabled: false, solution: 'oblt' });
    expect(provider.isApplicable(context, context.layers[0])).toBe(false);
  });

  it.each([
    ['a Security space or project', 'security'],
    ['a Search space or project', 'es'],
    ['a classic space', null],
  ] as const)('does not draw exemplars in %s', (_, solution) => {
    const provider = startPlugin({ isFeatureFlagEnabled: true, solution });
    expect(provider.isApplicable(context, context.layers[0])).toBe(false);
  });
});
