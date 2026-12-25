/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { of } from 'rxjs';
import { waitFor } from '@testing-library/react';
import { coreMock } from '@kbn/core/public/mocks';
import type { LensXYOverlayMatchContext, LensXYOverlayProvider } from '@kbn/lens-common';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import type { LensPublicSetup } from '@kbn/lens-plugin/public';
import type { LogsDataAccessPluginStart } from '@kbn/logs-data-access-plugin/public';
import { openExemplarFlyout } from './exemplar_flyout';
import { MetricsExemplarsPlugin, type MetricsExemplarsStartDependencies } from './plugin';
import { METRICS_EXEMPLARS_INSPECTED_EVENT_TYPE } from './telemetry';

jest.mock('./exemplar_flyout', () => ({ openExemplarFlyout: jest.fn() }));

const context: LensXYOverlayMatchContext = {
  layers: [
    {
      layerId: 'layer1',
      esql: 'TS metrics-* | STATS PERCENTILE(http.server.request.duration, 95) BY TBUCKET(100)',
    },
  ],
  executionContext: { type: 'dashboard' },
};

const dataViewsMock = {
  create: jest.fn().mockResolvedValue({ id: 'exemplars' }),
} as unknown as DataViewsPublicPluginStart;

const datum = { '@timestamp': '2026-11-06T11:24:40.964Z', value: 0.015, trace_id: 'abc' };

const startPlugin = ({
  isFeatureFlagEnabled = true,
  solution = 'oblt',
  deps = {},
}: {
  isFeatureFlagEnabled?: boolean;
  solution?: 'oblt' | 'security' | 'es' | null;
  deps?: Partial<MetricsExemplarsStartDependencies>;
} = {}) => {
  const registerXYOverlayProvider = jest.fn();
  const plugin = new MetricsExemplarsPlugin();
  const coreSetup = coreMock.createSetup();
  plugin.setup(coreSetup, {
    lens: { registerXYOverlayProvider } as unknown as LensPublicSetup,
  });

  const core = coreMock.createStart();
  core.featureFlags.getBooleanValue$.mockReturnValue(of(isFeatureFlagEnabled));
  core.chrome.getActiveSolutionNavId.mockReturnValue(solution);
  plugin.start(core, { dataViews: dataViewsMock, ...deps });

  const provider: LensXYOverlayProvider = registerXYOverlayProvider.mock.calls[0][0];
  return { coreSetup, core, provider };
};

describe('MetricsExemplarsPlugin', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('draws exemplars in the Observability solution with the feature flag on', () => {
    const { provider } = startPlugin({ isFeatureFlagEnabled: true, solution: 'oblt' });
    expect(provider.isApplicable(context, context.layers[0])).toBe(true);
  });

  it('does not draw exemplars with the feature flag off', () => {
    const { provider } = startPlugin({ isFeatureFlagEnabled: false, solution: 'oblt' });
    expect(provider.isApplicable(context, context.layers[0])).toBe(false);
  });

  it.each([
    ['a Security space or project', 'security'],
    ['a Search space or project', 'es'],
    ['a classic space', null],
  ] as const)('does not draw exemplars in %s', (_, solution) => {
    const { provider } = startPlugin({ isFeatureFlagEnabled: true, solution });
    expect(provider.isApplicable(context, context.layers[0])).toBe(false);
  });

  it('opens the flyout with the clicked exemplar', async () => {
    const { core, provider } = startPlugin();

    provider.onPointClick?.({ providerId: provider.id, layerId: 'layer1', datum });

    await waitFor(() =>
      expect(openExemplarFlyout).toHaveBeenCalledWith(
        core,
        { timestamp: datum['@timestamp'], value: datum.value, fields: datum },
        { apm: { traces: undefined, errors: undefined }, logs: undefined },
        dataViewsMock
      )
    );
  });

  it('reports the clicked exemplar to telemetry', () => {
    const { coreSetup, provider } = startPlugin();

    provider.onPointClick?.({ providerId: provider.id, layerId: 'layer1', datum });

    expect(coreSetup.analytics.registerEventType).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: METRICS_EXEMPLARS_INSPECTED_EVENT_TYPE })
    );
    expect(coreSetup.analytics.reportEvent).toHaveBeenCalledWith(
      METRICS_EXEMPLARS_INSPECTED_EVENT_TYPE,
      { has_trace: false }
    );
  });

  it('passes the log sources to the flyout when logs data access is available', async () => {
    const logsDataAccess = {
      services: {
        logSourcesService: { getFlattenedLogSources: jest.fn().mockResolvedValue('logs-*') },
      },
    } as unknown as LogsDataAccessPluginStart;
    const { provider } = startPlugin({ deps: { logsDataAccess } });

    provider.onPointClick?.({ providerId: provider.id, layerId: 'layer1', datum });

    await waitFor(() =>
      expect(openExemplarFlyout).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ logs: 'logs-*' }),
        dataViewsMock
      )
    );
  });
});
