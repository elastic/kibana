/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import type { AlertEpisode } from '@kbn/alerting-v2-episodes-ui/queries/episodes_query';
import {
  buildApmEpisodeUrl,
  createOpenInApmAction,
  OPEN_IN_APM_EPISODE_ACTION_ID,
} from './open_in_apm';

const makeNativeEpisode = (
  episodeData: Record<string, unknown> | null,
  overrides: Partial<AlertEpisode> = {}
): AlertEpisode =>
  ({
    'episode.id': 'ep-1',
    'rule.id': 'rule-1',
    episode_data: episodeData ? JSON.stringify(episodeData) : null,
    ...overrides,
  }) as unknown as AlertEpisode;

const makeClassicEpisode = (): AlertEpisode =>
  ({
    'episode.id': 'a1',
    'rule.id': 'rule-v1',
    source_id: 'v1',
    episode_data: JSON.stringify({ 'service.name': 'checkout' }),
  }) as unknown as AlertEpisode;

describe('createOpenInApmAction', () => {
  let openSpy: jest.SpyInstance;

  const setup = (basePath = '/s/space') => {
    const { http } = coreMock.createStart({ basePath });
    const action = createOpenInApmAction({ http });
    return { http, action };
  };

  beforeEach(() => {
    openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);
  });

  afterEach(() => {
    openSpy.mockRestore();
  });

  describe('buildApmEpisodeUrl', () => {
    const prepend = (p: string) => `/s/space${p}`;

    it('links to service overview with environment and transactionType', () => {
      const episode = makeNativeEpisode({
        'service.name': 'checkout-service',
        'service.environment': 'production',
        'transaction.type': 'request',
      });

      expect(buildApmEpisodeUrl(episode, prepend)).toBe(
        '/s/space/app/apm/services/checkout-service?environment=production&transactionType=request'
      );
    });

    it('defaults environment to ENVIRONMENT_ALL when service.environment is absent', () => {
      const episode = makeNativeEpisode({ service: { name: 'payments api' } });

      expect(buildApmEpisodeUrl(episode, prepend)).toBe(
        '/s/space/app/apm/services/payments%20api?environment=ENVIRONMENT_ALL'
      );
    });

    it('links to dependencies when span.destination.service.resource is present', () => {
      const episode = makeNativeEpisode({
        'service.name': 'checkout',
        'service.environment': 'staging',
        'span.destination.service.resource': 'postgresql',
      });

      expect(buildApmEpisodeUrl(episode, prepend)).toBe(
        '/s/space/app/apm/services/checkout/dependencies?environment=staging'
      );
    });

    it('links to service overview for error alerts without relying on metric column aliases', () => {
      const episode = makeNativeEpisode({
        'service.name': 'checkout',
        'service.environment': 'production',
        errors: 42,
      });

      expect(buildApmEpisodeUrl(episode, prepend)).toBe(
        '/s/space/app/apm/services/checkout?environment=production'
      );
    });

    it('includes padded rangeFrom and rangeTo when episode timestamps are present', () => {
      const episode = makeNativeEpisode(
        {
          'service.name': 'checkout',
          'service.environment': 'production',
        },
        {
          first_timestamp: '2026-12-14T10:00:00.000Z',
          last_timestamp: '2026-12-14T10:30:00.000Z',
        }
      );

      expect(buildApmEpisodeUrl(episode, prepend)).toBe(
        '/s/space/app/apm/services/checkout?environment=production&rangeFrom=2026-12-14T09%3A45%3A00.000Z&rangeTo=2026-12-14T10%3A45%3A00.000Z'
      );
    });

    it('returns undefined when service.name is missing or for classic episodes', () => {
      expect(
        buildApmEpisodeUrl(makeNativeEpisode({ 'host.name': 'web-01' }), prepend)
      ).toBeUndefined();
      expect(buildApmEpisodeUrl(makeNativeEpisode(null), prepend)).toBeUndefined();
      expect(buildApmEpisodeUrl(makeClassicEpisode(), prepend)).toBeUndefined();
    });
  });

  describe('action contract', () => {
    it('is compatible only with a single native episode containing service.name', () => {
      const { action } = setup();
      const apmEp = makeNativeEpisode({ 'service.name': 'checkout' });

      expect(action.id).toBe(OPEN_IN_APM_EPISODE_ACTION_ID);
      expect(action.isNavigationAction).toBe(true);
      expect(action.supportsBulk).toBe(false);
      expect(action.enforcesOwnPrivileges).toBe(true);

      expect(action.isCompatible({ episodes: [apmEp] })).toBe(true);
      expect(action.isCompatible({ episodes: [apmEp, apmEp] })).toBe(false);
      expect(action.isCompatible({ episodes: [makeNativeEpisode({ 'host.name': 'h1' })] })).toBe(
        false
      );
      expect(action.isCompatible({ episodes: [makeClassicEpisode()] })).toBe(false);
    });

    it('opens the resolved APM URL in a new tab on execute', () => {
      const { action } = setup('/s/obs');
      const apmEp = makeNativeEpisode({
        'service.name': 'checkout',
        'service.environment': 'prod',
        'transaction.type': 'request',
      });

      action.execute({ episodes: [apmEp] });

      expect(openSpy).toHaveBeenCalledWith(
        '/s/obs/app/apm/services/checkout?environment=prod&transactionType=request',
        '_blank',
        'noopener,noreferrer'
      );
    });
  });
});
