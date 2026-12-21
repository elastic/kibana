/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Feature } from '@kbn/significant-events-schema';
import {
  resolveEsQueryEntity,
  toKnownServices,
  type EsQueryEntityResolution,
} from './resolve_es_query_entity';

const createService = (name: string, overrides: Partial<Feature> = {}): Feature => ({
  id: name,
  uuid: `uuid-${name}`,
  source_id: 'source-1',
  type: 'entity',
  subtype: 'service',
  title: name,
  description: '',
  confidence: 90,
  properties: { name },
  ...overrides,
});

const knownServices = toKnownServices(
  ['checkout', 'inventory', 'Payment-API', 'platform', 'data'].map((name) => createService(name))
);

const resolveEsql = (
  esql: string,
  { tags = [], alertGrouping }: { tags?: string[]; alertGrouping?: unknown } = {}
): EsQueryEntityResolution =>
  resolveEsQueryEntity({
    rule: { tags, params: { searchType: 'esqlQuery', esqlQuery: { esql } } },
    knownServices,
    alertGrouping,
  });

const resolveSavedSearch = (
  query: string,
  {
    filter = [],
    language = 'kuery',
    index = 'logs-*',
  }: { filter?: unknown[]; language?: string; index?: string } = {}
): EsQueryEntityResolution =>
  resolveEsQueryEntity({
    rule: {
      tags: [],
      params: {
        searchType: 'searchSource',
        searchConfiguration: { query: { query, language }, filter, index },
      },
    },
    knownServices,
  });

const resolveDsl = (esQuery: string, index = ['logs-*']): EsQueryEntityResolution =>
  resolveEsQueryEntity({
    rule: { tags: [], params: { searchType: 'esQuery', esQuery, index } },
    knownServices,
  });

const servicePill = (name: string, meta: Record<string, unknown> = {}) => ({
  meta: { index: 'data-view-id', ...meta },
  query: { match_phrase: { 'service.name': name } },
});

const resolved = (name: string, statedBy: 'alert_group' | 'rule' = 'rule') => ({
  status: 'resolved',
  entity: { type: 'service', name },
  statedBy,
});

