/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * We are excluding the @kbn/eslint/scout_require_api_client_in_api_test
 * eslint rule for this file because we do not test APIs but the rule executor itself.
 * The correctness of the rule executor relies on how it produces rule events and
 * not on the APIs that are used to create the rule and source data.
 */

/* eslint-disable @kbn/eslint/scout_require_api_client_in_api_test */

import { expect } from '@kbn/scout/api';
import type { AlertEvent } from '../../../../../server/resources/datastreams/alert_events';
import {
  ESQL_RESPONSE_FORMAT_NAMES,
  type EsqlResponseFormatName,
} from '../../../../../server/lib/services/query_service/formats';
import { buildGroupHash } from '../../../../../server/lib/rule_executor/build_alert_events';
import type { AlertingApiServicesFixture } from '../fixtures';
import { apiTest, buildCreateRuleData, testData } from '../fixtures';

/** The persisted `data` of a rule's breach events, keyed by their `group_hash`. */
type DataByGroupHash = Record<string, AlertEvent['data']>;

const toDataByGroupHash = (events: AlertEvent[]): DataByGroupHash =>
  Object.fromEntries(events.map(({ group_hash: groupHash, data }) => [groupHash, data]));

/** Keys each expected row by the group hash the executor computes for it. */
const expectedDataByGroupHash = (
  rows: Array<AlertEvent['data']>,
  groupKeyFields: string[]
): DataByGroupHash =>
  Object.fromEntries(rows.map((row) => [buildGroupHash({ rowDoc: row, groupKeyFields }), row]));

/**
 * Field types whose values are binary or structured on the wire must reach rule
 * events with the same readable `data` and the same `group_hash` under both ES|QL
 * response formats. Each case runs one rule per format, selected through the
 * `alertingV2.esqlResponseFormat` feature flag.
 */
