/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ALERT_GROUPING,
  ALERT_INDEX_PATTERN,
  ALERT_RULE_PARAMETERS,
  ApmRuleType,
  LOG_THRESHOLD_ALERT_TYPE_ID,
  METRIC_INVENTORY_THRESHOLD_ALERT_TYPE_ID,
  METRIC_THRESHOLD_ALERT_TYPE_ID,
  OBSERVABILITY_THRESHOLD_RULE_TYPE_ID,
  SLO_BURN_RATE_RULE_TYPE_ID,
  SYNTHETICS_STATUS_RULE,
  SYNTHETICS_TLS_RULE,
} from '@kbn/rule-data-utils';
import { OBSERVABILITY_DISCOVER_LINK_RESOLVERS } from '.';

const resolve = (ruleTypeId: string, alert: Record<string, unknown>) =>
  OBSERVABILITY_DISCOVER_LINK_RESOLVERS[ruleTypeId](alert);

describe('OBSERVABILITY_DISCOVER_LINK_RESOLVERS', () => {
  describe('custom threshold rule', () => {
    const alertQuery = { language: 'kuery', query: 'message: error' };

    it('applies a single metric filter to the rule query', () => {
      expect(
        resolve(OBSERVABILITY_THRESHOLD_RULE_TYPE_ID, {
          [ALERT_RULE_PARAMETERS]: {
            searchConfiguration: { index: 'logs-data-view', query: alertQuery },
            criteria: [{ metrics: [{ filter: 'service.name:test' }] }],
          },
        })
      ).toEqual({
        locatorParams: {
          dataViewId: 'logs-data-view',
          dataViewSpec: undefined,
          query: { query: '(message: error) and (service.name:test)', language: 'kuery' },
          filters: [],
        },
      });
    });

    it('keeps the group, saved filter, and extra metric filters from the alert', () => {
      const savedFilter = { meta: {}, query: { term: { 'log.level': 'error' } } };

      expect(
        resolve(OBSERVABILITY_THRESHOLD_RULE_TYPE_ID, {
          [ALERT_RULE_PARAMETERS]: {
            searchConfiguration: {
              index: 'logs-data-view',
              query: alertQuery,
              filter: [savedFilter],
            },
            criteria: [
              { metrics: [{ filter: 'service.name:test' }] },
              { metrics: [{ filter: 'host.name:host-1', aggType: 'avg' }] },
            ],
          },
          [ALERT_GROUPING]: { host: { name: 'host-0' } },
        })
      ).toEqual({
        locatorParams: {
          dataViewId: 'logs-data-view',
          dataViewSpec: undefined,
          query: alertQuery,
          filters: [
            savedFilter,
            {
              meta: expect.objectContaining({
                index: 'logs-data-view',
                type: 'phrase',
                key: 'host.name',
                params: { query: 'host-0' },
              }),
              query: { match_phrase: { 'host.name': 'host-0' } },
            },
            expect.objectContaining({
              bool: { minimum_should_match: 1, should: [{ match: { 'service.name': 'test' } }] },
            }),
            expect.objectContaining({
              bool: { minimum_should_match: 1, should: [{ match: { 'host.name': 'host-1' } }] },
            }),
          ],
        },
      });
    });

    it('binds group and metric filters to the ad-hoc data view ID', () => {
      const index = { id: 'adhoc-id', title: 'logs-*' };

      expect(
        resolve(OBSERVABILITY_THRESHOLD_RULE_TYPE_ID, {
          [ALERT_RULE_PARAMETERS]: {
            searchConfiguration: { index, query: alertQuery },
            criteria: [{ metrics: [{ filter: 'service.name:test' }, { aggType: 'count' }] }],
          },
          [ALERT_GROUPING]: { host: { name: 'web-01' } },
        })
      ).toMatchObject({
        locatorParams: {
          dataViewId: index.id,
          dataViewSpec: index,
          filters: [
            {
              meta: {
                index: index.id,
                type: 'phrase',
                key: 'host.name',
                params: { query: 'web-01' },
              },
              query: { match_phrase: { 'host.name': 'web-01' } },
            },
            { meta: { index: index.id, disabled: true } },
          ],
        },
      });
    });

    it('returns undefined without a search configuration', () => {
      expect(resolve(OBSERVABILITY_THRESHOLD_RULE_TYPE_ID, {})).toBeUndefined();
    });
  });

  describe('synthetics rules', () => {
    it('opens down checks for the monitors the status rule selects', () => {
      expect(
        resolve(SYNTHETICS_STATUS_RULE, {
          [ALERT_RULE_PARAMETERS]: {
            monitorTypes: ['browser'],
            monitorIds: ['monitor-1'],
            locations: ['us-east-1'],
            tags: ['tag1'],
            condition: {
              groupBy: 'locationId',
              downThreshold: 3,
              window: { time: { size: 5, unit: 'm' } },
            },
          },
        })
      ).toEqual({
        locatorParams: {
          query: {
            language: 'kuery',
            query:
              '(observer.name: us-east-1 AND monitor.id: monitor-1 AND monitor.type: browser AND tags: tag1 AND monitor.status: down)',
          },
          dataViewSpec: { title: 'synthetics-*', timeFieldName: '@timestamp' },
        },
      });
    });

    it('opens TLS checks for the monitors the TLS rule selects', () => {
      const target = resolve(SYNTHETICS_TLS_RULE, {
        [ALERT_RULE_PARAMETERS]: {
          certAgeThreshold: 5,
          certExpirationThreshold: 10,
          monitorIds: ['monitor-1'],
          locations: ['us-east-1'],
          tags: ['tag1'],
        },
      });

      expect(target).toEqual({
        locatorParams: {
          query: { language: 'kuery', query: expect.any(String) },
          dataViewSpec: { title: 'synthetics-*', timeFieldName: '@timestamp' },
        },
      });
      const { query } = (target as { locatorParams: { query: { query: string } } }).locatorParams;
      expect(query.query).toContain('tls.server.x509.not_after');
      expect(query.query).toContain('tls.server.x509.not_before');
      expect(query.query).toContain('monitor.id: monitor-1');
      expect(query.query).toContain('observer.name: us-east-1');
      expect(query.query).toContain('tags: tag1');
    });
  });

  describe('SLO burn rate rule', () => {
    it('opens the SLO data view', () => {
      expect(resolve(SLO_BURN_RATE_RULE_TYPE_ID, { 'slo.dataViewId': 'slo-data-view-id' })).toEqual(
        { locatorParams: { dataViewId: 'slo-data-view-id' } }
      );
    });

    it('returns undefined without a data view id', () => {
      expect(resolve(SLO_BURN_RATE_RULE_TYPE_ID, {})).toBeUndefined();
    });
  });

  describe('index pattern rules', () => {
    it('applies the inventory rule KQL filter', () => {
      expect(
        resolve(METRIC_INVENTORY_THRESHOLD_ALERT_TYPE_ID, {
          [ALERT_INDEX_PATTERN]: 'metricbeat-*',
          [ALERT_RULE_PARAMETERS]: { filterQueryText: 'observer.version_major: 9' },
        })
      ).toEqual({
        locatorParams: {
          dataViewSpec: { title: 'metricbeat-*', timeFieldName: '@timestamp' },
          query: { query: 'observer.version_major: 9', language: 'kuery' },
        },
      });
    });

    it.each([METRIC_THRESHOLD_ALERT_TYPE_ID, LOG_THRESHOLD_ALERT_TYPE_ID])(
      'opens the alert index pattern for %s',
      (ruleTypeId) => {
        expect(resolve(ruleTypeId, { [ALERT_INDEX_PATTERN]: 'logs-*,logs-*-*' })).toEqual({
          locatorParams: {
            dataViewSpec: { title: 'logs-*,logs-*-*', timeFieldName: '@timestamp' },
          },
        });
      }
    );

    it('returns undefined without an index pattern', () => {
      expect(resolve(LOG_THRESHOLD_ALERT_TYPE_ID, {})).toBeUndefined();
    });
  });

  it.each([
    ApmRuleType.TransactionDuration,
    ApmRuleType.TransactionErrorRate,
    ApmRuleType.ErrorCount,
  ])('opens the alert index pattern for APM rule type %s', (ruleTypeId) => {
    expect(resolve(ruleTypeId, { [ALERT_INDEX_PATTERN]: 'apm-*-transaction*' })).toMatchObject({
      locatorParams: {
        dataViewSpec: { title: 'apm-*-transaction*', timeFieldName: '@timestamp' },
      },
    });
  });
});
