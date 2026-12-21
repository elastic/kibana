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
  const read = (params: Record<string, unknown>, tags: string[] = []) =>
    resolveEsQueryEntity({ rule: { tags, params }, knownServices: known });
  const esql = (query: string) => read({ searchType: 'esqlQuery', esqlQuery: { esql: query } });
  const saved = (query: unknown, filter: unknown[] = [], nonHighlightingFilters: unknown[] = []) =>
    read({
      searchType: 'searchSource',
      searchConfiguration: { query, filter, nonHighlightingFilters, index: 'logs-*' },
    });
  const dsl = (query: unknown, rest: Record<string, unknown> = {}) =>
    read({ searchType: 'esQuery', esQuery: JSON.stringify({ query, ...rest }) });
  const gateway = { term: { 'resource.service.name': 'gateway' } };
  const cart = { term: { 'service.name': 'cart' } };
  const gatewayKql = 'resource.service.name: gateway';
  const source = 'FROM logs-* | WHERE resource.service.name == "gateway"';

  it('issue 2832: refuses ES|QL LIKE beside an exact service', () => {
    expect(esql(`${source} AND service.name LIKE "car*"`)).toEqual({ status: 'ambiguous' });
  });

  it('issue 2832: does not drop the service branch of an ES|QL OR with false', () => {
    expect(esql(`${source} AND (service.name == "cart" OR false)`)).toEqual({
      status: 'ambiguous',
    });
  });

  it('issue 2832: treats ES|QL KQL text as opaque', () => {
    expect(esql(`${source} AND KQL("service.name: cart")`)).toEqual({ status: 'ambiguous' });
  });

  it('issue 2832: refuses a KQL wildcard on another service field', () => {
    expect(saved({ language: 'kuery', query: `${gatewayKql} and service.name: car*` })).toEqual({
      status: 'ambiguous',
    });
  });

  it('issue 2832: refuses double-negated KQL on another service field', () => {
    expect(
      saved({ language: 'kuery', query: `${gatewayKql} and not not service.name: cart` })
    ).toEqual({ status: 'ambiguous' });
  });

  it('issue 2832: refuses a boosted service term in query DSL', () => {
    expect(
      dsl({
        bool: {
          filter: [gateway, { term: { 'service.name': { value: 'cart', boost: 2 } } }],
        },
      })
    ).toEqual({ status: 'ambiguous' });
  });

  it('issue 2832: does not drop a required should branch beside match_none', () => {
    expect(
      dsl({
        bool: {
          filter: [gateway],
          should: [cart, { match_none: {} }],
          minimum_should_match: 1,
        },
      })
    ).toEqual({ status: 'ambiguous' });
  });

  it('still recognizes two plain conditions', () => {
    expect(saved({ language: 'kuery', query: `${gatewayKql} and service.name: cart` })).toEqual({
      status: 'ambiguous',
    });
  });

  it('recognizes segmented ES|QL identifiers and refuses opaque QSTR text', () => {
    expect(esql(`${source} AND \`service\`.\`name\` == "cart"`)).toEqual({
      status: 'ambiguous',
    });
    expect(esql(`${source} AND QSTR("service.name:cart")`)).toEqual({ status: 'ambiguous' });
    expect(esql(`${source} | KEEP service.name`)).toEqual(resolved('gateway'));
    expect(esql(`${source} | STATS c = COUNT(*) BY service.name`)).toEqual(resolved('gateway'));
    expect(esql(`${source} | KEEP service.name | WHERE service.name LIKE "car*"`)).toEqual({
      status: 'ambiguous',
    });
    expect(
      esql(`${source} | STATS c = COUNT(*) WHERE service.name == "cart" BY log.level`)
    ).toEqual({
      status: 'ambiguous',
    });
  });

  it('refuses a wrapper whose field is hidden by encoding', () => {
    const wrapper = { wrapper: { query: 'eyJ0ZXJtIjp7InNlcnZpY2UubmFtZSI6ImNhcnQifX0=' } };
    expect(dsl({ bool: { filter: [gateway, wrapper] } })).toEqual({ status: 'ambiguous' });
  });

  it('reads legacy saved queries instead of losing them before translation', () => {
    expect(saved({ term: { 'service.name': 'cart' } }, [servicePill('gateway')])).toEqual({
      status: 'ambiguous',
    });
    expect(saved('service.name:cart', [servicePill('gateway')])).toEqual({
      status: 'ambiguous',
    });
  });

  it('does not count repeated values as separate conditions', () => {
    expect(dsl({ terms: { 'resource.service.name': ['gateway', 'gateway'] } })).toEqual(
      resolved('gateway')
    );
    expect(dsl({ bool: { filter: [gateway, gateway] } })).toEqual(resolved('gateway'));
    expect(
      dsl({
        bool: {
          filter: [
            { terms: { 'resource.service.name': ['gateway', 'gateway'] } },
            { constant_score: { filter: { wildcard: { 'service.name': 'car*' } } } },
          ],
        },
      })
    ).toEqual({ status: 'ambiguous' });
    expect(
      dsl({
        bool: {
          filter: [gateway, gateway, { wildcard: { 'service.name': 'car*' } }],
        },
      })
    ).toEqual({ status: 'ambiguous' });
    expect(esql(`${source} AND service.name IN ("cart", "cart")`)).toEqual({
      status: 'ambiguous',
    });
  });

  it('accounts for required should minima but ignores optional scoring should', () => {
    expect(
      dsl({
        bool: {
          filter: [gateway],
          should: [cart, { term: { 'log.level': 'error' } }],
          minimum_should_match: 2,
        },
      })
    ).toEqual({ status: 'ambiguous' });
    expect(dsl({ bool: { filter: [gateway], should: [cart] } })).toEqual(resolved('gateway'));
  });

  it('checks explicit, patterned and implicit DSL field targets', () => {
    const beside = (clause: unknown) => dsl({ bool: { filter: [gateway, clause] } });
    for (const clause of [
      { multi_match: { fields: ['service.name^2'], query: 'cart' } },
      { query_string: { fields: ['service.name^2'], query: 'cart' } },
      { query_string: { default_field: 'service.name', query: 'cart' } },
      { query_string: { fields: ['message'], query: 'service.name:cart' } },
      { exists: { field: 'service.name' } },
      { range: { 'service.name': { gte: 'cart' } } },
      { nested: { path: 'service', query: cart } },
      { multi_match: { fields: ['servi*.name'], query: 'cart' } },
      { multi_match: { query: 'cart' } },
      { query_string: { query: 'cart' } },
    ]) {
      expect(beside(clause)).toEqual({ status: 'ambiguous' });
    }
    expect(beside({ multi_match: { fields: ['message^2'], query: 'cart' } })).toEqual(
      resolved('gateway')
    );
    expect(beside({ query_string: { fields: ['message'], query: '*cart*' } })).toEqual(
      resolved('gateway')
    );
  });

  it('does not mistake values or peer fields for service restrictions', () => {
    expect(
      dsl({
        bool: {
          filter: [
            gateway,
            { ids: { values: ['service.name'] } },
            { term: { message: 'service.name' } },
            { term: { 'peer.service.name': 'cart' } },
          ],
        },
      })
    ).toEqual(resolved('gateway'));
  });

  it('refuses runtime fields, scripted data views and parents', () => {
    expect(dsl(gateway, { runtime_mappings: { other: { type: 'keyword' } } })).toEqual({
      status: 'no_service_stated',
    });
    for (const extra of [
      { index: { fields: { other: { scripted: true } } } },
      { parent: { index: 'logs-*' } },
    ]) {
      expect(
        read({
          searchType: 'searchSource',
          searchConfiguration: {
            query: { language: 'kuery', query: gatewayKql },
            ...extra,
          },
        })
      ).toEqual({ status: 'no_service_stated' });
    }
  });

  it('uses both pill arrays and their actual combined children, not metadata', () => {
    const query = { language: 'kuery', query: gatewayKql };
    expect(saved(query, [servicePill('cart', { disabled: true })])).toEqual(resolved('gateway'));
    expect(saved(query, [], [servicePill('cart')])).toEqual({ status: 'ambiguous' });
    const combined = (relation: 'AND' | 'OR', children: unknown[]) => ({
      meta: { type: 'combined', relation, params: children, index: 'logs-*' },
    });
    expect(saved(query, [combined('AND', [servicePill('cart')])])).toEqual({
      status: 'ambiguous',
    });
    expect(
      saved(query, [combined('OR', [servicePill('cart'), { query: { match_none: {} } }])])
    ).toEqual({ status: 'ambiguous' });
    expect(
      saved(query, [
        {
          meta: { key: 'service.name', params: { query: 'cart' } },
          query: { term: { 'log.level': 'error' } },
        },
      ])
    ).toEqual(resolved('gateway'));
    expect(saved(query, [{ meta: { key: 'service.name', params: { query: 'cart' } } }])).toEqual(
      resolved('gateway')
    );
  });

  describe('review blockers', () => {
    const extracted = 'FIELD_EXTRACT(resource.attributes, "service.name")';
    const innerZero = (minimum: 0 | '0') => ({
      bool: { should: [cart], minimum_should_match: minimum },
    });

    it('refuses unclassified ES|QL functions in predicates and later commands', () => {
      const segmented = 'FROM logs-* | WHERE `resource`.`service`.`name` == "gateway"';
      for (const query of [
        `${source} AND ${extracted} == "cart"`,
        `${segmented} AND ${extracted} == "cart"`,
        `${source} | EVAL x = ${extracted} | WHERE x == "cart"`,
        `${source} | STATS n = COUNT(*) WHERE ${extracted} == "cart" BY log.level | WHERE n > 0`,
        `${source} | INLINE STATS n = COUNT(*) WHERE ${extracted} == "cart" BY log.level | WHERE n > 0`,
        `${source} | SORT ${extracted} DESC`,
      ]) {
        expect(esql(query)).toEqual({ status: 'ambiguous' });
      }
      expect(esql(`${source} AND @timestamp >= NOW() - 5 minutes`)).toEqual(resolved('gateway'));
      expect(esql(`${source} | STATS c = COUNT(*) BY host.name | WHERE c > 5`)).toEqual(
        resolved('gateway')
      );
      expect(esql(`${source} | SORT LENGTH(message) DESC | LIMIT 5`)).toEqual(resolved('gateway'));
      expect(esql(`${source} | EVAL ts = TO_DATETIME(@timestamp) | RENAME ts AS event_ts`)).toEqual(
        resolved('gateway')
      );
    });

    it('normalizes quoted function names before classifying nested predicates', () => {
      for (const name of ['KQL', 'QSTR']) {
        expect(
          esql(`${source} AND NOT (NOT \`${name}\`("service.name: cart") OR log.level == "error")`)
        ).toEqual({ status: 'ambiguous' });
      }
      expect(esql(`${source} AND NOT (log.level == "error")`)).toEqual(resolved('gateway'));
    });

    it('requires an inner should even with explicit zero, but not an outer optional should', () => {
      for (const minimum of [0, '0'] as const) {
        const inner = innerZero(minimum);
        expect(dsl({ bool: { filter: [gateway, inner] } })).toEqual({ status: 'ambiguous' });
        expect(dsl({ bool: { filter: [gateway, { constant_score: { filter: inner } }] } })).toEqual(
          {
            status: 'ambiguous',
          }
        );
        expect(saved({ bool: { filter: [gateway, inner] } })).toEqual({ status: 'ambiguous' });
        expect(
          dsl({
            bool: {
              filter: [
                gateway,
                { bool: { must_not: [{ term: { 'log.level': 'error' } }], ...inner.bool } },
              ],
            },
          })
        ).toEqual({ status: 'ambiguous' });
      }
      const pill = { meta: { type: 'custom' }, query: innerZero(0) };
      const query = { language: 'kuery', query: gatewayKql };
      expect(saved(query, [pill])).toEqual({ status: 'ambiguous' });
      expect(saved(query, [], [pill])).toEqual({ status: 'ambiguous' });
      expect(
        saved(query, [
          { meta: { type: 'combined', relation: 'AND', index: 'logs-*', params: [pill] } },
        ])
      ).toEqual({ status: 'ambiguous' });
      expect(dsl({ bool: { filter: [gateway], should: [cart], minimum_should_match: 0 } })).toEqual(
        resolved('gateway')
      );
    });

    it('refuses unknown field-routing options on query_string and multi_match', () => {
      const routed = (fields: string[] | undefined, defaultField?: string) => ({
        query_string: {
          ...(fields === undefined ? {} : { fields }),
          ...(defaultField === undefined ? {} : { default_field: defaultField }),
          query: '"cart"',
          quote_field_suffix: 'ice.name',
        },
      });
      for (const clause of [
        routed(['serv']),
        routed(['serv^2']),
        routed(undefined, 'serv'),
        { multi_match: { fields: ['serv'], query: 'cart', quote_field_suffix: 'ice.name' } },
      ]) {
        expect(dsl({ bool: { filter: [gateway, clause] } })).toEqual({ status: 'ambiguous' });
      }
      expect(
        saved({ language: 'kuery', query: gatewayKql }, [
          { meta: { type: 'custom' }, query: routed(['serv']) },
        ])
      ).toEqual({ status: 'ambiguous' });
      expect(
        dsl({
          bool: {
            filter: [gateway, { query_string: { fields: ['message'], query: 'cart', boost: 2 } }],
          },
        })
      ).toEqual(resolved('gateway'));
    });

    it('treats a parent object and the _exists_ default as potential service fields', () => {
      expect(dsl({ bool: { filter: [gateway, { exists: { field: 'service' } }] } })).toEqual({
        status: 'ambiguous',
      });
      expect(saved({ language: 'kuery', query: `${gatewayKql} and service: *` })).toEqual({
        status: 'ambiguous',
      });
      expect(
        dsl({
          bool: {
            filter: [
              gateway,
              { query_string: { default_field: '_exists_', query: 'service.name' } },
            ],
          },
        })
      ).toEqual({ status: 'ambiguous' });
      expect(dsl({ bool: { filter: [gateway, { exists: { field: 'host' } }] } })).toEqual(
        resolved('gateway')
      );
    });

    it('matches full field patterns and treats question marks conservatively', () => {
      const beside = (field: string) =>
        dsl({ bool: { filter: [gateway, { multi_match: { fields: [field], query: 'cart' } }] } });
      for (const field of ['serv*.name', '*name', 's*', 'serv?ce.name', 'serv*.name^2']) {
        expect(beside(field)).toEqual({ status: 'ambiguous' });
      }
      expect(beside('*.status_code^2')).toEqual(resolved('gateway'));
      expect(beside('peer.*')).toEqual(resolved('gateway'));
      expect(saved({ language: 'kuery', query: `${gatewayKql} and *.status_code: 500` })).toEqual(
        resolved('gateway')
      );
    });

    it('uses the same segmented column decoder to reject redefined alert groups', () => {
      const group = { service: { name: 'gateway' } };
      const groupedQuery =
        'FROM logs-* | WHERE service.name == "cart" | STATS n=COUNT(*) BY `service`.`name` = host.name | KEEP service.name';
      expect(
        resolveEsQueryEntity({
          rule: {
            tags: [],
            params: { searchType: 'esqlQuery', esqlQuery: { esql: groupedQuery } },
          },
          knownServices: known,
          alertGrouping: group,
        })
      ).toEqual({ status: 'no_service_stated' });
      expect(
        resolveEsQueryEntity({
          rule: {
            tags: [],
            params: {
              searchType: 'esqlQuery',
              esqlQuery: {
                esql: 'FROM logs-* | WHERE service.name == "cart" | STATS n=COUNT(*) BY service.name',
              },
            },
          },
          knownServices: known,
          alertGrouping: { service: { name: 'cart' } },
        })
      ).toEqual(resolved('cart', 'alert_group'));
    });

    it('resolves a legacy saved DSL query and a segmented column on their own', () => {
      expect(saved(gateway)).toEqual(resolved('gateway'));
      expect(esql('FROM logs-* | WHERE `service`.`name` == "cart"')).toEqual(resolved('cart'));
    });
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
