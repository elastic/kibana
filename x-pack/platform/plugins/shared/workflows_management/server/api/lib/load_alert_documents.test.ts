/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { expandFlattenedAlert } from '@kbn/alerting-plugin/server/alerts_client/lib';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { QUERY_RULE_TYPE_ID } from '@kbn/securitysolution-rules';
import { AlertDocumentsTooLargeError } from './alert_documents_too_large_error';
import type { AlertRuleTypes } from './load_alert_documents';
import { loadAlertDocuments, MAX_LOAD_ALERT_DOCUMENTS } from './load_alert_documents';
import { TooManyAlertDocumentsError } from './too_many_alert_documents_error';

const INDEX = '.alerts-security.alerts-default';

const searchResponse = (
  hits: Array<{ _id: string; _source: Record<string, unknown> }>
): estypes.SearchResponse<Record<string, unknown>> => ({
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
  hits: { hits: hits.map((hit) => ({ _index: `${INDEX}-000001`, ...hit })) },
});

describe('loadAlertDocuments', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let logger: ReturnType<typeof loggerMock.create>;
  let formatAlert: jest.Mock;
  let ruleTypes: AlertRuleTypes;

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    logger = loggerMock.create();
    formatAlert = jest.fn((alert: Record<string, unknown>) => ({ ...alert, signal: { ok: true } }));
    ruleTypes = new Map([
      [QUERY_RULE_TYPE_ID, { alerts: { formatAlert } }],
    ]) as unknown as AlertRuleTypes;
  });

  describe('by selections', () => {
    it('fetches the selected pairs with one mget and returns formatted, expanded documents', async () => {
      esClient.mget.mockResponse({
        docs: [
          {
            _id: 'a1',
            _index: INDEX,
            found: true,
            _source: { 'kibana.alert.uuid': 'a1', 'host.name': 'h1' },
          },
          { _id: 'a2', _index: INDEX, found: false },
        ],
      });

      const result = await loadAlertDocuments({
        alerts: {
          selections: [
            { _id: 'a1', _index: INDEX },
            { _id: 'a2', _index: INDEX },
          ],
        },
        esClient,
        ruleTypes,
        logger,
      });

      expect(esClient.mget).toHaveBeenCalledWith({
        docs: [
          { _id: 'a1', _index: INDEX },
          { _id: 'a2', _index: INDEX },
        ],
      });
      expect(formatAlert).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        alerts: [
          {
            _id: 'a1',
            _index: INDEX,
            kibana: { alert: { uuid: 'a1' } },
            host: { name: 'h1' },
            signal: { ok: true },
          },
        ],
        missingIds: ['a2'],
      });
    });

    it('adds the fields formatAlert depends on to the requested source includes', async () => {
      esClient.mget.mockResponse({ docs: [] });

      await loadAlertDocuments({
        alerts: { selections: [{ _id: 'a1', _index: INDEX }] },
        sourceIncludes: ['host.name'],
        esClient,
        ruleTypes,
        logger,
      });

      expect(esClient.mget).toHaveBeenCalledWith(
        expect.objectContaining({
          _source_includes: ['host.name', 'kibana.alert.rule.rule_type_id', 'kibana.alert.uuid'],
        })
      );
    });

    it('rejects more selections than the load limit before querying', async () => {
      const selections = Array.from({ length: MAX_LOAD_ALERT_DOCUMENTS + 1 }, (_, i) => ({
        _id: `id-${i}`,
        _index: INDEX,
      }));

      const load = loadAlertDocuments({ alerts: { selections }, esClient, ruleTypes, logger });

      await expect(load).rejects.toBeInstanceOf(TooManyAlertDocumentsError);
      await expect(load).rejects.toMatchObject({
        limit: MAX_LOAD_ALERT_DOCUMENTS,
        requestedCount: MAX_LOAD_ALERT_DOCUMENTS + 1,
      });
      expect(esClient.mget).not.toHaveBeenCalled();
    });
  });

  describe('by ids within an index', () => {
    it('searches the index by ids in chunks and reports ids that matched nothing', async () => {
      const ids = Array.from({ length: 150 }, (_, i) => `id-${i}`);
      esClient.search
        .mockResponseOnce(
          searchResponse(ids.slice(0, 100).map((_id) => ({ _id, _source: { 'event.kind': 'x' } })))
        )
        .mockResponseOnce(searchResponse([{ _id: 'id-100', _source: { 'event.kind': 'x' } }]));

      const result = await loadAlertDocuments({
        alerts: { ids, index: INDEX },
        sourceIncludes: ['event.kind'],
        esClient,
        ruleTypes,
        logger,
      });

      expect(esClient.search).toHaveBeenCalledTimes(2);
      expect(esClient.search).toHaveBeenNthCalledWith(1, {
        index: INDEX,
        ignore_unavailable: true,
        size: 100,
        query: { ids: { values: ids.slice(0, 100) } },
        _source: {
          includes: ['event.kind', 'kibana.alert.rule.rule_type_id', 'kibana.alert.uuid'],
        },
      });
      expect(result.alerts).toHaveLength(101);
      expect(result.alerts[0]).toEqual(
        expect.objectContaining({ _id: 'id-0', _index: `${INDEX}-000001` })
      );
      expect(result.missingIds).toEqual(ids.slice(101));
    });

    it('rejects more ids than the load limit before querying', async () => {
      const ids = Array.from({ length: MAX_LOAD_ALERT_DOCUMENTS + 1 }, (_, i) => `id-${i}`);

      await expect(
        loadAlertDocuments({ alerts: { ids, index: INDEX }, esClient, ruleTypes, logger })
      ).rejects.toBeInstanceOf(TooManyAlertDocumentsError);
      expect(esClient.search).not.toHaveBeenCalled();
    });

    it('stops searching once a chunk exceeds maxBytes', async () => {
      const ids = Array.from({ length: 250 }, (_, i) => `id-${i}`);
      esClient.search.mockResponseOnce(
        searchResponse(
          ids.slice(0, 100).map((_id) => ({ _id, _source: { message: 'x'.repeat(50) } }))
        )
      );

      const load = loadAlertDocuments({
        alerts: { ids, index: INDEX },
        maxBytes: 1000,
        esClient,
        ruleTypes,
        logger,
      });

      await expect(load).rejects.toBeInstanceOf(AlertDocumentsTooLargeError);
      expect(esClient.search).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps sibling fields when a document mixes dotted and nested forms of the same object', async () => {
    esClient.search.mockResponseOnce(
      searchResponse([
        {
          _id: 'a1',
          _source: { 'kibana.alert.rule.name': 'My rule', kibana: { alert: { uuid: 'a1' } } },
        },
      ])
    );

    const { alerts } = await loadAlertDocuments({
      alerts: { ids: ['a1'], index: INDEX },
      esClient,
      ruleTypes: new Map() as AlertRuleTypes,
      logger,
    });

    expect(alerts[0].kibana).toEqual({ alert: { uuid: 'a1', rule: { name: 'My rule' } } });
  });

  describe('with literal key groups', () => {
    const loadWithPrefixes = async (source: Record<string, unknown>) => {
      esClient.search.mockResponseOnce(searchResponse([{ _id: 'a1', _source: source }]));
      const { alerts } = await loadAlertDocuments({
        alerts: { ids: ['a1'], index: INDEX },
        literalKeyGroups: ['Esql'],
        esClient,
        ruleTypes: new Map() as AlertRuleTypes,
        logger,
      });
      return alerts[0];
    };

    // Rule authors name the columns, so two names with a common start are two columns. Merged into
    // one object they would count as one column and be cut as one value.
    it('keeps columns whose names share a start as separate entries', async () => {
      const alert = await loadWithPrefixes({
        'Esql.session.user_agents': ['curl'],
        'Esql.session.source_ips': ['10.0.0.1'],
        'kibana.alert.rule.name': 'My rule',
      });

      expect(alert.Esql).toEqual({
        'session.user_agents': ['curl'],
        'session.source_ips': ['10.0.0.1'],
      });
      expect(alert.kibana).toEqual({ alert: { rule: { name: 'My rule' } } });
    });

    // Security rules register a `formatAlert` that expands dotted keys itself, so the columns have
    // to be set aside before it runs.
    it('keeps the columns separate when the rule type formatter expands dotted keys', async () => {
      const expandingFormatAlert = jest.fn((alert: Record<string, unknown>) =>
        expandFlattenedAlert(alert)
      );
      esClient.search.mockResponseOnce(
        searchResponse([
          {
            _id: 'a1',
            _source: {
              'Esql.session.user_agents': ['curl'],
              'Esql.session.source_ips': ['10.0.0.1'],
              'kibana.alert.rule.name': 'My rule',
            },
          },
        ])
      );

      const { alerts } = await loadAlertDocuments({
        alerts: { ids: ['a1'], index: INDEX },
        literalKeyGroups: ['Esql'],
        esClient,
        ruleTypes: new Map([
          [QUERY_RULE_TYPE_ID, { alerts: { formatAlert: expandingFormatAlert } }],
        ]) as unknown as AlertRuleTypes,
        logger,
      });

      expect(expandingFormatAlert).toHaveBeenCalledTimes(1);
      expect(alerts[0].Esql).toEqual({
        'session.user_agents': ['curl'],
        'session.source_ips': ['10.0.0.1'],
      });
      expect(alerts[0].kibana).toEqual({ alert: { rule: { name: 'My rule' } } });
    });

    // A rule can name a column anything, and assigning `__proto__` on a plain object sets the
    // prototype instead of creating the column.
    it('keeps a column named __proto__ next to the others', async () => {
      const alert = await loadWithPrefixes({
        'Esql.__proto__': ['evidence'],
        'Esql.named': 'value',
      });

      expect(Object.keys(alert.Esql as object)).toEqual(['__proto__', 'named']);
      expect(JSON.parse(JSON.stringify(alert.Esql))).toEqual(
        JSON.parse('{"__proto__":["evidence"],"named":"value"}')
      );
    });

    it('adds the columns to an Esql object that is already nested', async () => {
      const alert = await loadWithPrefixes({ Esql: { nested: 1 }, 'Esql.flat': 2 });

      expect(alert.Esql).toEqual({ nested: 1, flat: 2 });
    });

    it('does not add an object for a group no key has', async () => {
      const alert = await loadWithPrefixes({ 'kibana.alert.rule.name': 'My rule' });

      expect(alert).not.toHaveProperty('Esql');
    });
  });

  it('uses the rule type of the document to format it', async () => {
    const otherFormatAlert = jest.fn((alert: Record<string, unknown>) => alert);
    ruleTypes = new Map([
      [QUERY_RULE_TYPE_ID, { alerts: { formatAlert } }],
      ['other.rule', { alerts: { formatAlert: otherFormatAlert } }],
    ]) as unknown as AlertRuleTypes;
    esClient.search.mockResponseOnce(
      searchResponse([{ _id: 'a1', _source: { 'kibana.alert.rule.rule_type_id': 'other.rule' } }])
    );

    await loadAlertDocuments({
      alerts: { ids: ['a1'], index: INDEX },
      esClient,
      ruleTypes,
      logger,
    });

    expect(otherFormatAlert).toHaveBeenCalledTimes(1);
    expect(formatAlert).not.toHaveBeenCalled();
  });

  it('throws AlertDocumentsTooLargeError when the documents exceed maxBytes', async () => {
    esClient.search.mockResponseOnce(
      searchResponse([{ _id: 'a1', _source: { message: 'x'.repeat(200) } }])
    );

    const load = loadAlertDocuments({
      alerts: { ids: ['a1'], index: INDEX },
      maxBytes: 100,
      esClient,
      ruleTypes,
      logger,
    });

    await expect(load).rejects.toBeInstanceOf(AlertDocumentsTooLargeError);
    await expect(load).rejects.toMatchObject({ limitBytes: 100 });
  });
});
