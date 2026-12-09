/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import {
  ALERT_INDEX_PATTERN,
  ALERT_RULE_PARAMETERS,
  ALERT_RULE_TYPE_ID,
  ALERT_URL,
  ES_QUERY_ID,
  INDEX_THRESHOLD_ID,
  LOG_THRESHOLD_ALERT_TYPE_ID,
} from '@kbn/rule-data-utils';
import { useDiscoverUrl } from './use_discover_url';
import { useKibana } from '../../../../utils/kibana_react';
import type { TopAlert } from '../../../../typings/alerts';

jest.mock('../../../../utils/kibana_react', () => ({
  useKibana: jest.fn(),
}));

const CUSTOM_RANGE_RULE_TYPE_ID = 'test.custom_range';
const CUSTOM_TIME_RANGE = { from: '2026-11-20T09:00:00.000Z', to: '2026-11-20T10:05:00.000Z' };

jest.mock('../../../../discover_link_resolvers', () => {
  const actual = jest.requireActual('../../../../discover_link_resolvers');
  return {
    OBSERVABILITY_DISCOVER_LINK_RESOLVERS: {
      ...actual.OBSERVABILITY_DISCOVER_LINK_RESOLVERS,
      'test.custom_range': () => ({
        locatorParams: {
          dataViewId: 'custom-range-data-view',
          timeRange: { from: '2026-11-20T09:00:00.000Z', to: '2026-11-20T10:05:00.000Z' },
        },
      }),
    },
  };
});

const mockGetRedirectUrl = jest.fn();
const useKibanaMock = jest.mocked(useKibana);

const ALERT_START = Date.parse('2026-11-20T10:00:00.000Z');
const EXPECTED_TIME_RANGE = {
  from: '2026-11-20T09:45:00.000Z',
  to: '2026-11-20T10:15:00.000Z',
};

const makeAlert = (fields: Record<string, unknown>) =>
  ({ start: ALERT_START, fields }) as unknown as TopAlert;

const mockServices = (discover: unknown) =>
  useKibanaMock.mockReturnValue({ services: { discover } } as unknown as ReturnType<
    typeof useKibana
  >);

describe('useDiscoverUrl', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockServices({ locator: { getRedirectUrl: mockGetRedirectUrl } });
    mockGetRedirectUrl.mockReturnValue('discover-url');
  });

  it('returns null without an alert', () => {
    const { result } = renderHook(() => useDiscoverUrl({ alert: null }));

    expect(result.current.discoverUrl).toBeNull();
  });

  it('returns null for rule types without a resolver', () => {
    const { result } = renderHook(() =>
      useDiscoverUrl({ alert: makeAlert({ [ALERT_RULE_TYPE_ID]: 'some_unsupported_rule' }) })
    );

    expect(result.current.discoverUrl).toBeNull();
    expect(mockGetRedirectUrl).not.toHaveBeenCalled();
  });

  it('returns the link the ES query rule stored on the alert', () => {
    const { result } = renderHook(() =>
      useDiscoverUrl({
        alert: makeAlert({
          [ALERT_RULE_TYPE_ID]: ES_QUERY_ID,
          [ALERT_URL]: '/app/discover#/view/some-saved-search',
        }),
      })
    );

    expect(result.current.discoverUrl).toBe('/app/discover#/view/some-saved-search');
    expect(mockGetRedirectUrl).not.toHaveBeenCalled();
  });

  it('opens Observability rule targets around the alert start', () => {
    const { result } = renderHook(() =>
      useDiscoverUrl({
        alert: makeAlert({
          [ALERT_RULE_TYPE_ID]: LOG_THRESHOLD_ALERT_TYPE_ID,
          [ALERT_INDEX_PATTERN]: 'logs-*',
        }),
      })
    );

    expect(mockGetRedirectUrl).toHaveBeenCalledWith({
      dataViewSpec: { title: 'logs-*', timeFieldName: '@timestamp' },
      timeRange: EXPECTED_TIME_RANGE,
    });
    expect(result.current.discoverUrl).toBe('discover-url');
  });

  it('opens index threshold rule targets around the alert start', () => {
    renderHook(() =>
      useDiscoverUrl({
        alert: makeAlert({
          [ALERT_RULE_TYPE_ID]: INDEX_THRESHOLD_ID,
          [ALERT_RULE_PARAMETERS]: { index: ['logs-a'], timeField: '@timestamp', groupBy: 'all' },
        }),
      })
    );

    expect(mockGetRedirectUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        dataViewSpec: expect.objectContaining({ title: 'logs-a' }),
        timeRange: EXPECTED_TIME_RANGE,
      })
    );
  });

  it('opens without a time range when the alert start is invalid', () => {
    const { result } = renderHook(() =>
      useDiscoverUrl({
        alert: {
          start: NaN,
          fields: {
            [ALERT_RULE_TYPE_ID]: LOG_THRESHOLD_ALERT_TYPE_ID,
            [ALERT_INDEX_PATTERN]: 'logs-*',
          },
        } as unknown as TopAlert,
      })
    );

    expect(mockGetRedirectUrl).toHaveBeenCalledWith({
      dataViewSpec: { title: 'logs-*', timeFieldName: '@timestamp' },
      timeRange: undefined,
    });
    expect(result.current.discoverUrl).toBe('discover-url');
  });

  it('keeps the time range the resolver provides', () => {
    renderHook(() =>
      useDiscoverUrl({ alert: makeAlert({ [ALERT_RULE_TYPE_ID]: CUSTOM_RANGE_RULE_TYPE_ID }) })
    );

    expect(mockGetRedirectUrl).toHaveBeenCalledWith({
      dataViewId: 'custom-range-data-view',
      timeRange: CUSTOM_TIME_RANGE,
    });
  });

  it('returns null for locator targets when Discover is unavailable', () => {
    mockServices(undefined);

    const { result } = renderHook(() =>
      useDiscoverUrl({
        alert: makeAlert({
          [ALERT_RULE_TYPE_ID]: LOG_THRESHOLD_ALERT_TYPE_ID,
          [ALERT_INDEX_PATTERN]: 'logs-*',
        }),
      })
    );

    expect(result.current.discoverUrl).toBeNull();
  });
});
