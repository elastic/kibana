/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Capabilities } from '@kbn/core/public';
import { uiSettingsServiceMock } from '@kbn/core/public/mocks';
import { DISCOVER_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import { ENABLE_ESQL } from '@kbn/esql-utils';
import { sharePluginMock } from '@kbn/share-plugin/public/mocks';
import {
  DISCOVER_CONTEXT_HALF_WINDOW_MINUTES,
  canOpenDiscover,
  getDiscoverHrefForAlertEventsHistory,
  getDiscoverHrefForRuleAndAlertTimestamp,
  getDiscoverHrefForRuleQuery,
  getDiscoverTimeRangeAroundTimestamp,
} from './discover_href_for_alert';

const getCapabilities = (show: boolean) => ({ discover_v2: { show } }) as unknown as Capabilities;
const defaultUiSettingsGet = (key: string) => (key === ENABLE_ESQL ? true : false);

describe('getDiscoverTimeRangeAroundTimestamp', () => {
  it('returns undefined for missing or invalid timestamps', () => {
    expect(getDiscoverTimeRangeAroundTimestamp(undefined)).toBeUndefined();
    expect(getDiscoverTimeRangeAroundTimestamp('')).toBeUndefined();
    expect(getDiscoverTimeRangeAroundTimestamp('not-a-date')).toBeUndefined();
    expect(getDiscoverTimeRangeAroundTimestamp(NaN)).toBeUndefined();
  });

  it('accepts epoch milliseconds', () => {
    expect(getDiscoverTimeRangeAroundTimestamp(Date.parse('2024-06-15T12:00:00.000Z'))).toEqual({
      from: '2024-06-15T11:45:00.000Z',
      to: '2024-06-15T12:15:00.000Z',
    });
  });

  it('returns a ± window in ISO form around the anchor', () => {
    const anchor = '2024-06-15T12:00:00.000Z';
    const range = getDiscoverTimeRangeAroundTimestamp(anchor);
    expect(range).toEqual({
      from: '2024-06-15T11:45:00.000Z',
      to: '2024-06-15T12:15:00.000Z',
    });
    expect(DISCOVER_CONTEXT_HALF_WINDOW_MINUTES).toBe(15);
  });
});

describe('getDiscoverHrefForRuleQuery', () => {
  const timeRange = { from: 'now-7d', to: 'now' };
  const getRedirectUrl = jest.fn(() => '/app/discover#/?_a=...');
  const share = sharePluginMock.createStartContract();
  const uiSettings = uiSettingsServiceMock.createStartContract();
  (uiSettings.get as jest.Mock).mockImplementation((key: string) =>
    key === ENABLE_ESQL ? true : false
  );

  beforeEach(() => {
    jest.clearAllMocks();
    share.url.locators.get = jest.fn().mockReturnValue({
      getRedirectUrl,
    });
  });

  it('returns undefined when rule ES|QL is missing or blank', () => {
    expect(
      getDiscoverHrefForRuleQuery({
        share,
        capabilities: getCapabilities(true),
        uiSettings,
        timeRange,
        ruleEsql: undefined,
      })
    ).toBeUndefined();
    expect(
      getDiscoverHrefForRuleQuery({
        share,
        capabilities: getCapabilities(true),
        uiSettings,
        timeRange,
        ruleEsql: '   ',
      })
    ).toBeUndefined();
    expect(share.url.locators.get).not.toHaveBeenCalled();
  });

  it('returns a URL from the Discover locator when all gates pass', () => {
    const href = getDiscoverHrefForRuleQuery({
      share,
      capabilities: getCapabilities(true),
      uiSettings,
      timeRange,
      ruleEsql: 'FROM logs | LIMIT 10',
    });

    expect(href).toBe('/app/discover#/?_a=...');
    expect(share.url.locators.get).toHaveBeenCalledWith(DISCOVER_APP_LOCATOR);
    expect(getRedirectUrl).toHaveBeenCalledWith({
      timeRange,
      query: { esql: 'FROM logs | LIMIT 10' },
    });
  });

  it('returns undefined when ES|QL is disabled in UI settings', () => {
    (uiSettings.get as jest.Mock).mockImplementation((key: string) =>
      key === ENABLE_ESQL ? false : defaultUiSettingsGet(key)
    );

    expect(
      getDiscoverHrefForRuleQuery({
        share,
        capabilities: getCapabilities(true),
        uiSettings,
        timeRange,
        ruleEsql: 'FROM logs | LIMIT 10',
      })
    ).toBeUndefined();
    expect(share.url.locators.get).not.toHaveBeenCalled();
  });

  it('returns undefined when Discover is not allowed', () => {
    expect(
      getDiscoverHrefForRuleQuery({
        share,
        capabilities: getCapabilities(false),
        uiSettings,
        timeRange,
        ruleEsql: 'FROM logs | LIMIT 10',
      })
    ).toBeUndefined();
    expect(share.url.locators.get).not.toHaveBeenCalled();
  });
});

describe('getDiscoverHrefForAlertEventsHistory', () => {
  const getRedirectUrl = jest.fn(() => '/app/discover#/?_a=...');
  const share = sharePluginMock.createStartContract();
  const uiSettings = uiSettingsServiceMock.createStartContract();
  (uiSettings.get as jest.Mock).mockImplementation((key: string) =>
    key === ENABLE_ESQL ? true : false
  );

  beforeEach(() => {
    jest.clearAllMocks();
    share.url.locators.get = jest.fn().mockReturnValue({
      getRedirectUrl,
    });
  });

  it('builds a Discover URL for the episode event history', () => {
    const href = getDiscoverHrefForAlertEventsHistory({
      share,
      capabilities: getCapabilities(true),
      uiSettings,
      episodeId: 'episode-"one"',
      episodeStart: '2026-04-23T00:00:00.000Z',
      spaceId: 'space-one',
    });

    expect(href).toBe('/app/discover#/?_a=...');
    expect(getRedirectUrl).toHaveBeenCalledWith({
      timeRange: { from: '2026-04-23T00:00:00.000Z', to: 'now' },
      query: {
        esql: `FROM .rule-events
| WHERE space_id == "space-one"
  AND type == "alert"
  AND episode.id == "episode-\\"one\\""
| SORT @timestamp ASC`,
      },
    });
  });

  it('returns undefined when ES|QL is disabled', () => {
    (uiSettings.get as jest.Mock).mockImplementation(() => false);

    try {
      expect(
        getDiscoverHrefForAlertEventsHistory({
          share,
          capabilities: getCapabilities(true),
          uiSettings,
          episodeId: 'episode-one',
          episodeStart: '2026-04-23T00:00:00.000Z',
          spaceId: 'space-one',
        })
      ).toBeUndefined();
      expect(share.url.locators.get).not.toHaveBeenCalled();
    } finally {
      (uiSettings.get as jest.Mock).mockImplementation((key: string) => key === ENABLE_ESQL);
    }
  });

  it('canOpenDiscover is false without Discover access', () => {
    expect(canOpenDiscover({ share, capabilities: getCapabilities(false), uiSettings })).toBe(
      false
    );
    expect(share.url.locators.get).not.toHaveBeenCalled();
    expect(canOpenDiscover({ share, capabilities: getCapabilities(true), uiSettings })).toBe(true);
  });
});

describe('getDiscoverHrefForRuleAndAlertTimestamp', () => {
  const getRedirectUrl = jest.fn(() => '/app/discover#/?_a=...');
  const share = sharePluginMock.createStartContract();
  const uiSettings = uiSettingsServiceMock.createStartContract();
  (uiSettings.get as jest.Mock).mockImplementation((key: string) =>
    key === ENABLE_ESQL ? true : false
  );

  beforeEach(() => {
    jest.clearAllMocks();
    share.url.locators.get = jest.fn().mockReturnValue({
      getRedirectUrl,
    });
  });

  it('returns undefined when alert timestamp is invalid', () => {
    expect(
      getDiscoverHrefForRuleAndAlertTimestamp({
        share,
        capabilities: getCapabilities(true),
        uiSettings,
        ruleEsql: 'FROM logs | LIMIT 10',
        alertIsoTimestamp: undefined,
      })
    ).toBeUndefined();
    expect(share.url.locators.get).not.toHaveBeenCalled();
  });

  it('builds URL with ±30m range around the alert timestamp', () => {
    const href = getDiscoverHrefForRuleAndAlertTimestamp({
      share,
      capabilities: getCapabilities(true),
      uiSettings,
      ruleEsql: 'FROM logs | LIMIT 10',
      alertIsoTimestamp: '2024-06-15T12:00:00.000Z',
    });
    expect(href).toBe('/app/discover#/?_a=...');
    expect(getRedirectUrl).toHaveBeenCalledWith({
      timeRange: { from: '2024-06-15T11:45:00.000Z', to: '2024-06-15T12:15:00.000Z' },
      query: { esql: 'FROM logs | LIMIT 10' },
    });
  });
});