apiTest.describe('Rule executor field types', { tag: testData.API_ENGINE_TAG }, () => {
  const SOURCE_INDEX = 'test-alerting-v2-rule-executor-field-types';

  /** Runs a rule under each format in turn and returns the data of its breach events per format. */
  const collectUnderEachFormat = async (
    apiServices: AlertingApiServicesFixture,
    {
      name,
      base,
      groupKeyFields,
      events,
    }: {
      name: string;
      base: string;
      groupKeyFields: string[];
      events: number;
    }
  ): Promise<Record<EsqlResponseFormatName, DataByGroupHash>> => {
    const { esqlResponseFormat, rules, ruleRunner, ruleEvents, ruleExecutorTask } =
      apiServices.alertingV2;
    const collected: Partial<Record<EsqlResponseFormatName, DataByGroupHash>> = {};

    for (const format of ESQL_RESPONSE_FORMAT_NAMES) {
      await esqlResponseFormat.set(format);
      const rule = await rules.create(
        buildCreateRuleData({
          metadata: { name: `${name}-${format}` },
          grouping: { fields: groupKeyFields },
          query: { base },
        })
      );

      await ruleRunner.waitForEvents(rule.id, events, { status: 'breached' });
      await rules.disable(rule.id);
      await ruleExecutorTask.waitForTaskDrained({ ruleId: rule.id });

      collected[format] = toDataByGroupHash(await ruleEvents.find(rule.id, { status: 'breached' }));
    }

    return { json: collected.json ?? {}, arrow: collected.arrow ?? {} };
  };

  apiTest.beforeAll(async ({ apiServices }) => {
    await apiServices.alertingV2.sourceIndex.create({
      index: SOURCE_INDEX,
      mappings: {
        'host.name': { type: 'keyword' },
        'client.ip': { type: 'ip' },
        location: { type: 'geo_point' },
        area: { type: 'geo_shape' },
        labels: { type: 'flattened' },
      },
    });
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.alertingV2.esqlResponseFormat.reset();
    await apiServices.alertingV2.rules.cleanUp();
    await apiServices.alertingV2.ruleEvents.cleanUp();
    await apiServices.alertingV2.sourceIndex.delete({ index: SOURCE_INDEX });
  });

  apiTest(
    'writes the same ip, geo, geo grid and flattened values and ip group hashes under both formats',
    async ({ apiServices }) => {
      const HOST = 'host-field-types-ip';

      await apiServices.alertingV2.sourceIndex.indexDocs({
        index: SOURCE_INDEX,
        docs: [
          {
            '@timestamp': new Date().toISOString(),
            'host.name': HOST,
            'client.ip': '192.168.1.1',
            location: 'POINT (23.7275 37.9838)',
            area: 'POLYGON ((0 0, 4 0, 0 4, 0 0), (1 1, 2 1, 1 2, 1 1))',
            labels: { team: 'edge' },
          },
          {
            '@timestamp': new Date().toISOString(),
            'host.name': HOST,
            'client.ip': '2001:db8::1',
            location: 'POINT (179.99999 89.99999)',
            area: 'BBOX (-10, 10, 20, -20)',
            labels: { team: 'db' },
          },
        ],
      });

      const dataByFormat = await collectUnderEachFormat(apiServices, {
        name: 'executor-field-types-ip',
        base: [
          `FROM ${SOURCE_INDEX}`,
          `WHERE host.name == "${HOST}"`,
          'EVAL geohash = ST_GEOHASH(location, 12), geotile = ST_GEOTILE(location, 29), geohex = ST_GEOHEX(location, 15)',
          'KEEP client.ip, location, area, labels, geohash, geotile, geohex',
        ].join(' | '),
        groupKeyFields: ['client.ip'],
        events: 2,
      });

      expect(dataByFormat.json).toStrictEqual(
        expectedDataByGroupHash(
          [
            {
              'client.ip': '192.168.1.1',
              location: 'POINT (23.7275 37.9838)',
              area: 'POLYGON ((0.0 0.0, 4.0 0.0, 0.0 4.0, 0.0 0.0), (1.0 1.0, 2.0 1.0, 1.0 2.0, 1.0 1.0))',
              labels: { team: 'edge' },
              geohash: 'swbb5ftzdvd2',
              geotile: '29/303820468/207117153',
              geohex: '8f1eda743a8cb11',
            },
            {
              'client.ip': '2001:db8::1',
              location: 'POINT (179.99999 89.99999)',
              area: 'BBOX (-10.0, 10.0, 20.0, -20.0)',
              labels: { team: 'db' },
              geohash: 'zzzzzzzzzy0s',
              geotile: '29/536870897/0',
              geohex: '8f0326233ab039a',
            },
          ],
          ['client.ip']
        )
      );
      expect(dataByFormat.arrow).toStrictEqual(dataByFormat.json);
    }
  );

  apiTest(
    'writes one series per distinct flattened group key value under both formats',
    async ({ apiServices }) => {
      const HOST = 'host-field-types-flattened';

      await apiServices.alertingV2.sourceIndex.indexDocs({
        index: SOURCE_INDEX,
        docs: [
          { team: 'edge', tier: 'gold' },
          { team: 'edge', tier: 'gold' },
          { team: 'db', tier: 'silver' },
        ].map((labels) => ({ '@timestamp': new Date().toISOString(), 'host.name': HOST, labels })),
      });

      const dataByFormat = await collectUnderEachFormat(apiServices, {
        name: 'executor-field-types-flattened',
        base: `FROM ${SOURCE_INDEX} | WHERE host.name == "${HOST}" | KEEP labels`,
        groupKeyFields: ['labels'],
        events: 3,
      });

      expect(dataByFormat.json).toStrictEqual(
        expectedDataByGroupHash(
          [{ labels: { team: 'edge', tier: 'gold' } }, { labels: { team: 'db', tier: 'silver' } }],
          ['labels']
        )
      );
      expect(dataByFormat.arrow).toStrictEqual(dataByFormat.json);
    }
  );
});