describe('resolveEsQueryEntity', () => {
  it('is ambiguous when the query or group states two exact spellings', () => {
    const esql = 'FROM logs-* | WHERE service.name == "checkout" OR service.name == "Checkout"';
    const query = { terms: { 'service.name': ['checkout', 'Checkout'] } };
    const ambiguous = { status: 'ambiguous' };
    expect({
      esql: resolveEsql(esql),
      dsl: resolveDsl(JSON.stringify({ query })),
      group: resolveEsql('FROM logs-*', {
        alertGrouping: { service: { name: 'checkout' }, 'service.name': 'Checkout' },
      }),
    }).toEqual({ esql: ambiguous, dsl: ambiguous, group: ambiguous });
  });

  describe('ES|QL rules', () => {
    it.each([
      'FROM logs-* | WHERE service.name == "checkout" AND log.level == "error"',
      'FROM logs-* | WHERE service.name : "checkout"',
      'FROM logs-* | WHERE service.name IN ("checkout")',
      'FROM logs-* | WHERE `service.name` == "checkout"',
      'FROM logs-* | WHERE resource.attributes.service.name == "checkout"',
      'FROM logs-* | WHERE service_name == "checkout"',
      'FROM logs-* METADATA _id // errors only\n| WHERE log.level == "error" | WHERE service.name == "checkout"',
    ])('resolves a positive service filter: %s', (esql) => {
      expect(resolveEsql(esql)).toEqual(resolved('checkout'));
    });

    it('returns the name as the engine stores it', () => {
      expect(resolveEsql('FROM logs-* | WHERE service.name == "payment-api"')).toEqual(
        resolved('Payment-API')
      );
    });

    it('matches a single stated spelling without regard to case', () => {
      expect(resolveEsql('FROM logs-* | WHERE service.name == "CHECKOUT"')).toEqual(
        resolved('checkout')
      );
      expect(
        resolveEsql('FROM logs-* | WHERE service.name IN ("CHECKOUT", "CHECKOUT")', {
          tags: ['service:Checkout'],
        })
      ).toEqual(resolved('checkout'));
    });

    it.each([
      'FROM logs-* | WHERE service.name != "checkout"',
      'FROM logs-* | WHERE NOT (service.name == "checkout")',
      'FROM logs-* | WHERE service.name NOT IN ("checkout")',
      'FROM logs-* | WHERE (service.name == "checkout") == false',
      'FROM logs-* | WHERE service.name LIKE "check*"',
      'FROM logs-* | WHERE service.name == "checkout" OR log.level == "error"',
      'FROM logs-* | STATS errors = COUNT(*) BY service.name | WHERE service.name == "checkout"',
      'FROM logs-checkout-* | WHERE log.level == "error"',
      'FROM logs-* | WHERE data_stream.dataset == "checkout.log"',
      'FROM logs-* | WHERE container.name == "checkout"',
      'FROM logs-* | WHERE kubernetes.labels.team == "platform"',
      'FROM logs-checkout-*::data | WHERE log.level == "error"',
      'FROM logs-* | WHERE peer.service.name == "checkout"',
      'FROM logs-* | EVAL service.name = host.name | WHERE service.name == "checkout"',
      'FROM logs-* | RENAME host.name AS service.name | WHERE service.name == "checkout"',
      'FROM logs-* | DISSECT message "%{service.name} %{rest}" | WHERE service.name == "checkout"',
      'FROM logs-* | ENRICH hosts ON host.name WITH service.name | WHERE service.name == "checkout"',
      'ROW service.name = "checkout" | WHERE service.name == "checkout"',
      'LET a = (FROM logs-* | EVAL service.name = host.name); FROM a | WHERE service.name == "checkout"',
      'FROM logs-* | WHERE service_name : "checkout"',
    ])('states no service: %s', (esql) => {
      expect(resolveEsql(esql)).toEqual({ status: 'no_service_stated' });
    });

    it.each([
      'FROM logs-* | WHERE service.name IN ("checkout", "inventory")',
      'FROM logs-* | WHERE service.name == "checkout" OR service.name == "inventory"',
      'FROM logs-* | WHERE service.name IN ("checkout", "something-else")',
    ])('is ambiguous when the filter states two services: %s', (esql) => {
      expect(resolveEsql(esql)).toEqual({ status: 'ambiguous' });
    });

    it.each([
      'FROM logs-checkout-* | WHERE service.name == "something-else"',
      'FROM logs-* | WHERE service.name == " checkout "',
    ])('does not resolve a service the engine does not know: %s', (esql) => {
      expect(resolveEsql(esql)).toEqual({ status: 'unknown_service' });
    });

    it.each(['FROM logs-* | WHERE service.name == "checkout" AND', 'THIS IS NOT ESQL ((('])(
      'does not read a query with a parse error: %s',
      (esql) => {
        expect(resolveEsql(esql, { tags: ['service:checkout'] })).toEqual({ status: 'unparsable' });
      }
    );
  });

  describe('saved search rules', () => {
    it.each(['service.name: "checkout" and log.level: "ERROR"', 'service.name: checkout'])(
      'resolves a KQL service filter: %s',
      (query) => {
        expect(resolveSavedSearch(query)).toEqual(resolved('checkout'));
      }
    );

    it('resolves next to a clause with a leading wildcard', () => {
      expect(resolveSavedSearch('service.name: checkout and not message: *debug*')).toEqual(
        resolved('checkout')
      );
    });

    it('resolves a filter pill', () => {
      expect(resolveSavedSearch('', { filter: [servicePill('inventory')] })).toEqual(
        resolved('inventory')
      );
    });

    it.each([
      ['a negated KQL filter', 'not service.name: checkout', []],
      ['a KQL wildcard', 'service.name: check*', []],
      ['a wildcard field', '*.service.name: checkout', []],
      ['the service of a peer', 'peer.service.name: checkout', []],
      [
        'an OR with a branch that names no service',
        'service.name: checkout or log.level: error',
        [],
      ],
      ['a negated pill', '', [servicePill('checkout', { negate: true })]],
      ['a disabled pill', '', [servicePill('checkout', { disabled: true })]],
      ['the index of the data view', 'message: "timeout"', []],
    ])('states no service for %s', (_, query, filter) => {
      expect(resolveSavedSearch(query, { filter, index: 'logs-checkout-*' })).toEqual({
        status: 'no_service_stated',
      });
    });

    it('states no service for a Lucene query, which is not translated to exact clauses', () => {
      expect(resolveSavedSearch('service.name:checkout', { language: 'lucene' })).toEqual({
        status: 'no_service_stated',
      });
    });

    it('is ambiguous when the query and a pill state different services', () => {
      expect(
        resolveSavedSearch('service.name: checkout', { filter: [servicePill('inventory')] })
      ).toEqual({ status: 'ambiguous' });
      expect(resolveSavedSearch('service.name: (inventory or checkout)')).toEqual({
        status: 'ambiguous',
      });
    });

    it('is ambiguous when a pill without meta states another service', () => {
      const pill = { query: { match_phrase: { 'service.name': 'inventory' } } };
      expect(resolveSavedSearch('service.name: checkout', { filter: [pill] })).toEqual({
        status: 'ambiguous',
      });
    });

    it('states no service when an ad hoc data view has runtime fields', () => {
      const index = { title: 'logs-*', runtimeFieldMap: { 'service.name': { type: 'keyword' } } };
      const searchConfiguration = {
        query: { query: 'service.name: checkout', language: 'kuery' },
        index,
      };
      expect(
        resolveEsQueryEntity({
          rule: { tags: [], params: { searchType: 'searchSource', searchConfiguration } },
          knownServices,
        })
      ).toEqual({ status: 'no_service_stated' });
    });

    it('states no service when an ad hoc data view has a scripted field', () => {
      const index = {
        title: 'logs-*',
        fields: { 'service.name': { scripted: true, script: "return 'checkout';" } },
      };
      const searchConfiguration = {
        query: { query: 'service.name: checkout', language: 'kuery' },
        index,
      };
      expect(
        resolveEsQueryEntity({
          rule: { tags: [], params: { searchType: 'searchSource', searchConfiguration } },
          knownServices,
        })
      ).toEqual({ status: 'no_service_stated' });
    });

    it('reads pills that do not trigger highlighting', () => {
      const searchConfiguration = {
        query: { query: 'service.name: checkout', language: 'kuery' },
        nonHighlightingFilters: [servicePill('inventory')],
      };
      expect(
        resolveEsQueryEntity({
          rule: { tags: [], params: { searchType: 'searchSource', searchConfiguration } },
          knownServices,
        })
      ).toEqual({ status: 'ambiguous' });
    });

    it.each([
      ['its query', undefined],
      ['its group', { 'service.name': 'checkout' }],
    ])('does not read %s when the search has a parent', (_, alertGrouping) => {
      const searchConfiguration = {
        query: { query: 'service.name: checkout', language: 'kuery' },
        parent: { index: { runtimeFieldMap: { 'service.name': { type: 'keyword' } } } },
      };
      expect(
        resolveEsQueryEntity({
          rule: { tags: [], params: { searchType: 'searchSource', searchConfiguration } },
          knownServices,
          alertGrouping,
        })
      ).toEqual({ status: 'no_service_stated' });
    });

    it('does not read malformed KQL', () => {
      expect(resolveSavedSearch('service.name: ((')).toEqual({ status: 'unparsable' });
    });
  });

  describe('query DSL rules', () => {
    const body = (query: unknown, rest: Record<string, unknown> = {}) =>
      JSON.stringify({ query, ...rest });

    it.each([
      ['term', { term: { 'service.name': 'checkout' } }],
      ['term with value', { term: { 'service.name': { value: 'checkout' } } }],
      ['terms', { terms: { 'service.name': ['checkout'] } }],
      ['match_phrase', { match_phrase: { 'service.name': 'checkout' } }],
      ['bool filter', { bool: { filter: [{ term: { 'service.name': 'checkout' } }] } }],
      ['bool must', { bool: { must: { term: { 'service.name': 'checkout' } } } }],
      [
        'constant_score filter',
        { constant_score: { filter: { term: { 'service.name': 'checkout' } } } },
      ],
      [
        'should, when nothing else is required',
        { bool: { should: [{ term: { 'service.name': 'checkout' } }] } },
      ],
    ])('resolves a required %s clause', (_, query) => {
      expect(resolveDsl(body(query))).toEqual(resolved('checkout'));
    });

    it.each([
      ['must_not', { bool: { must_not: [{ term: { 'service.name': 'checkout' } }] } }],
      [
        'an optional should next to a filter',
        {
          bool: {
            filter: [{ term: { 'log.level': 'error' } }],
            should: [{ term: { 'service.name': 'checkout' } }],
          },
        },
      ],
      ['a wildcard query', { wildcard: { 'service.name': 'check*' } }],
      ['a dataset', { term: { 'data_stream.dataset': 'checkout.log' } }],
      ['a fuzzy match', { match: { 'service.name': { query: 'checkout', fuzziness: 2 } } }],
      ['the service of a peer', { term: { 'peer.service.name': 'checkout' } }],
      ['a field that may be mapped as text', { term: { service_name: 'checkout' } }],
    ])('states no service for %s', (_, query) => {
      expect(resolveDsl(body(query), ['logs-checkout-*'])).toEqual({ status: 'no_service_stated' });
    });

    it('reads only the query, not aggregations', () => {
      const aggs = { by_service: { filter: { term: { 'service.name': 'checkout' } } } };
      expect(resolveDsl(body({ match_all: {} }, { aggs }))).toEqual({
        status: 'no_service_stated',
      });
    });

    it('states no service when a runtime field redefines the service field', () => {
      const runtimeMappings = { 'service.name': { type: 'keyword', script: "emit('checkout')" } };
      expect(
        resolveDsl(
          body({ term: { 'service.name': 'checkout' } }, { runtime_mappings: runtimeMappings })
        )
      ).toEqual({ status: 'no_service_stated' });
    });

    it('states no service when the body has any runtime field, such as a composite one', () => {
      const runtimeMappings = {
        service: { type: 'composite', fields: { name: { type: 'keyword' } } },
      };
      expect(
        resolveDsl(
          body({ term: { 'service.name': 'checkout' } }, { runtime_mappings: runtimeMappings })
        )
      ).toEqual({ status: 'no_service_stated' });
    });

    it('states no service for a clause with two query types', () => {
      const clause = {
        term: { 'service.name': 'checkout' },
        terms: { 'service.name': ['inventory'] },
      };
      expect(resolveDsl(body(clause))).toEqual({ status: 'no_service_stated' });
    });

    it('is ambiguous for two terms', () => {
      expect(resolveDsl(body({ terms: { 'service.name': ['checkout', 'inventory'] } }))).toEqual({
        status: 'ambiguous',
      });
    });

    it.each(['{not json', '{"aggs":{}}'])('does not read an invalid body: %s', (esQuery) => {
      expect(resolveDsl(esQuery, ['logs-checkout-*'])).toEqual({ status: 'unparsable' });
    });
  });

  describe('rule tags', () => {
    it.each(['service:checkout', 'service.name:checkout'])(
      'resolves when the tag %s agrees with the query',
      (tag) => {
        expect(
          resolveEsql('FROM logs-* | WHERE service.name == "checkout"', { tags: [tag] })
        ).toEqual(resolved('checkout'));
      }
    );

    it('does not resolve a tag on its own', () => {
      expect(
        resolveEsql('FROM logs-* | WHERE log.level == "error"', { tags: ['service:checkout'] })
      ).toEqual({ status: 'no_service_stated' });
    });

    it('does not resolve a tag next to a service filter on a wildcard field', () => {
      const searchConfiguration = { query: { query: 'servi*.name: inventory', language: 'kuery' } };
      expect(
        resolveEsQueryEntity({
          rule: {
            tags: ['service:checkout'],
            params: { searchType: 'searchSource', searchConfiguration },
          },
          knownServices,
        })
      ).toEqual({ status: 'no_service_stated' });
    });

    it('ignores every other tag', () => {
      expect(
        resolveEsql('FROM logs-* | WHERE log.level == "error"', { tags: ['checkout', 'team:x'] })
      ).toEqual({ status: 'no_service_stated' });
    });

    it.each([
      ['a negated filter', 'FROM logs-* | WHERE service.name != "inventory"'],
      ['a value on the left', 'FROM logs-* | WHERE "inventory" == service.name'],
      [
        'a filter after another command',
        'FROM logs-* | EVAL x = 1 | WHERE service.name == "inventory"',
      ],
      ['KQL text', 'FROM logs-* | WHERE KQL("service.name: inventory")'],
    ])('does not trust a tag next to a service filter it cannot read: %s', (_, esql) => {
      expect(resolveEsql(esql, { tags: ['service:checkout'] })).toEqual({
        status: 'no_service_stated',
      });
    });

    it.each([
      ['a term with a boost', { term: { 'service.name': { value: 'inventory', boost: 2 } } }],
      ['an exclusion', { bool: { must_not: [{ term: { 'service.name': 'inventory' } }] } }],
      [
        'two required should clauses',
        {
          bool: {
            should: [{ term: { 'service.name': 'inventory' } }, { term: { 'log.level': 'error' } }],
            minimum_should_match: 2,
          },
        },
      ],
    ])('does not trust a tag next to a query DSL service clause it cannot read: %s', (_, query) => {
      expect(
        resolveEsQueryEntity({
          rule: {
            tags: ['service:checkout'],
            params: { searchType: 'esQuery', esQuery: JSON.stringify({ query }) },
          },
          knownServices,
        })
      ).toEqual({ status: 'no_service_stated' });
    });

    it('is ambiguous when the tag and the query state different services', () => {
      expect(
        resolveEsql('FROM logs-* | WHERE service.name == "something-else"', {
          tags: ['service:checkout'],
        })
      ).toEqual({ status: 'ambiguous' });
    });
  });

  describe('rules grouped by service', () => {
    const grouped =
      'FROM logs-* | WHERE service.name IN ("checkout", "inventory") | STATS c = COUNT(*) BY service.name';

    it.each([
      ['nested', { service: { name: 'inventory' } }],
      ['flat', { 'service.name': 'inventory' }],
    ])('takes the service of this alert from its %s group', (_, alertGrouping) => {
      expect(resolveEsql(grouped, { alertGrouping })).toEqual(resolved('inventory', 'alert_group'));
    });

    it('does not fall back to the rule when the group names an unknown service', () => {
      expect(
        resolveEsql('FROM logs-* | WHERE service.name == "checkout"', {
          alertGrouping: { 'service.name': 'something-else' },
          tags: ['service:checkout'],
        })
      ).toEqual({ status: 'unknown_service' });
    });

    it.each([
      ['an array', { 'service.name': ['something-else'] }],
      ['null', { 'service.name': null }],
      ['a number', { service: { name: 7 } }],
    ])('does not fall back to the rule when the group value is %s', (_, alertGrouping) => {
      expect(
        resolveEsql('FROM logs-* | WHERE service.name == "checkout"', { alertGrouping })
      ).toEqual({ status: 'unknown_service' });
    });

    it.each([
      [
        'a dotted key above a nested one',
        { 'resource.attributes': { 'service.name': 'something-else' } },
      ],
      ['an object as the value', { service: { name: { other: 'inventory' } } }],
      ['an empty object as the value', { service: { name: {} } }],
    ])('treats %s as the group and does not fall back to the rule', (_, alertGrouping) => {
      expect(
        resolveEsql('FROM logs-* | WHERE service.name == "checkout"', { alertGrouping })
      ).toEqual({ status: 'unknown_service' });
    });

    it('is ambiguous when two spellings of one group field disagree', () => {
      const attributes = { service: { name: 'checkout' }, 'service.name': 'inventory' };
      expect(resolveEsql(grouped, { alertGrouping: { resource: { attributes } } })).toEqual({
        status: 'ambiguous',
      });
    });

    it('is ambiguous when a nested and a flat group key disagree', () => {
      expect(
        resolveEsql(grouped, {
          alertGrouping: { service: { name: 'checkout' }, 'service.name': 'inventory' },
        })
      ).toEqual({ status: 'ambiguous' });
    });

    it.each([
      'FROM logs-* | EVAL service.name = "checkout" | STATS c = COUNT(*) BY service.name',
      'FROM logs-* | STATS c = COUNT(*) BY host.name | RENAME host.name AS service.name',
      'FROM logs-* | STATS c = COUNT(*) BY service.name = host.name',
      'LET a = (FROM logs-*); FROM a | STATS c = COUNT(*) BY service.name',
    ])('does not trust a group the query may have redefined: %s', (esql) => {
      expect(resolveEsql(esql, { alertGrouping: { 'service.name': 'checkout' } })).toEqual({
        status: 'no_service_stated',
      });
    });

    it('does not trust a group when a runtime field may redefine it', () => {
      const esQuery = JSON.stringify({
        query: { match_all: {} },
        runtime_mappings: { 'service.name': { type: 'keyword', script: "emit('checkout')" } },
      });
      expect(
        resolveEsQueryEntity({
          rule: { tags: [], params: { searchType: 'esQuery', esQuery } },
          knownServices,
          alertGrouping: { 'service.name': 'checkout' },
        })
      ).toEqual({ status: 'no_service_stated' });
    });

    it('reads the rule when the group is not a service', () => {
      expect(
        resolveEsql('FROM logs-* | WHERE service.name == "checkout"', {
          alertGrouping: { 'cloud.region': 'us-east-1', 'peer.service.name': 'inventory' },
        })
      ).toEqual(resolved('checkout'));
    });
  });
});

