/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { fromKueryExpression, toElasticsearchQuery } from '@kbn/es-query';
import { DataViewFieldCache } from './data_view_field_cache';
import { fetchDataViewBase } from './fetch_data_view_base';

const INDEX = '.alerts-observability.logs.alerts-default';

const fieldCapsOf = (...esTypes: string[]) =>
  Object.fromEntries(esTypes.map((type) => [type, { type, searchable: true, aggregatable: true }]));

const createEsClient = (fields: Record<string, ReturnType<typeof fieldCapsOf>>) => ({
  fieldCaps: jest.fn().mockResolvedValue({ indices: [INDEX], fields }),
});

describe('fetchDataViewBase', () => {
  test('requests field caps for only the given fields, including hidden indices', async () => {
    const esClient = createEsClient({ 'kibana.alert.rule.name': fieldCapsOf('keyword') });

    await fetchDataViewBase({
      esClient,
      index: INDEX,
      fieldNames: ['kibana.alert.rule.name', 'kibana.alert.rule.name'],
    });

    expect(esClient.fieldCaps).toHaveBeenCalledTimes(1);
    expect(esClient.fieldCaps).toHaveBeenCalledWith({
      index: INDEX,
      fields: ['kibana.alert.rule.name'],
      ignore_unavailable: true,
      allow_no_indices: true,
      expand_wildcards: ['open', 'hidden'],
    });
  });

  test('builds a data view with the field types', async () => {
    const esClient = createEsClient({
      'kibana.alert.rule.name': fieldCapsOf('keyword'),
      'kibana.alert.start': fieldCapsOf('date'),
      'kibana.alert.reason': fieldCapsOf('keyword', 'text'),
    });

    await expect(
      fetchDataViewBase({
        esClient,
        index: [INDEX, '.alerts-stack.alerts-default'],
        fieldNames: ['kibana.alert.rule.name', 'kibana.alert.start', 'kibana.alert.reason'],
      })
    ).resolves.toEqual({
      title: `${INDEX},.alerts-stack.alerts-default`,
      fields: [
        { name: 'kibana.alert.rule.name', type: 'string', esTypes: ['keyword'], scripted: false },
        { name: 'kibana.alert.start', type: 'date', esTypes: ['date'], scripted: false },
        {
          name: 'kibana.alert.reason',
          type: 'string',
          esTypes: ['keyword', 'text'],
          scripted: false,
        },
      ],
    });
  });

  test('marks a field with different field types across indices as a conflict', async () => {
    const esClient = createEsClient({ 'host.name': fieldCapsOf('keyword', 'long') });

    const dataView = await fetchDataViewBase({ esClient, index: INDEX, fieldNames: ['host.name'] });

    expect(dataView?.fields).toEqual([
      { name: 'host.name', type: 'conflict', esTypes: ['keyword', 'long'], scripted: false },
    ]);
  });

  test('makes a wildcard value that contains a space convert to a wildcard query', async () => {
    const esClient = createEsClient({ 'kibana.alert.rule.name': fieldCapsOf('keyword') });

    const dataView = await fetchDataViewBase({
      esClient,
      index: INDEX,
      fieldNames: ['kibana.alert.rule.name'],
    });

    expect(
      toElasticsearchQuery(fromKueryExpression('kibana.alert.rule.name: foo bar*'), dataView)
    ).toEqual({
      bool: {
        minimum_should_match: 1,
        should: [{ wildcard: { 'kibana.alert.rule.name': { value: 'foo bar*' } } }],
      },
    });
  });

  test('leaves out fields that are not mapped', async () => {
    const esClient = createEsClient({ 'kibana.alert.rule.name': fieldCapsOf('keyword') });

    const dataView = await fetchDataViewBase({
      esClient,
      index: INDEX,
      fieldNames: ['kibana.alert.rule.name', 'not.mapped'],
    });

    expect(dataView?.fields.map(({ name }) => name)).toEqual(['kibana.alert.rule.name']);
  });

  test('leaves out object, nested and metadata fields and the children of a nested field', async () => {
    const esClient = createEsClient({
      'kibana.alert.rule': fieldCapsOf('object'),
      'threat.enrichments': fieldCapsOf('nested'),
      'threat.enrichments.matched.atomic': fieldCapsOf('keyword'),
      _id: fieldCapsOf('_id'),
      'host.name': fieldCapsOf('keyword'),
    });

    const dataView = await fetchDataViewBase({
      esClient,
      index: INDEX,
      fieldNames: [
        'kibana.alert.rule',
        'threat.enrichments',
        'threat.enrichments.matched.atomic',
        '_id',
        'host.name',
      ],
    });

    expect(dataView?.fields.map(({ name }) => name)).toEqual(['host.name']);
  });

  test('leaves out the child of a nested field when only the child is requested', async () => {
    // Elasticsearch adds the ancestors of a matched field to the response.
    const esClient = createEsClient({
      threat: fieldCapsOf('object'),
      'threat.enrichments': fieldCapsOf('nested'),
      'threat.enrichments.matched': fieldCapsOf('object'),
      'threat.enrichments.matched.atomic': fieldCapsOf('keyword'),
    });

    const dataView = await fetchDataViewBase({
      esClient,
      index: INDEX,
      fieldNames: ['threat.enrichments.matched.atomic'],
    });

    expect(dataView?.fields).toEqual([]);
  });

  test('leaves out a field that is under a nested field in only some of the indices', async () => {
    const esClient = createEsClient({
      'threat.enrichments': fieldCapsOf('nested', 'object'),
      'threat.enrichments.matched.atomic': fieldCapsOf('keyword'),
    });

    const dataView = await fetchDataViewBase({
      esClient,
      index: INDEX,
      fieldNames: ['threat.enrichments.matched.atomic'],
    });

    expect(dataView?.fields).toEqual([]);
  });

  test('leaves out a field name that is not a field of the response', async () => {
    const esClient = createEsClient({});

    const dataView = await fetchDataViewBase({
      esClient,
      index: INDEX,
      fieldNames: ['constructor'],
    });

    expect(dataView?.fields).toEqual([]);
  });

  test('returns no data view and makes no request when there are no field names', async () => {
    const esClient = createEsClient({});

    await expect(
      fetchDataViewBase({ esClient, index: INDEX, fieldNames: [] })
    ).resolves.toBeUndefined();
    expect(esClient.fieldCaps).not.toHaveBeenCalled();
  });

  test('returns no data view and makes no request when a field name is a pattern', async () => {
    const esClient = createEsClient({});

    await expect(
      fetchDataViewBase({
        esClient,
        index: INDEX,
        fieldNames: ['kibana.alert.rule.name', 'kibana.alert.*'],
      })
    ).resolves.toBeUndefined();
    expect(esClient.fieldCaps).not.toHaveBeenCalled();
  });

  test('rejects when the field caps request fails', async () => {
    const esClient = { fieldCaps: jest.fn().mockRejectedValue(new Error('no such index')) };

    await expect(
      fetchDataViewBase({ esClient, index: INDEX, fieldNames: ['kibana.alert.rule.name'] })
    ).rejects.toThrow('no such index');
  });

  describe('with a cache', () => {
    test('does not request a cached field again', async () => {
      const cache = new DataViewFieldCache();
      const esClient = createEsClient({ 'kibana.alert.rule.name': fieldCapsOf('keyword') });
      const params = { esClient, index: INDEX, fieldNames: ['kibana.alert.rule.name'], cache };

      const first = await fetchDataViewBase(params);
      const second = await fetchDataViewBase(params);

      expect(esClient.fieldCaps).toHaveBeenCalledTimes(1);
      expect(second).toEqual(first);
    });

    test('requests only the fields that are not cached', async () => {
      const cache = new DataViewFieldCache();
      const esClient = createEsClient({
        'kibana.alert.rule.name': fieldCapsOf('keyword'),
        'host.name': fieldCapsOf('keyword'),
      });

      await fetchDataViewBase({
        esClient,
        index: INDEX,
        fieldNames: ['kibana.alert.rule.name'],
        cache,
      });
      const dataView = await fetchDataViewBase({
        esClient,
        index: INDEX,
        fieldNames: ['kibana.alert.rule.name', 'host.name'],
        cache,
      });

      expect(esClient.fieldCaps).toHaveBeenCalledTimes(2);
      expect(esClient.fieldCaps).toHaveBeenLastCalledWith(
        expect.objectContaining({ fields: ['host.name'] })
      );
      expect(dataView?.fields.map(({ name }) => name)).toEqual([
        'kibana.alert.rule.name',
        'host.name',
      ]);
    });

    test('requests a field again for another index', async () => {
      const cache = new DataViewFieldCache();
      const esClient = createEsClient({ 'kibana.alert.rule.name': fieldCapsOf('keyword') });
      const params = { esClient, fieldNames: ['kibana.alert.rule.name'], cache };

      await fetchDataViewBase({ ...params, index: INDEX });
      await fetchDataViewBase({ ...params, index: '.alerts-stack.alerts-default' });

      expect(esClient.fieldCaps).toHaveBeenCalledTimes(2);
    });

    test('keeps the child of a nested field out when it is cached and its parent is not', async () => {
      const cache = new DataViewFieldCache();
      const kql =
        'threat.enrichments:{ matched.atomic: foo } or threat.enrichments.matched.atomic: bar';
      const childEsClient = createEsClient({
        threat: fieldCapsOf('object'),
        'threat.enrichments': fieldCapsOf('nested'),
        'threat.enrichments.matched': fieldCapsOf('object'),
        'threat.enrichments.matched.atomic': fieldCapsOf('keyword'),
      });
      // A request for a nested path alone matches no field, so Elasticsearch returns nothing.
      const parentEsClient = createEsClient({});

      await fetchDataViewBase({
        esClient: childEsClient,
        index: INDEX,
        fieldNames: ['threat.enrichments.matched.atomic'],
        cache,
      });
      const dataView = await fetchDataViewBase({
        esClient: parentEsClient,
        index: INDEX,
        fieldNames: ['threat.enrichments', 'threat.enrichments.matched.atomic'],
        cache,
      });

      expect(parentEsClient.fieldCaps).toHaveBeenCalledWith(
        expect.objectContaining({ fields: ['threat.enrichments'] })
      );
      expect(dataView?.fields).toEqual([]);
      expect(toElasticsearchQuery(fromKueryExpression(kql), dataView)).toEqual(
        toElasticsearchQuery(fromKueryExpression(kql))
      );
    });

    test('does not cache a field that is not mapped', async () => {
      const cache = new DataViewFieldCache();
      const esClient = createEsClient({});
      const params = { esClient, index: INDEX, fieldNames: ['not.mapped'], cache };

      await fetchDataViewBase(params);
      await fetchDataViewBase(params);

      expect(esClient.fieldCaps).toHaveBeenCalledTimes(2);
    });
  });
});
