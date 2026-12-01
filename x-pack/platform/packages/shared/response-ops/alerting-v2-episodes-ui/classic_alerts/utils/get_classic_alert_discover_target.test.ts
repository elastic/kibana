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

    it('skips the group filter when the rule aggregates all documents', () => {
      expect(
        resolve({
          [ALERT_RULE_TYPE_ID]: INDEX_THRESHOLD_ID,
          [ALERT_INSTANCE_ID]: 'all documents',
          [ALERT_RULE_PARAMETERS]: { ...baseParams, groupBy: 'all' },
        })
      ).toEqual({
        locatorParams: {
          dataViewSpec: DATA_VIEW_SPEC,
          filters: [],
        },
      });
    });

    it('leaves the time range to the caller', () => {
      const target = resolve({
        [ALERT_RULE_TYPE_ID]: INDEX_THRESHOLD_ID,
        [TIMESTAMP]: '2026-11-20T12:00:00.000Z',
        [ALERT_END]: '2026-11-20T13:30:00.000Z',
        [ALERT_RULE_PARAMETERS]: { ...baseParams, timeWindowSize: 1, timeWindowUnit: 'h' },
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
