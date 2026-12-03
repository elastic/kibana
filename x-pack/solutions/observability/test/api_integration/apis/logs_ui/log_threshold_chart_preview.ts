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

// Group "endpoint-NN" has NN + 1 error log entries, so the groups have distinct counts from 1 to 30.
const groupName = (index: number) => `endpoint-${String(index).padStart(2, '0')}`;
const regionName = (index: number) => (index % 2 === 0 ? 'east' : 'west');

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
    return response.body.data as { series: PreviewSeries[]; totalGroups?: number };
  };

  const previewRequest = (comparator: Comparator, groupBy: string[]) => ({
    logView: { type: 'log-view-reference', logViewId: LOG_VIEW_ID },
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
      const operations = Array.from({ length: GROUP_COUNT }).flatMap((_, groupIndex) =>
        Array.from({ length: groupIndex + 1 }).flatMap(() => [
          { index: { _index: INDEX_NAME } },
          {
            '@timestamp': timestamp,
            log: { level: 'error' },
            endpoint: groupName(groupIndex),
            region: regionName(groupIndex),
          },
        ])
      );
      await esClient.bulk({ operations, refresh: 'wait_for' });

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

    it('returns only the five groups with the most log entries and the total number of groups', async () => {
      const { series, totalGroups } = await requestPreview(
        previewRequest(Comparator.GT, ['endpoint'])
      );

      expect(series.map(({ id }) => id).sort()).to.eql([29, 28, 27, 26, 25].map(groupName).sort());
      expect(totalGroups).to.be(GROUP_COUNT);
    });

    it('returns only the five groups with the fewest log entries when the lowest groups are requested', async () => {
      const { series, totalGroups } = await requestPreview({
        ...previewRequest(Comparator.LT, ['endpoint']),
        groupSort: 'lowest',
      });

      expect(series.map(({ id }) => id).sort()).to.eql([0, 1, 2, 3, 4].map(groupName).sort());
      expect(totalGroups).to.be(GROUP_COUNT);
    });

    it('returns the five groups with the most log entries and counts the groups across several group by fields', async () => {
      const { series, totalGroups } = await requestPreview(
        previewRequest(Comparator.GT, ['endpoint', 'region'])
      );

      expect(series.map(({ id }) => id).sort()).to.eql(
        [29, 28, 27, 26, 25].map((index) => `${groupName(index)}, ${regionName(index)}`).sort()
      );
      expect(totalGroups).to.be(GROUP_COUNT);
    });

    it('returns one series with every log entry when there is no group by', async () => {
      const { series } = await requestPreview(previewRequest(Comparator.GT, []));

      const totalEntries = (GROUP_COUNT * (GROUP_COUNT + 1)) / 2;
      expect(series).to.have.length(1);
      expect(series[0].points.reduce((sum, { value }) => sum + value, 0)).to.be(totalEntries);
    });
  });
}
