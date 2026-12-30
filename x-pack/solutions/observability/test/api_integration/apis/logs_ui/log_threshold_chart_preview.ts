/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { logViewSavedObjectName } from '@kbn/logs-shared-plugin/server';
import { LOG_ALERTS_CHART_PREVIEW_DATA_PATH } from '@kbn/infra-plugin/common/http_api/log_alerts/v1';
import { Comparator } from '@kbn/infra-plugin/common/alerting/logs/log_threshold/types';
import type { FtrProviderContext } from '../../ftr_provider_context';

const INDEX_NAME = 'log-threshold-chart-preview-test';
const LOG_VIEW_ID = 'log-threshold-chart-preview-test';
const GROUP_COUNT = 30;

// Two indices for the unmapped field tests. Only the first one maps the `region` field.
const MAPPED_INDEX_NAME = 'log-threshold-chart-preview-test-mapped';
const UNMAPPED_INDEX_NAME = 'log-threshold-chart-preview-test-unmapped';
const MIXED_LOG_VIEW_ID = 'log-threshold-chart-preview-test-mixed';
const UNMAPPED_ONLY_LOG_VIEW_ID = 'log-threshold-chart-preview-test-unmapped-only';

// Group "endpoint-NN" has NN + 1 error log entries, so the groups have distinct counts from 1 to 30.
const groupName = (index: number) => `endpoint-${String(index).padStart(2, '0')}`;
const regionName = (index: number) => (index % 2 === 0 ? 'east' : 'west');

// The groups with the fewest error log entries, plus a group with no error log entries, also have
// more info log entries than any group has error log entries. Ranking the groups by every log
// entry instead of by the matching ones would then pick different groups.
const NOISY_GROUP_COUNT = 5;
const INFO_ENTRIES_PER_NOISY_GROUP = 100;
const QUIET_GROUP_NAME = 'endpoint-quiet';

interface PreviewSeries {
  id: string;
  points: Array<{ timestamp: number; value: number }>;
}