describe('unread required conditions', () => {
  const known = toKnownServices(['gateway', 'cart', 'checkout'].map((name) => createService(name)));
  const read = (params: Record<string, unknown>, alertGrouping?: unknown) =>
    resolveEsQueryEntity({ rule: { tags: [], params }, knownServices: known, alertGrouping });
  const esql = (query: string, alertGrouping?: unknown) =>
    read({ searchType: 'esqlQuery', esqlQuery: { esql: query } }, alertGrouping);
  const saved = (query: unknown, filter: unknown[] = [], nonHighlightingFilters: unknown[] = []) =>
    read({
      searchType: 'searchSource',
      searchConfiguration: { query, filter, nonHighlightingFilters, index: 'logs-*' },
    });
  const dsl = (query: unknown) =>
    read({ searchType: 'esQuery', esQuery: JSON.stringify({ query }) });
  const kql = (query: string) => ({ language: 'kuery', query });
  const gateway = { term: { 'resource.service.name': 'gateway' } };
  const cart = { term: { 'service.name': 'cart' } };
  const gatewayKql = 'resource.service.name: gateway';
  const source = 'FROM logs-* | WHERE resource.service.name == "gateway"';
  /** The clause next to a required `gateway`. */
  const beside = (clause: unknown) => dsl({ bool: { filter: [gateway, clause] } });
  const ambiguous = { status: 'ambiguous' };

  // The examples of elastic/nightshift-program#2832. Each resolved `gateway` before.
  it.each([
    ['ES|QL LIKE', () => esql(`${source} AND service.name LIKE "car*"`)],
    ['ES|QL OR false', () => esql(`${source} AND (service.name == "cart" OR false)`)],
    ['ES|QL KQL()', () => esql(`${source} AND KQL("service.name: cart")`)],
    ['KQL wildcard', () => saved(kql(`${gatewayKql} and service.name: car*`))],
    ['KQL double negation', () => saved(kql(`${gatewayKql} and not not service.name: cart`))],
    ['DSL boosted term', () => beside({ term: { 'service.name': { value: 'cart', boost: 2 } } })],
    [
      'DSL required should beside match_none',
      () =>
        dsl({
          bool: { filter: [gateway], should: [cart, { match_none: {} }], minimum_should_match: 1 },
        }),
    ],
  ])('is ambiguous for a second service condition it cannot read: %s', (_, resolve) => {
    expect(resolve()).toEqual(ambiguous);
  });

  it('reads the ES|QL commands after WHERE', () => {
    expect(esql(`${source} | KEEP service.name`)).toEqual(resolved('gateway'));
    expect(esql(`${source} | STATS c = COUNT(*) BY service.name`)).toEqual(resolved('gateway'));
    expect(esql(`${source} | STATS c = COUNT(*) BY host.name | WHERE c > 5`)).toEqual(
      resolved('gateway')
    );
    expect(esql(`${source} | INLINE STATS c = COUNT(*) BY host.name | WHERE c > 5`)).toEqual(
      resolved('gateway')
    );
    expect(esql(`${source} | KEEP service.name | WHERE service.name LIKE "car*"`)).toEqual(
      ambiguous
    );
    expect(
      esql(`${source} | STATS c = COUNT(*) WHERE service.name == "cart" BY log.level`)
    ).toEqual(ambiguous);
  });

  it('leaves a command it does not know unread', () => {
    expect(esql(`${source} | ENRICH services ON host.name WITH service.name`)).toEqual(ambiguous);
    expect(esql(`${source} | MV_EXPAND tags`)).toEqual(ambiguous);
  });

  it('does not follow a column through RENAME', () => {
    // Elasticsearch reads the mixed quoting as `service.name`; the AST does not.
    expect(esql(`${source} | RENAME serv\`ice\`.name AS x | WHERE x == "cart"`)).toEqual(ambiguous);
  });

  it('treats a function that takes a text and no column as unread', () => {
    for (const call of ['QSTR("service.name: cart")', 'NEW_SEARCH("service.name: cart")']) {
      expect(esql(`${source} AND ${call}`)).toEqual(ambiguous);
    }
    expect(esql(`${source} AND TO_UPPER(log.level) == "ERROR"`)).toEqual(resolved('gateway'));
    expect(
      esql(`${source} | STATS p = PERCENTILE(event.duration, 95) BY host.name | WHERE p > 1000`)
    ).toEqual(resolved('gateway'));
  });

  it('checks the column a function reads', () => {
    const extracted = 'FIELD_EXTRACT(resource.attributes, "service.name")';
    expect(esql(`${source} AND ${extracted} == "cart"`)).toEqual(ambiguous);
    expect(esql(`${source} | EVAL x = ${extracted} | WHERE x == "cart"`)).toEqual(ambiguous);
    expect(esql(`${source} AND TO_LOWER(service.name) == "cart"`)).toEqual(ambiguous);
  });

  it('recognises a function name in backticks', () => {
    expect(esql(`${source} AND \`LENGTH\`(message) > 0`)).toEqual(resolved('gateway'));
    expect(
      esql(`${source} AND NOT (NOT \`KQL\`("service.name: cart") OR log.level == "error")`)
    ).toEqual(ambiguous);
  });

  it('reads a quoted, segmented ES|QL column as the same column', () => {
    expect(esql('FROM logs-* | WHERE `service`.`name` == "cart"')).toEqual(resolved('cart'));
    expect(esql(`${source} AND \`service\`.\`name\` == "cart"`)).toEqual(ambiguous);
    // The grouped column is redefined, so the alert group is not the document's service.
    expect(
      esql(
        'FROM logs-* | WHERE service.name == "cart" | STATS n = COUNT(*) BY `service`.`name` = host.name',
        { service: { name: 'gateway' } }
      )
    ).toEqual({ status: 'no_service_stated' });
  });

  it('knows when a should clause is required', () => {
    // A bool with no must and no filter requires one should clause, also with a minimum of 0.
    expect(beside({ bool: { should: [cart], minimum_should_match: '0' } })).toEqual(ambiguous);
    expect(dsl({ bool: { should: [cart], minimum_should_match: 0 } })).toEqual(resolved('cart'));
    expect(
      dsl({
        bool: {
          filter: [gateway],
          should: [cart, { term: { 'log.level': 'error' } }],
          minimum_should_match: 2,
        },
      })
    ).toEqual(ambiguous);
    expect(dsl({ bool: { filter: [gateway], should: [cart], minimum_should_match: 0 } })).toEqual(
      resolved('gateway')
    );
  });

  it('refuses a query type it cannot read', () => {
    for (const clause of [
      { wrapper: { query: 'eyJ0ZXJtIjp7InNlcnZpY2UubmFtZSI6ImNhcnQifX0=' } },
      { multi_match: { fields: ['message'], query: 'cart' } },
      { query_string: { fields: ['message'], query: 'cart', quote_field_suffix: '.x' } },
      { query_string: { fields: ['message'], query: 'service.name:cart' } },
    ]) {
      expect(beside(clause)).toEqual(ambiguous);
    }
    // The form KQL gives a wildcard value.
    expect(beside({ query_string: { fields: ['message'], query: '*cart*' } })).toEqual(
      resolved('gateway')
    );
  });

  it('checks if a field name can reach a service field', () => {
    for (const field of [
      'service',
      'service.name',
      'service.name.keyword',
      '*.keyword',
      'serv?ce.name',
      '_field_names',
    ]) {
      expect(beside({ exists: { field } })).toEqual(ambiguous);
    }
    for (const field of ['host', 'peer.service.name']) {
      expect(beside({ exists: { field } })).toEqual(resolved('gateway'));
    }
  });

  it('checks the path of a nested query', () => {
    expect(beside({ nested: { path: 'service', query: { match_all: {} } } })).toEqual(ambiguous);
    expect(beside({ nested: { path: 'user', query: { match_all: {} } } })).toEqual(
      resolved('gateway')
    );
  });

  it('keeps a legacy saved query unread', () => {
    expect(saved('service.name:cart', [servicePill('gateway')])).toEqual(ambiguous);
    expect(saved(gateway)).toEqual({ status: 'no_service_stated' });
  });
});

