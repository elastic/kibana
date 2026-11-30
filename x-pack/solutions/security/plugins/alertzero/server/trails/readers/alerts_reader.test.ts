/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { alertDoc, searchResponse } from '../__fixtures__/fake_trail_deps';
import { MAX_ALERT_IDS_PER_READ, readAlertDocuments, readAlerts } from './alerts_reader';

describe('readAlerts', () => {
  it('requests at most the listed _source fields and maps tags and rule fields', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(
      searchResponse([
        alertDoc('a1', { tags: ['az:false_positive', 'az:proposal:p1'], severity: 'medium' }),
      ])
    );

    const alerts = await readAlerts(esClient, 'team-a', ['a1']);

    expect(esClient.search).toHaveBeenCalledTimes(1);
    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: '.alerts-security.alerts-team-a',
        size: 1,
        query: { ids: { values: ['a1'] } },
        _source: [
          '@timestamp',
          'kibana.alert.workflow_tags',
          'kibana.alert.workflow_status',
          'kibana.alert.rule.name',
          'kibana.alert.severity',
        ],
      })
    );
    expect(alerts).toEqual([
      {
        id: 'a1',
        tags: ['az:false_positive', 'az:proposal:p1'],
        ruleName: 'Suspicious PowerShell Download',
        severity: 'medium',
      },
    ]);
  });

  it('reads nested _source documents and a single-string tag', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(
      searchResponse([
        {
          _id: 'a1',
          _source: {
            kibana: {
              alert: { workflow_tags: 'az:inconclusive', severity: 'low', rule: { name: 'R' } },
            },
          },
        },
      ])
    );

    expect(await readAlerts(esClient, 'default', ['a1'])).toEqual([
      { id: 'a1', tags: ['az:inconclusive'], ruleName: 'R', severity: 'low' },
    ]);
  });

  it('returns [] for an empty id list without calling Elasticsearch', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();

    expect(await readAlerts(esClient, 'default', [])).toEqual([]);
    expect(esClient.search).not.toHaveBeenCalled();
  });

  it('never sends more than the id limit in one request and keeps the requested order', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockImplementation(async (params) => {
      const values =
        (params as { query?: { ids?: { values?: string[] } } }).query?.ids?.values ?? [];
      // Return the hits reversed so the order has to come from the reader.
      return searchResponse([...values].reverse().map((id) => alertDoc(id)));
    });
    const ids = Array.from({ length: MAX_ALERT_IDS_PER_READ + 5 }, (_, index) => `a${index}`);

    const alerts = await readAlerts(esClient, 'default', ids);

    expect(esClient.search).toHaveBeenCalledTimes(2);
    for (const [params] of esClient.search.mock.calls) {
      const values = (params as { query: { ids: { values: string[] } } }).query.ids.values;
      expect(values.length).toBeLessThanOrEqual(MAX_ALERT_IDS_PER_READ);
    }
    expect(alerts.map(({ id }) => id)).toEqual(ids);
  });
});

describe('readAlertDocuments', () => {
  it('returns the @timestamp as an ISO string, and undefined for an unparsable one', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(
      searchResponse([
        alertDoc('a1', { timestamp: '2026-11-20T09:00:00.000Z' }),
        alertDoc('a2', { timestamp: 'not a date' }),
      ])
    );

    const documents = await readAlertDocuments(esClient, 'default', ['a1', 'a2']);

    expect(documents.map(({ alert, timestamp }) => [alert.id, timestamp])).toEqual([
      ['a1', '2026-11-20T09:00:00.000Z'],
      ['a2', undefined],
    ]);
  });
});
