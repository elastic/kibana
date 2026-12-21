/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render, screen, waitFor } from '@testing-library/react';
import type { AlertEpisode } from '@kbn/alerting-v2-episodes-ui/queries/episodes_query';
import type { RuleResponse } from '@kbn/alerting-v2-schemas';
import { I18nProvider } from '@kbn/i18n-react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { buildAlertRuleData } from '../../../common/alert_templates';
import type { CreateAlertRuleInput } from '../../../common/types/alerts';
import { DigitalExperienceEpisodeExtension } from './digital_experience_episode_extension';

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: jest.fn(),
}));

const makeRule = (input: CreateAlertRuleInput): RuleResponse => {
  const data = buildAlertRuleData(input, { spaceId: 'obs' });
  return {
    ...data,
    id: 'rule-1',
    version: 1,
    enabled: true,
    created_by: null,
    created_at: '2026-12-07T10:00:00.000Z',
    updated_by: null,
    updated_at: '2026-12-07T10:00:00.000Z',
  };
};

const makeEpisode = (data: Record<string, unknown> = {}): AlertEpisode => ({
  '@timestamp': '2026-12-07T12:15:00.000Z',
  'episode.id': 'ep-1',
  'episode.status': 'active',
  'rule.id': 'rule-1',
  group_hash: 'hash-1',
  first_timestamp: '2026-12-07T12:00:00.000Z',
  last_timestamp: '2026-12-07T12:15:00.000Z',
  duration: 900,
  episode_data: JSON.stringify(data),
});

const renderExtension = (props: React.ComponentProps<typeof DigitalExperienceEpisodeExtension>) =>
  render(<DigitalExperienceEpisodeExtension {...props} />, {
    wrapper: ({ children }) => (
      <I18nProvider>
        <EuiProvider>{children}</EuiProvider>
      </I18nProvider>
    ),
  });

describe('DigitalExperienceEpisodeExtension', () => {
  const post = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    post.mockResolvedValue({ sampleSessions: [] });
    jest.mocked(useKibana).mockReturnValue({
      services: {
        http: {
          basePath: {
            serverBasePath: '/kbn',
            prepend: (path: string) => `/kbn/s/obs${path}`,
          },
          post,
        },
      },
    } as never);
  });

  it('links a release regression to the measured day and environment, without sample sessions', async () => {
    const rule = makeRule({ templateId: 'release_regression', serviceName: 'shop', metric: 'cls' });
    const rangeFrom = '2026-12-06T12:15:00.000Z';
    const rangeTo = '2026-12-07T12:15:00.000Z';

    renderExtension({
      episode: makeEpisode({
        application: 'shop',
        environment: 'prod',
        current_version: '2',
        previous_version: '1',
        range_from: rangeFrom,
        range_to: rangeTo,
      }),
      rule,
    });

    const url = new URL(
      (await screen.findByTestId('digitalExperienceActiveAlertOpenView')).getAttribute('href') ??
        '',
      'https://kibana.example.com'
    );
    expect(url.pathname).toBe('/kbn/s/obs/app/digital_experience/shop');
    expect(url.searchParams.get('environment')).toBe('prod');
    expect(url.searchParams.get('rangeFrom')).toBe(rangeFrom);
    expect(url.searchParams.get('rangeTo')).toBe(rangeTo);
    expect(url.searchParams.has('filters')).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });

  it('returns null for rules without a Digital Experience view artifact', () => {
    const rule = {
      ...makeRule({ templateId: 'web_vital', serviceName: 'otel-shop' }),
      artifacts: [],
    };
    const { container } = renderExtension({ episode: makeEpisode(), rule, compressed: true });

    expect(container).toBeEmptyDOMElement();
    expect(post).not.toHaveBeenCalled();
  });

  it('renders Open view preserving rule filters, firing group, and time window, plus sample sessions and replay badges', async () => {
    post.mockResolvedValue({
      sampleSessions: [
        {
          sessionId: 'sess-replay-1234',
          hasReplay: true,
          sessionUrl: '/s/obs/app/digital_experience/otel-shop/sessions/sess-replay-1234',
          replayUrl:
            '/s/obs/app/digital_experience/otel-shop/sessions/sess-replay-1234?focus=replay',
        },
        {
          sessionId: 'sess-plain-5678',
          hasReplay: false,
          sessionUrl: '/s/obs/app/digital_experience/otel-shop/sessions/sess-plain-5678',
        },
      ],
    });

    const rule = makeRule({
      templateId: 'web_vital',
      serviceName: 'otel-shop',
      vital: 'lcp',
      environment: 'production',
      filters: { browser: [{ value: 'Chrome', exclude: false }] },
      groupBy: ['page'],
    });
    const episode = makeEpisode({
      application: 'otel-shop',
      page: '/checkout',
      range_from: '2026-12-07T12:00:00.000Z',
      range_to: '2026-12-07T12:15:00.000Z',
    });

    renderExtension({ episode, rule, compressed: true });

    const openView = screen.getByTestId('digitalExperienceActiveAlertOpenView');
    const href = openView.getAttribute('href') ?? '';
    expect(href).toMatch(/^\/kbn\/s\/obs\/app\/digital_experience\/otel-shop\?/);
    expect(href).toContain('environment=production');
    expect(href).toContain('rangeFrom=2026-12-07T12%3A00%3A00.000Z');
    expect(href).toContain('rangeTo=2026-12-07T12%3A15%3A00.000Z');
    expect(href).toContain('pageUrl');
    expect(href).toContain('Chrome');

    await waitFor(() => {
      expect(screen.getAllByTestId('digitalExperienceAlertSampleSessionLink')).toHaveLength(2);
    });
    expect(post).toHaveBeenCalledWith(
      '/internal/digital_experience/alerts/sample_sessions',
      expect.objectContaining({
        body: JSON.stringify({
          serviceName: 'otel-shop',
          environment: 'production',
          page: '/checkout',
          rangeFrom: '2026-12-07T12:00:00.000Z',
          rangeTo: '2026-12-07T12:15:00.000Z',
        }),
      })
    );
    expect(screen.getByTestId('digitalExperienceAlertSampleReplayLink')).toHaveAttribute(
      'href',
      '/kbn/s/obs/app/digital_experience/otel-shop/sessions/sess-replay-1234?focus=replay'
    );
  });

  it('links error_group_spike episodes to the Errors tab', async () => {
    const rule = makeRule({
      templateId: 'error_group_spike',
      serviceName: 'otel-shop',
      errorType: 'TypeError',
    });
    renderExtension({ episode: makeEpisode({ application: 'otel-shop' }), rule });

    expect(screen.getByTestId('digitalExperienceActiveAlertOpenView')).toHaveAttribute(
      'href',
      expect.stringContaining('/kbn/s/obs/app/digital_experience/otel-shop/errors?')
    );
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  });

  it('skips sample session fetches for mobile rules', () => {
    const rule = makeRule({
      templateId: 'mobile_crash_free_sessions',
      serviceName: 'shop-mobile',
      osName: 'Android',
      groupBy: ['version'],
    });
    renderExtension({
      episode: makeEpisode({ application: 'shop-mobile', version: '2.0.0' }),
      rule,
    });

    expect(screen.getByTestId('digitalExperienceActiveAlertOpenView')).toHaveAttribute(
      'href',
      expect.stringContaining('applicationType=mobile')
    );
    expect(post).not.toHaveBeenCalled();
  });
});
