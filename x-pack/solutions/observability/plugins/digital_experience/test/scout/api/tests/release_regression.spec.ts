/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getBreachEsqlQuery } from '@kbn/alerting-v2-schemas';
import { apiTest, type EsClient } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { buildAlertRuleData } from '../../../../common/alert_templates';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const serviceName = 'dex-release-regression-test';
const index = 'logs-generic.otel-default';
const hour = 3_600_000;

const clearEvents = (esClient: EsClient) =>
  esClient.deleteByQuery({
    index,
    query: { term: { 'resource.attributes.service.name': serviceName } },
    refresh: true,
    ignore_unavailable: true,
  });

apiTest.describe(
  'Digital Experience browser release regression',
  { tag: DIGITAL_EXPERIENCE_TAGS },
  () => {
    apiTest.beforeAll(async ({ esClient }) => {
      await clearEvents(esClient);
    });

    apiTest.afterAll(async ({ esClient }) => {
      await clearEvents(esClient);
    });

    apiTest(
      'follows rollouts without being derailed by stray builds or confusing cached versions with new ones',
      async ({ esClient }) => {
        const now = Date.now();
        const rule = buildAlertRuleData({
          templateId: 'release_regression',
          serviceName,
          metric: 'lcp',
        });
        const run = async (query = getBreachEsqlQuery(rule.query), end = now) => {
          const startTime = new Date(end - 31 * 24 * hour).toISOString();
          const endTime = new Date(end).toISOString();
          const result = await esClient.esql.query({
            query,
            filter: { range: { '@timestamp': { gt: startTime, lte: endTime } } },
            params: [{ _tstart: startTime }, { _tend: endTime }],
            allow_partial_results: false,
          });
          return result.values.map((row) =>
            Object.fromEntries(result.columns.map(({ name }, i) => [name, row[i]]))
          );
        };

        const release = (
          version: string,
          age: number,
          sessions: number,
          lcp: number,
          environment = 'prod',
          samplingRate?: number
        ) =>
          Array.from({ length: sessions }, (_, i) => ({
            '@timestamp': new Date(now - age * hour).toISOString(),
            event_name: 'browser.web_vital',
            resource: {
              attributes: {
                'service.name': serviceName,
                'service.version': version,
                'telemetry.sdk.language': 'webjs',
                'deployment.environment.name': environment,
              },
            },
            attributes: {
              'session.id': `${version}-${age}-${i}`,
              ...(samplingRate ? { 'session.sampling_rate': samplingRate } : {}),
              'browser.web_vital.name': 'lcp',
              'browser.web_vital.value': lcp,
            },
          }));
        const ingest = async (...documents: ReturnType<typeof release>) => {
          const response = await esClient.bulk({
            refresh: 'wait_for',
            operations: documents.flatMap((doc) => [{ create: { _index: index } }, doc]),
          });
          expect(response.errors).toBe(false);
        };

        await ingest(
          ...release('cached', 48, 1, 2000),
          ...release('cached', 1, 50, 2000),
          ...release('v9', 5, 50, 2000),
          ...release('v10', 5, 49, 2400),
          ...release('v9', 5, 50, 0, 'zero-baseline'),
          ...release('v10', 2, 50, 2400, 'zero-baseline'),
          ...release('v10', 2, 50, 1000, 'staging')
        );
        expect(await run()).toStrictEqual([]);
        await ingest(...release('v10', 2, 1, 2400));
        const [breach] = await run();
        expect(breach).toMatchObject({
          environment: 'prod',
          previous_version: 'v9',
          current_version: 'v10',
          previous_value: 2000,
          current_value: 2400,
          samples: 50,
          value: 0.2,
        });
        expect(await run()).toStrictEqual([breach]);
        expect(await run(undefined, now + 24 * hour)).toStrictEqual([]);

        // A stray build with a single session is not a release: the real pair keeps being evaluated.
        await ingest(...release('canary:11|beta', 1, 1, 3600));
        expect(await run()).toStrictEqual([breach]);
        const presence = await run(rule.query.base);
        expect(presence.find((row) => row.current_version === 'v10')).toMatchObject({
          previous_version: 'v9',
          value: 0.2,
        });
        expect(presence.some(({ current_version: version }) => version === 'canary:11|beta')).toBe(
          false
        );
        await ingest(...release('canary:11|beta', 0.5, 49, 3600));
        expect(await run()).toStrictEqual([
          expect.objectContaining({
            previous_version: 'v10',
            current_version: 'canary:11|beta',
            value: 0.5,
          }),
        ]);

        // A stray build after a rollout, and one between two releases, are skipped in both roles.
        await ingest(
          ...release('1.0', 8, 60, 2000, 'stray'),
          ...release('2.0', 3, 60, 2800, 'stray'),
          ...release('2.0.0-local', 1, 1, 9000, 'stray'),
          ...release('a', 40, 1, 2000, 'stray-gap'),
          ...release('a', 10, 60, 2000, 'stray-gap'),
          ...release('b-local', 20, 1, 9000, 'stray-gap'),
          ...release('c', 4, 60, 3000, 'stray-gap')
        );
        const strays = (await run())
          .filter(({ environment }) => String(environment).startsWith('stray'))
          .sort((a, b) => String(a.environment).localeCompare(String(b.environment)));
        expect(strays).toStrictEqual([
          expect.objectContaining({
            environment: 'stray',
            previous_version: '1.0',
            current_version: '2.0',
            value: 0.4,
          }),
          expect.objectContaining({
            environment: 'stray-gap',
            previous_version: 'a',
            current_version: 'c',
            value: 0.5,
          }),
        ]);

        const errors = buildAlertRuleData({
          templateId: 'release_regression',
          serviceName,
          metric: 'js_error_rate',
        });
        const pageLoads = (
          version: string,
          age: number,
          exceptions: number,
          sessions = 50,
          environment = 'js'
        ) =>
          release(version, age, sessions, 1000, environment).flatMap((event, i) => {
            const page = { ...event, event_name: 'browser.navigation_timing' };
            return i < exceptions ? [page, { ...event, event_name: 'exception' }] : [page];
          });
        await ingest(...pageLoads('1', 8, 5), ...pageLoads('2', 4, 6));
        expect(await run(getBreachEsqlQuery(errors.query))).toStrictEqual([
          expect.objectContaining({
            environment: 'js',
            previous_value: 0.1,
            current_value: 0.12,
            value: 0.2,
          }),
        ]);

        // Sessions that only sent web vitals measure neither errors nor page loads.
        const noise = async () =>
          (await run(getBreachEsqlQuery(errors.query))).filter(
            ({ environment }) => environment === 'js-noise'
          );
        await ingest(
          ...pageLoads('1', 8, 5, 50, 'js-noise'),
          ...pageLoads('2', 4, 1, 1, 'js-noise'),
          ...release('2', 3, 49, 1000, 'js-noise')
        );
        expect(await noise()).toStrictEqual([]);
        await ingest(...pageLoads('2', 2, 5, 49, 'js-noise'));
        expect(await noise()).toStrictEqual([
          expect.objectContaining({ current_version: '2', samples: 50, value: 0.2 }),
        ]);

        // Five recorded sessions at a 10% rate stand for 50, but give a p75 of five.
        const sampled = async () =>
          (await run()).filter(({ environment }) => environment === 'sampled');
        await ingest(
          ...release('s1', 8, 50, 1000, 'sampled', 0.1),
          ...release('s2', 2, 5, 1500, 'sampled', 0.1)
        );
        expect(await sampled()).toStrictEqual([]);
        await ingest(...release('s2', 1, 45, 1500, 'sampled', 0.1));
        expect(await sampled()).toStrictEqual([
          expect.objectContaining({
            previous_version: 's1',
            current_version: 's2',
            samples: 50,
            value: 0.5,
          }),
        ]);
      }
    );
  }
);