describe('odd input', () => {
  const params = { searchType: 'esqlQuery', esqlQuery: { esql: 'FROM logs-*' } };

  it.each([[undefined], [[7, null]], [{ a: 1 }]])('does not throw for tags %p', (tags) => {
    expect(resolveEsQueryEntity({ rule: { tags, params }, knownServices })).toEqual({
      status: 'no_service_stated',
    });
  });

  it('does not throw for a very deep group', () => {
    const deep: Record<string, unknown> = {};
    let cursor = deep;
    for (let i = 0; i < 20000; i++) {
      const next: Record<string, unknown> = {};
      cursor.a = next;
      cursor = next;
    }
    expect(
      resolveEsQueryEntity({ rule: { tags: [], params }, knownServices, alertGrouping: deep })
    ).toEqual({ status: 'no_service_stated' });
  });
});

describe('toKnownServices', () => {
  it('keeps both of two features that share a name in another case', () => {
    const known = toKnownServices([createService('Checkout'), createService('checkout')]);
    const resolve = (esql: string) =>
      resolveEsQueryEntity({
        rule: { tags: [], params: { searchType: 'esqlQuery', esqlQuery: { esql } } },
        knownServices: known,
      });

    expect(resolve('FROM logs-* | WHERE service.name == "checkout"')).toEqual(resolved('checkout'));
    expect(resolve('FROM logs-* | WHERE service.name == "CHECKOUT"')).toEqual({
      status: 'ambiguous',
    });
  });

  it('is ambiguous when a tag names the other spelling of two known services', () => {
    const known = toKnownServices([createService('Checkout'), createService('checkout')]);
    const resolve = (tag: string) =>
      resolveEsQueryEntity({
        rule: {
          tags: [tag],
          params: {
            searchType: 'esqlQuery',
            esqlQuery: { esql: 'FROM logs-* | WHERE service.name == "Checkout"' },
          },
        },
        knownServices: known,
      });

    expect(resolve('service:Checkout')).toEqual(resolved('Checkout'));
    expect(resolve('service:checkout')).toEqual({ status: 'ambiguous' });
    expect(resolve('service:CHECKOUT')).toEqual({ status: 'ambiguous' });
  });

  it('leaves out a service without a name', () => {
    expect(toKnownServices([createService('', { id: '', title: '' })]).size).toBe(0);
  });

  it('leaves out features that are not one service', () => {
    const result = toKnownServices([
      createService('database', { type: 'dependency' }),
      createService('all', { id: 'services:source-1' }),
      createService('checkout'),
    ]);
    expect([...result.keys()]).toEqual(['checkout']);
  });
});
