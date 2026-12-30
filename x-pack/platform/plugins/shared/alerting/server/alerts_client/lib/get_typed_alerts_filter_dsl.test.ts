/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Filter } from '@kbn/es-query';
import { buildEsQuery } from '@kbn/es-query';
import { DataViewFieldCache } from '@kbn/alerts-as-data-utils';
import { getTypedAlertsFilterDsl, hasUntypedWildcard } from './get_typed_alerts_filter_dsl';

const INDEX = '.alerts-test.alerts-default';
const RULE_NAME = 'kibana.alert.rule.name';

const fieldCapsOf = (...esTypes: string[]) =>
  Object.fromEntries(esTypes.map((type) => [type, { type, searchable: true, aggregatable: true }]));

const createEsClient = (fields: Record<string, ReturnType<typeof fieldCapsOf>>) => ({
  fieldCaps: jest.fn().mockResolvedValue({ indices: [INDEX], fields }),
});

// The query that is stored on the rule when it is saved.
const toStoredDsl = (kql: string, filters: Filter[] = []) =>
  JSON.stringify(
    buildEsQuery(undefined, [{ query: kql, language: 'kuery' }], filters, {
      allowLeadingWildcards: true,
      queryStringOptions: {},
      ignoreFilterIfFieldNotInIndex: false,
    })
  );

const toQuery = (kql: string, filters: Filter[] = []) => ({
  kql,
  filters,
  dsl: toStoredDsl(kql, filters),
});

const wildcardClause = (value: string) => ({
  bool: {
    minimum_should_match: 1,
    should: [{ wildcard: { [RULE_NAME]: { value } } }],
  },
});

const filters: Filter[] = [
  {
    meta: { key: 'kibana.alert.status', negate: false, disabled: false, type: 'phrase' },
    query: { match_phrase: { 'kibana.alert.status': 'active' } },
  },
  {
    meta: { key: 'kibana.alert.severity', negate: true, disabled: false, type: 'phrase' },
    query: { match_phrase: { 'kibana.alert.severity': 'low' } },
  },
];

describe('hasUntypedWildcard', () => {
  test.each([
    ['a wildcard value', `${RULE_NAME}: foo*`],
    ['a wildcard value that contains a space', `${RULE_NAME}: foo bar*`],
    ['a wildcard value inside a group', `kibana.alert.status: active and (not ${RULE_NAME}: *bar)`],
    ['a wildcard value without a field', 'foo*'],
  ])('is true for %s', (_, kql) => {
    expect(hasUntypedWildcard(toStoredDsl(kql))).toBe(true);
  });

  test.each([
    ['a plain value', `${RULE_NAME}: foo`],
    ['a quoted value', `${RULE_NAME}: "foo bar*"`],
    ['an existence check', `${RULE_NAME}: *`],
    ['a field name pattern with a plain value', `kibana.alert.rule.na*: foo`],
    ['an empty query', ''],
  ])('is false for %s', (_, kql) => {
    expect(hasUntypedWildcard(toStoredDsl(kql))).toBe(false);
  });

  test('is false for a wildcard that was converted with the field type', () => {
    expect(hasUntypedWildcard(JSON.stringify(wildcardClause('foo bar*')))).toBe(false);
  });
});

