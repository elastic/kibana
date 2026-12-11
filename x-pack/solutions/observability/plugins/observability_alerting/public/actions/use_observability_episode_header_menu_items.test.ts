/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { AlertEpisode } from '@kbn/alerting-v2-episodes-ui/queries/episodes_query';
import { OPEN_IN_APM, OPEN_IN_APM_EPISODE_ACTION_ID } from '@kbn/observability-plugin/public';
import { useInvestigateEpisodeHeaderMenuItems } from './use_investigate_episode_header_menu_items';
import { useObservabilityEpisodeHeaderMenuItems } from './use_observability_episode_header_menu_items';

jest.mock('@kbn/observability-plugin/public', () => ({
  ...jest.requireActual('@kbn/observability-plugin/public/episode_actions/open_in_apm'),
}));
jest.mock('./use_investigate_episode_header_menu_items', () => ({
  useInvestigateEpisodeHeaderMenuItems: jest.fn(() => []),
}));
jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({
    services: {
      http: { basePath: { prepend: (path: string) => `/s/obs${path}` } },
    },
  }),
}));

const mockUseInvestigate = jest.mocked(useInvestigateEpisodeHeaderMenuItems);

describe('useObservabilityEpisodeHeaderMenuItems', () => {
  let openSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseInvestigate.mockReturnValue([]);
    openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);
  });

  afterEach(() => {
    openSpy.mockRestore();
  });

  it('adds Open in APM header action when episode carries service.name', () => {
    const episode = {
      'episode.id': 'ep-1',
      episode_data: JSON.stringify({
        'service.name': 'checkout',
        'service.environment': 'production',
        'transaction.type': 'request',
      }),
    } as unknown as AlertEpisode;

    const { result } = renderHook(() => useObservabilityEpisodeHeaderMenuItems(episode));

    expect(result.current).toHaveLength(1);
    expect(result.current[0]).toMatchObject({
      id: OPEN_IN_APM_EPISODE_ACTION_ID,
      label: OPEN_IN_APM,
      overflow: false,
      href: '/s/obs/app/apm/services/checkout?environment=production&transactionType=request',
      testId: 'episodeDetailsOpenInApm',
    });

    result.current[0].run?.();
    expect(openSpy).toHaveBeenCalledWith(
      '/s/obs/app/apm/services/checkout?environment=production&transactionType=request',
      '_blank',
      'noopener,noreferrer'
    );
  });

  it('omits Open in APM when episode is undefined or has no service.name', () => {
    const nonApmEpisode = {
      'episode.id': 'ep-2',
      episode_data: JSON.stringify({ 'host.name': 'web-01' }),
    } as unknown as AlertEpisode;

    expect(
      renderHook(() => useObservabilityEpisodeHeaderMenuItems(undefined)).result.current
    ).toEqual([]);
    expect(
      renderHook(() => useObservabilityEpisodeHeaderMenuItems(nonApmEpisode)).result.current
    ).toEqual([]);
  });

  it('preserves investigate header items alongside Open in APM', () => {
    const investigateItem = {
      id: 'OBSERVABILITY_ALERTING_INVESTIGATION_HEADER',
      label: 'Investigate',
      iconType: 'inspect' as const,
      run: jest.fn(),
    };
    mockUseInvestigate.mockReturnValue([investigateItem]);
    const episode = {
      'episode.id': 'ep-1',
      episode_data: JSON.stringify({ 'service.name': 'checkout' }),
    } as unknown as AlertEpisode;

    const { result } = renderHook(() => useObservabilityEpisodeHeaderMenuItems(episode));

    expect(result.current.map((item) => item.id)).toEqual([
      'OBSERVABILITY_ALERTING_INVESTIGATION_HEADER',
      OPEN_IN_APM_EPISODE_ACTION_ID,
    ]);
  });
});