export default function ({ getService }: FtrProviderContext) {
  const esClient = getService('es');
  const supertest = getService('supertest');
  const kibanaServer = getService('kibanaServer');
  const logViewsService = getService('infraLogViews');

  const requestPreview = async (body: object) => {
    const response = await supertest
      .post(LOG_ALERTS_CHART_PREVIEW_DATA_PATH)
      .set({
        'kbn-xsrf': 'some-xsrf-token',
        'elastic-api-version': '1',
        'x-elastic-internal-origin': 'kibana',
      })
      .send({ data: body })
      .expect(200);
    return response.body.data as { series: PreviewSeries[] };
  };

  const previewRequest = (
    comparator: Comparator,
    groupBy: string[],
    logViewId: string = LOG_VIEW_ID
  ) => ({
    logView: { type: 'log-view-reference', logViewId },
    alertParams: {
      criteria: [{ field: 'log.level', comparator: Comparator.EQ, value: 'error' }],
      count: { comparator, value: 100 },
      timeSize: 1,
      timeUnit: 'h',
      groupBy,
    },
    buckets: 1,
  });

  describe('Log threshold chart preview', () => {
    before(async () => {
      await esClient.indices.create({
        index: INDEX_NAME,
        mappings: {
          properties: {
            '@timestamp': { type: 'date' },
            log: { properties: { level: { type: 'keyword' } } },
            endpoint: { type: 'keyword' },
            region: { type: 'keyword' },
          },
        },
      });

      const timestamp = new Date(Date.now() - 5 * 60 * 1000).toISOString();
      const logEntries = (count: number, level: string, endpoint: string, region: string) =>
        Array.from({ length: count }).flatMap(() => [
          { index: { _index: INDEX_NAME } },
          { '@timestamp': timestamp, log: { level }, endpoint, region },
        ]);
      const errorEntries = Array.from({ length: GROUP_COUNT }).flatMap((_, groupIndex) =>
        logEntries(groupIndex + 1, 'error', groupName(groupIndex), regionName(groupIndex))
      );
      const infoEntries = [
        ...Array.from({ length: NOISY_GROUP_COUNT }, (_, groupIndex) => groupName(groupIndex)),
        QUIET_GROUP_NAME,
      ].flatMap((endpoint) => logEntries(INFO_ENTRIES_PER_NOISY_GROUP, 'info', endpoint, 'east'));
      await esClient.bulk({ operations: [...errorEntries, ...infoEntries], refresh: 'wait_for' });

      await logViewsService.putLogView(LOG_VIEW_ID, {
        attributes: {
          name: 'Log threshold chart preview test',
          logIndices: { type: 'index_name', indexName: INDEX_NAME },
        },
      });
    });

    after(async () => {
      await esClient.indices.delete({ index: INDEX_NAME, ignore_unavailable: true });
      await kibanaServer.savedObjects.clean({ types: [logViewSavedObjectName] });
    });

    it('returns only the five groups with the most log entries', async () => {
      const { series } = await requestPreview(previewRequest(Comparator.GT, ['endpoint']));

      expect(series.map(({ id }) => id).sort()).to.eql([29, 28, 27, 26, 25].map(groupName).sort());
    });

    it('returns only the five groups with the fewest matching log entries when the lowest groups are requested', async () => {
      const { series } = await requestPreview({
        ...previewRequest(Comparator.LT, ['endpoint']),
        groupSort: 'lowest',
      });

      expect(series.map(({ id }) => id).sort()).to.eql(
        [QUIET_GROUP_NAME, ...[0, 1, 2, 3].map(groupName)].sort()
      );
    });

    it('returns the five groups with the most log entries across several group by fields', async () => {
      const { series } = await requestPreview(
        previewRequest(Comparator.GT, ['endpoint', 'region'])
      );

      expect(series.map(({ id }) => id).sort()).to.eql(
        [29, 28, 27, 26, 25].map((index) => `${groupName(index)}, ${regionName(index)}`).sort()
      );
    });

    it('returns one series with every log entry when there is no group by', async () => {
      const { series } = await requestPreview(previewRequest(Comparator.GT, []));

      const totalEntries = (GROUP_COUNT * (GROUP_COUNT + 1)) / 2;
      expect(series).to.have.length(1);
      expect(series[0].points.reduce((sum, { value }) => sum + value, 0)).to.be(totalEntries);
    });

    describe('with a group by field that is not mapped in every index', () => {
      before(async () => {
        const timestamp = new Date(Date.now() - 5 * 60 * 1000).toISOString();
        const baseProperties = {
          '@timestamp': { type: 'date' },
          log: { properties: { level: { type: 'keyword' } } },
          endpoint: { type: 'keyword' },
        } as const;

        await esClient.indices.create({
          index: MAPPED_INDEX_NAME,
          mappings: { properties: { ...baseProperties, region: { type: 'keyword' } } },
        });
        await esClient.indices.create({
          index: UNMAPPED_INDEX_NAME,
          mappings: { dynamic: false, properties: baseProperties },
        });

        await esClient.bulk({
          operations: [
            { index: { _index: MAPPED_INDEX_NAME } },
            {
              '@timestamp': timestamp,
              log: { level: 'error' },
              endpoint: 'mapped-endpoint',
              region: 'east',
            },
            { index: { _index: UNMAPPED_INDEX_NAME } },
            {
              '@timestamp': timestamp,
              log: { level: 'error' },
              endpoint: 'unmapped-endpoint',
              region: 'west',
            },
          ],
          refresh: 'wait_for',
        });

        await logViewsService.putLogView(MIXED_LOG_VIEW_ID, {
          attributes: {
            name: 'Log threshold chart preview test with a partially mapped field',
            logIndices: {
              type: 'index_name',
              indexName: `${MAPPED_INDEX_NAME},${UNMAPPED_INDEX_NAME}`,
            },
          },
        });
        await logViewsService.putLogView(UNMAPPED_ONLY_LOG_VIEW_ID, {
          attributes: {
            name: 'Log threshold chart preview test with an unmapped field',
            logIndices: { type: 'index_name', indexName: UNMAPPED_INDEX_NAME },
          },
        });
      });

      after(async () => {
        await esClient.indices.delete({
          index: [MAPPED_INDEX_NAME, UNMAPPED_INDEX_NAME],
          ignore_unavailable: true,
        });
      });

      it('returns only the groups where every group by field is mapped and has a value', async () => {
        const { series } = await requestPreview(
          previewRequest(Comparator.GT, ['endpoint', 'region'], MIXED_LOG_VIEW_ID)
        );

        expect(series.map(({ id }) => id)).to.eql(['mapped-endpoint, east']);
      });

      it('returns no groups instead of failing when no index maps every group by field', async () => {
        const { series } = await requestPreview(
          previewRequest(Comparator.GT, ['endpoint', 'region'], UNMAPPED_ONLY_LOG_VIEW_ID)
        );

        expect(series).to.eql([]);
      });
    });
  });
}