describe('getTypedAlertsFilterDsl', () => {
  test('converts a wildcard value on a keyword field to a wildcard query', async () => {
    const esClient = createEsClient({ [RULE_NAME]: fieldCapsOf('keyword') });

    const dsl = await getTypedAlertsFilterDsl({
      query: toQuery(`${RULE_NAME}: foo bar*`),
      index: INDEX,
      esClient,
      cache: new DataViewFieldCache(),
    });

    expect(esClient.fieldCaps).toHaveBeenCalledTimes(1);
    expect(esClient.fieldCaps).toHaveBeenCalledWith(
      expect.objectContaining({ index: INDEX, fields: [RULE_NAME] })
    );
    expect(JSON.parse(dsl!)).toEqual({
      bool: { must: [], filter: [wildcardClause('foo bar*')], should: [], must_not: [] },
    });
  });

  test('accepts a leading wildcard', async () => {
    const esClient = createEsClient({ [RULE_NAME]: fieldCapsOf('keyword') });

    const dsl = await getTypedAlertsFilterDsl({
      query: toQuery(`${RULE_NAME}: *bar baz`),
      index: INDEX,
      esClient,
      cache: new DataViewFieldCache(),
    });

    expect(JSON.parse(dsl!).bool.filter).toEqual([wildcardClause('*bar baz')]);
  });

  test('keeps the filters as they are stored', async () => {
    const esClient = createEsClient({ [RULE_NAME]: fieldCapsOf('keyword') });
    const query = toQuery(`${RULE_NAME}: foo bar*`, filters);
    const stored = JSON.parse(query.dsl);

    const dsl = await getTypedAlertsFilterDsl({
      query,
      index: INDEX,
      esClient,
      cache: new DataViewFieldCache(),
    });

    expect(esClient.fieldCaps).toHaveBeenCalledWith(
      expect.objectContaining({ fields: [RULE_NAME] })
    );
    expect(JSON.parse(dsl!)).toEqual({
      bool: {
        must: [],
        filter: [wildcardClause('foo bar*'), ...stored.bool.filter.slice(1)],
        should: [],
        must_not: stored.bool.must_not,
      },
    });
    expect(stored.bool.filter.slice(1)).toEqual([
      { match_phrase: { 'kibana.alert.status': 'active' } },
    ]);
    expect(stored.bool.must_not).toEqual([{ match_phrase: { 'kibana.alert.severity': 'low' } }]);
  });

  test('gives the stored query again for a wildcard value on a text field', async () => {
    const esClient = createEsClient({ 'kibana.alert.reason': fieldCapsOf('text') });
    const query = toQuery('kibana.alert.reason: foo bar*');

    const dsl = await getTypedAlertsFilterDsl({
      query,
      index: INDEX,
      esClient,
      cache: new DataViewFieldCache(),
    });

    expect(JSON.parse(dsl!)).toEqual(JSON.parse(query.dsl));
  });

  test('does not look up a field again that is in the cache', async () => {
    const esClient = createEsClient({ [RULE_NAME]: fieldCapsOf('keyword') });
    const params = {
      query: toQuery(`${RULE_NAME}: foo bar*`),
      index: INDEX,
      esClient,
      cache: new DataViewFieldCache(),
    };

    const first = await getTypedAlertsFilterDsl(params);
    const second = await getTypedAlertsFilterDsl(params);

    expect(esClient.fieldCaps).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
  });

  describe('returns undefined, so the stored query is used', () => {
    test.each([
      ['has no wildcard value', toQuery(`${RULE_NAME}: foo`)],
      ['has only an existence check', toQuery(`${RULE_NAME}: *`)],
      [
        'was already converted with the field type',
        {
          kql: `${RULE_NAME}: foo bar*`,
          filters: [],
          dsl: JSON.stringify(wildcardClause('foo bar*')),
        },
      ],
      ['has no KQL', { kql: '', filters, dsl: toStoredDsl('', filters) }],
      ['has no stored query', { kql: `${RULE_NAME}: foo bar*`, filters: [] }],
    ])('without a request when the filter %s', async (_, query) => {
      const esClient = createEsClient({ [RULE_NAME]: fieldCapsOf('keyword') });

      await expect(
        getTypedAlertsFilterDsl({ query, index: INDEX, esClient, cache: new DataViewFieldCache() })
      ).resolves.toBeUndefined();
      expect(esClient.fieldCaps).not.toHaveBeenCalled();
    });

    test.each([
      ['names no field', 'foo*'],
      ['uses a field name pattern', 'kibana.alert.rule.*: foo bar*'],
    ])('without a request when the KQL %s', async (_, kql) => {
      const esClient = createEsClient({ [RULE_NAME]: fieldCapsOf('keyword') });

      await expect(
        getTypedAlertsFilterDsl({
          query: toQuery(kql),
          index: INDEX,
          esClient,
          cache: new DataViewFieldCache(),
        })
      ).resolves.toBeUndefined();
      expect(esClient.fieldCaps).not.toHaveBeenCalled();
    });

    test('when the field is not mapped', async () => {
      const esClient = createEsClient({});

      await expect(
        getTypedAlertsFilterDsl({
          query: toQuery(`${RULE_NAME}: foo bar*`),
          index: INDEX,
          esClient,
          cache: new DataViewFieldCache(),
        })
      ).resolves.toBeUndefined();
      expect(esClient.fieldCaps).toHaveBeenCalledTimes(1);
    });
  });

  test('rejects when the field types cannot be read', async () => {
    const esClient = { fieldCaps: jest.fn().mockRejectedValue(new Error('field caps failed')) };

    await expect(
      getTypedAlertsFilterDsl({
        query: toQuery(`${RULE_NAME}: foo bar*`),
        index: INDEX,
        esClient,
        cache: new DataViewFieldCache(),
      })
    ).rejects.toThrow('field caps failed');
  });
});
