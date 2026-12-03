/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ALERT_END,
  ALERT_INSTANCE_ID,
  ALERT_RULE_PARAMETERS,
  ALERT_RULE_TYPE_ID,
  ALERT_START,
  ALERT_URL,
  ES_QUERY_ID,
  INDEX_THRESHOLD_ID,
  OBSERVABILITY_THRESHOLD_RULE_TYPE_ID,
  TIMESTAMP,
} from '@kbn/rule-data-utils';
import {
  getClassicAlertDiscoverTarget,
  hasDiscoverLinkResolver,
  INDEX_THRESHOLD_ADHOC_DATA_VIEW_ID,
  STACK_DISCOVER_LINK_RESOLVERS,
} from './get_classic_alert_discover_target';

const resolve = (alert: Record<string, unknown>) =>
  getClassicAlertDiscoverTarget(alert, STACK_DISCOVER_LINK_RESOLVERS);

describe('getClassicAlertDiscoverTarget', () => {
  describe('ES query rule', () => {
    it('returns the Discover link the rule stored on the alert', () => {
      expect(
        resolve({
          [ALERT_RULE_TYPE_ID]: ES_QUERY_ID,
          [ALERT_URL]: '/s/default/app/r?l=DISCOVER_APP_LOCATOR',
        })
      ).toEqual({ url: '/s/default/app/r?l=DISCOVER_APP_LOCATOR' });
    });

    it('returns undefined when the alert has no stored link', () => {
      expect(resolve({ [ALERT_RULE_TYPE_ID]: ES_QUERY_ID })).toBeUndefined();
    });
  });

  describe('index threshold rule', () => {
    const baseParams = {
      index: ['logs-a', 'logs-b'],
      timeField: 'event.ingested',
      groupBy: 'top',
      termField: 'host.name',
    };
    const DATA_VIEW_SPEC = {
      id: INDEX_THRESHOLD_ADHOC_DATA_VIEW_ID,
      title: 'logs-a,logs-b',
      timeFieldName: 'event.ingested',
    };

    it('opens the rule indices, KQL filter and the alert group', () => {
      expect(
        resolve({
          [ALERT_RULE_TYPE_ID]: INDEX_THRESHOLD_ID,
          [ALERT_INSTANCE_ID]: 'web-1',
          [ALERT_RULE_PARAMETERS]: { ...baseParams, filterKuery: 'log.level: "error"' },
        })
      ).toEqual({
        locatorParams: {
          dataViewSpec: DATA_VIEW_SPEC,
          query: { query: 'log.level: "error"', language: 'kuery' },
          filters: [
            {
              meta: { index: INDEX_THRESHOLD_ADHOC_DATA_VIEW_ID },
              query: { match_phrase: { 'host.name': 'web-1' } },
            },
          ],
        },
      });
    });

    it('skips the group filter for multi-term groups, whose instance id joins the values', () => {
      expect(
        resolve({
          [ALERT_RULE_TYPE_ID]: INDEX_THRESHOLD_ID,
          [ALERT_INSTANCE_ID]: 'web-1,us-east',
          [ALERT_RULE_PARAMETERS]: { ...baseParams, termField: ['host.name', 'cloud.region'] },
        })
      ).toEqual({
        locatorParams: {
          dataViewSpec: DATA_VIEW_SPEC,
          filters: [],
        },
      });
    });

    it('keeps the group filter when a term field is set with groupBy all, as the executor groups', () => {
      expect(
        resolve({
          [ALERT_RULE_TYPE_ID]: INDEX_THRESHOLD_ID,
          [ALERT_INSTANCE_ID]: 'web-1',
          [ALERT_RULE_PARAMETERS]: { ...baseParams, groupBy: 'all' },
        })
      ).toMatchObject({
        locatorParams: { filters: [{ query: { match_phrase: { 'host.name': 'web-1' } } }] },
      });
    });

    it('skips the group filter when the rule aggregates all documents', () => {
      expect(
        resolve({
          [ALERT_RULE_TYPE_ID]: INDEX_THRESHOLD_ID,
          [ALERT_INSTANCE_ID]: 'all documents',
          [ALERT_RULE_PARAMETERS]: { ...baseParams, groupBy: 'all', termField: undefined },
        })
      ).toEqual({
        locatorParams: {
          dataViewSpec: DATA_VIEW_SPEC,
          filters: [],
        },
      });
    });

    const ALERT_STARTED = '2026-11-20T12:00:00.000Z';

    it('covers the rule lookback and maximum query delay before the alert start, anchored at the start once recovered', () => {
      const target = resolve({
        [ALERT_RULE_TYPE_ID]: INDEX_THRESHOLD_ID,
        [ALERT_START]: ALERT_STARTED,
        [TIMESTAMP]: '2026-11-20T14:00:00.000Z',
        [ALERT_END]: '2026-11-20T13:30:00.000Z',
        [ALERT_RULE_PARAMETERS]: { ...baseParams, timeWindowSize: 1, timeWindowUnit: 'h' },
      });

      expect(target).toMatchObject({
        locatorParams: {
          timeRange: { from: '2026-11-20T10:59:00.000Z', to: '2026-11-20T12:15:00.000Z' },
        },
      });
    });

    it('measures day lookbacks as elapsed 24 hour periods', () => {
      const target = resolve({
        [ALERT_RULE_TYPE_ID]: INDEX_THRESHOLD_ID,
        [ALERT_START]: '2026-03-09T12:00:00.000Z',
        [ALERT_RULE_PARAMETERS]: { ...baseParams, timeWindowSize: 1, timeWindowUnit: 'd' },
      });

      expect(target).toMatchObject({
        locatorParams: {
          timeRange: { from: '2026-03-08T11:59:00.000Z', to: '2026-03-09T12:15:00.000Z' },
        },
      });
    });

    it.each([
      ['fits the default window', { timeWindowSize: 14, timeWindowUnit: 'm' }, ALERT_STARTED],
      ['has an unknown unit', { timeWindowSize: 1, timeWindowUnit: 'w' }, ALERT_STARTED],
      ['has no size', { timeWindowUnit: 'h' }, ALERT_STARTED],
      [
        'comes from an alert without a start',
        { timeWindowSize: 1, timeWindowUnit: 'h' },
        undefined,
      ],
    ])('leaves the time range to the caller when the lookback %s', (_, window, start) => {
      const target = resolve({
        [ALERT_RULE_TYPE_ID]: INDEX_THRESHOLD_ID,
        [ALERT_START]: start,
        [ALERT_RULE_PARAMETERS]: { ...baseParams, ...window },
      });

      expect(target).toBeDefined();
      expect(target).not.toHaveProperty('locatorParams.timeRange');
    });

    it('returns undefined without indices or a time field', () => {
      expect(
        resolve({
          [ALERT_RULE_TYPE_ID]: INDEX_THRESHOLD_ID,
          [ALERT_RULE_PARAMETERS]: { index: [], timeField: 'event.ingested' },
        })
      ).toBeUndefined();
      expect(
        resolve({
          [ALERT_RULE_TYPE_ID]: INDEX_THRESHOLD_ID,
          [ALERT_RULE_PARAMETERS]: { index: 'logs-a' },
        })
      ).toBeUndefined();
    });
  });

  it('returns undefined for rule types without a resolver', () => {
    expect(resolve({ [ALERT_RULE_TYPE_ID]: OBSERVABILITY_THRESHOLD_RULE_TYPE_ID })).toBeUndefined();
  });

  it('uses resolvers contributed for other rule types', () => {
    const alert = { [ALERT_RULE_TYPE_ID]: 'host.rule' };
    const hostResolver = jest.fn(() => ({ url: '/app/discover#/host' }));

    expect(
      getClassicAlertDiscoverTarget(alert, {
        ...STACK_DISCOVER_LINK_RESOLVERS,
        'host.rule': hostResolver,
      })
    ).toEqual({ url: '/app/discover#/host' });
    expect(hostResolver).toHaveBeenCalledWith(alert);
  });
});

describe('hasDiscoverLinkResolver', () => {
  it('only matches own rule type keys', () => {
    expect(hasDiscoverLinkResolver(STACK_DISCOVER_LINK_RESOLVERS, ES_QUERY_ID)).toBe(true);
    expect(hasDiscoverLinkResolver(STACK_DISCOVER_LINK_RESOLVERS, 'toString')).toBe(false);
    expect(hasDiscoverLinkResolver(STACK_DISCOVER_LINK_RESOLVERS, undefined)).toBe(false);
  });
});
