/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRAIL_EVIDENCE_BOUNDS, TRAIL_EVIDENCE_FIELDS } from '@kbn/alertzero-common';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { alertDoc, searchResponse } from '../__fixtures__/fake_trail_deps';
import { MAX_ALERT_IDS_PER_READ, readAlertDocuments, readAlerts } from './alerts_reader';

describe('readAlerts', () => {
  it('requests at most the listed _source fields and maps tags and rule fields', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(
      searchResponse([
        alertDoc('a1', {
          tags: ['az:false_positive', 'az:proposal:p1'],
          severity: 'medium',
          ruleId: 'rule-uuid-1',
        }),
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
          'kibana.alert.rule.uuid',
          'kibana.alert.severity',
        ],
      })
    );
    expect(alerts).toEqual([
      {
        id: 'a1',
        tags: ['az:false_positive', 'az:proposal:p1'],
        ruleName: 'Suspicious PowerShell Download',
        ruleId: 'rule-uuid-1',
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
              alert: {
                workflow_tags: 'az:inconclusive',
                severity: 'low',
                rule: { name: 'R', uuid: 'rule-uuid-2' },
              },
            },
          },
        },
      ])
    );

    expect(await readAlerts(esClient, 'default', ['a1'])).toEqual([
      {
        id: 'a1',
        tags: ['az:inconclusive'],
        ruleName: 'R',
        ruleId: 'rule-uuid-2',
        severity: 'low',
      },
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

describe('readAlertDocuments evidence fields', () => {
  const BASE_SOURCE_FIELDS = [
    '@timestamp',
    'kibana.alert.workflow_tags',
    'kibana.alert.workflow_status',
    'kibana.alert.rule.name',
    'kibana.alert.rule.uuid',
    'kibana.alert.severity',
  ];
  const CURATED_PATHS = TRAIL_EVIDENCE_FIELDS.map(({ field }) => field);

  const readWith = async (
    extraSource: Record<string, unknown>,
    options: { evidenceFields?: boolean } = { evidenceFields: true }
  ) => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(searchResponse([alertDoc('a1', { extraSource })]));
    const [document] = await readAlertDocuments(esClient, 'default', ['a1'], options);
    return { document, esClient };
  };

  it('asks for the base fields plus the curated ECS paths only when the option is set', async () => {
    const { esClient } = await readWith({});

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({ _source: [...BASE_SOURCE_FIELDS, ...CURATED_PATHS] })
    );
  });

  it.each<[string, { evidenceFields?: boolean } | undefined]>([
    ['no options', undefined],
    ['an empty options object', {}],
    ['evidenceFields false', { evidenceFields: false }],
  ])('leaves the search body and the documents unchanged with %s', async (_name, options) => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(
      searchResponse([alertDoc('a1', { extraSource: { 'event.code': '4688' } })])
    );

    const [document] = await readAlertDocuments(esClient, 'default', ['a1'], options);

    expect(esClient.search).toHaveBeenCalledWith({
      index: '.alerts-security.alerts-default',
      size: 1,
      query: { ids: { values: ['a1'] } },
      _source: BASE_SOURCE_FIELDS,
    });
    expect(document).not.toHaveProperty('evidenceFields');
    expect(document.alert).toEqual({
      id: 'a1',
      tags: [],
      ruleName: 'Suspicious PowerShell Download',
      severity: 'high',
    });
  });

  it('readAlerts never asks for the curated fields', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValue(searchResponse([alertDoc('a1')]));

    await readAlerts(esClient, 'default', ['a1']);

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({ _source: BASE_SOURCE_FIELDS })
    );
  });

  it('reads flat keys, in the curated order and under the payload key', async () => {
    const { document } = await readWith({
      'host.name': 'web-1',
      'event.code': '4688',
      'process.command_line': 'powershell -nop',
    });

    expect(document.evidenceFields).toEqual([
      { key: 'event_code', value: '4688' },
      { key: 'host_name', value: 'web-1' },
      { key: 'process_command_line', value: 'powershell -nop' },
    ]);
  });

  it('reads nested _source documents', async () => {
    const { document } = await readWith({
      event: { code: '4624', action: 'logon' },
      user: { name: 'alice' },
      cloud: { provider: 'gcp', region: 'us-east1' },
    });

    expect(document.evidenceFields).toEqual([
      { key: 'event_code', value: '4624' },
      { key: 'event_action', value: 'logon' },
      { key: 'user_name', value: 'alice' },
      { key: 'cloud_provider', value: 'gcp' },
      { key: 'cloud_region', value: 'us-east1' },
    ]);
  });

  it('skips values that are not text, and empty strings', async () => {
    const { document } = await readWith({
      'event.code': 4688,
      'event.action': [4688, null, { nested: 'object' }, ''],
      'event.category': { nested: 'object' },
      'user.name': null,
      'host.name': true,
      'source.ip': '',
      'cloud.region': [],
      'cloud.provider': 'aws',
    });

    expect(document.evidenceFields).toEqual([{ key: 'cloud_provider', value: 'aws' }]);
  });

  it('reads an array of strings as one value, as ECS stores event.category', async () => {
    const { document } = await readWith({
      event: { category: ['process', 'network'], action: ['start'] },
      'source.ip': ['10.0.0.1', 4688, '', '10.0.0.2'],
    });

    expect(document.evidenceFields).toEqual([
      { key: 'event_action', value: 'start' },
      { key: 'event_category', value: 'process, network' },
      { key: 'source_ip', value: '10.0.0.1, 10.0.0.2' },
    ]);
  });

  it('cuts a joined array value to the value cap', async () => {
    const cap = TRAIL_EVIDENCE_BOUNDS.maxValueLength;
    const { document } = await readWith({ 'event.category': ['a'.repeat(cap), 'b'.repeat(cap)] });

    expect(document.evidenceFields).toEqual([
      { key: 'event_category', value: `${'a'.repeat(cap - 1)}…` },
    ]);
  });

  it('gives an empty list for a document with none of the curated fields', async () => {
    const { document } = await readWith({});

    expect(document.evidenceFields).toEqual([]);
  });

  it('cuts each value to the value cap, ending in the cut marker, and leaves a value at the cap whole', async () => {
    const cap = TRAIL_EVIDENCE_BOUNDS.maxValueLength;
    const { document } = await readWith({
      'process.command_line': 'x'.repeat(cap + 50),
      'process.executable': 'y'.repeat(cap),
    });

    expect(document.evidenceFields).toEqual([
      { key: 'process_executable', value: 'y'.repeat(cap) },
      { key: 'process_command_line', value: `${'x'.repeat(cap - 1)}…` },
    ]);
  });

  it('marks the first value over the cap and not the one at it', async () => {
    const cap = TRAIL_EVIDENCE_BOUNDS.maxValueLength;
    const { document } = await readWith({
      'process.executable': 'e'.repeat(cap),
      'process.command_line': 'c'.repeat(cap + 1),
    });

    expect(document.evidenceFields).toEqual([
      { key: 'process_executable', value: 'e'.repeat(cap) },
      { key: 'process_command_line', value: `${'c'.repeat(cap - 1)}…` },
    ]);
  });

  it('keeps hostile text as it is, within the cap', async () => {
    const { document } = await readWith({
      'user.name': '<img src=x onerror=alert(1)>',
      'process.command_line': '[click](https://evil.example)',
    });

    expect(document.evidenceFields).toEqual([
      { key: 'user_name', value: '<img src=x onerror=alert(1)>' },
      { key: 'process_command_line', value: '[click](https://evil.example)' },
    ]);
  });

  it('never returns more fields than the per-alert cap', async () => {
    const everyField = Object.fromEntries(TRAIL_EVIDENCE_FIELDS.map(({ field }) => [field, 'v']));
    const { document } = await readWith(everyField);

    expect(document.evidenceFields?.length).toBeLessThanOrEqual(
      TRAIL_EVIDENCE_BOUNDS.maxFieldsPerAlert
    );
    expect(document.evidenceFields?.map(({ key }) => key)).toEqual(
      TRAIL_EVIDENCE_FIELDS.map(({ key }) => key)
    );
  });
});
