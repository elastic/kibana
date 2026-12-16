/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Feature } from '@kbn/significant-events-schema';
import {
  nameFromIndexPattern,
  normalizeName,
  resolveEsQueryEntity,
  toKnownServices,
  type EsQueryRule,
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

const toKnown = (names: string[]) => toKnownServices(names.map((name) => createService(name)));

const known = toKnown(['checkout', 'payment-api', 'Cart_Service', 'inventory']);

const esql = (query: string, extra: Partial<EsQueryRule> = {}): EsQueryRule => ({
  name: 'rule',
  tags: [],
  params: { searchType: 'esqlQuery', esqlQuery: { esql: query } },
  ...extra,
});

const kql = (query: string, index = 'logs-*', filter: unknown[] = []): EsQueryRule => ({
  name: 'rule',
  tags: [],
  params: {
    searchType: 'searchSource',
    searchConfiguration: { query: { query, language: 'kuery' }, index, filter },
  },
});

const dsl = (query: unknown, index = ['logs-*']): EsQueryRule => ({
  name: 'rule',
  tags: [],
  params: { searchType: 'esQuery', esQuery: JSON.stringify({ query }), index },
});

describe('resolveEsQueryEntity', () => {
  describe('ES|QL rules', () => {
    it('reads a service name filter', () => {
      const result = resolveEsQueryEntity(
        esql('FROM logs-* | WHERE service.name == "checkout" AND log.level == "error"'),
        known
      );
      expect(result.status).toBe('resolved');
      expect(result.entity).toEqual({ type: 'service', name: 'checkout' });
      expect(result.matchedBy).toMatchObject({ origin: 'service_field', field: 'service.name' });
    });

    it('reads a nested service name field and the IN operator', () => {
      const result = resolveEsQueryEntity(
        esql('FROM logs-* | WHERE resource.attributes.service.name IN ("payment-api")'),
        known
      );
      expect(result.entity?.name).toBe('payment-api');
    });

    it('is ambiguous when the filter names two known services', () => {
      const result = resolveEsQueryEntity(
        esql('FROM logs-* | WHERE service.name IN ("checkout", "inventory")'),
        known
      );
      expect(result.status).toBe('ambiguous');
      expect(result.entity).toBeUndefined();
    });

    it.each([
      'FROM logs-* | WHERE service.name != "checkout"',
      'FROM logs-* | WHERE NOT (service.name == "checkout")',
      'FROM logs-* | WHERE service.name NOT IN ("checkout")',
      'FROM logs-* | WHERE service.name LIKE "check*"',
    ])('does not read a negated or wildcard filter: %s', (query) => {
      expect(resolveEsQueryEntity(esql(query), known).status).not.toBe('resolved');
    });

    it('reads the match operator', () => {
      const result = resolveEsQueryEntity(
        esql('FROM logs-* | WHERE service.name : "checkout"'),
        known
      );
      expect(result.entity?.name).toBe('checkout');
    });

    it('is ambiguous when two filters joined by OR name two known services', () => {
      const result = resolveEsQueryEntity(
        esql('FROM logs-* | WHERE service.name == "checkout" OR service.name == "inventory"'),
        known
      );
      expect(result.status).toBe('ambiguous');
    });

    it('reads every source of a FROM with several patterns', () => {
      const result = resolveEsQueryEntity(
        esql('FROM logs-checkout-*, remote:logs-inventory-* | WHERE log.level == "error"'),
        known
      );
      expect(result.indexPatterns).toHaveLength(2);
      expect(result.status).toBe('ambiguous');
    });

    it('reads a query with a METADATA clause and a comment', () => {
      const result = resolveEsQueryEntity(
        esql('FROM logs-* METADATA _id // errors only\n| WHERE service.name == "checkout"'),
        known
      );
      expect(result.entity?.name).toBe('checkout');
    });

    it('ignores a filter after STATS', () => {
      const result = resolveEsQueryEntity(
        esql('FROM logs-* | STATS c = COUNT(*) BY service.name | WHERE service.name == "checkout"'),
        known
      );
      expect(result.status).not.toBe('resolved');
    });

    it('reads a workload field', () => {
      const result = resolveEsQueryEntity(
        esql('FROM metrics-* | WHERE kubernetes.deployment.name == "inventory"'),
        known
      );
      expect(result.matchedBy?.origin).toBe('workload_field');
      expect(result.entity?.name).toBe('inventory');
    });

    it('falls back to the index pattern when the query has no explicit filter', () => {
      const result = resolveEsQueryEntity(
        esql('FROM remote-*:logs-checkout-* | WHERE log.level == "error"'),
        known
      );
      expect(result.matchedBy?.origin).toBe('index_pattern');
      expect(result.entity?.name).toBe('checkout');
    });

    it('does not fall back when the rule names something the engine does not know', () => {
      const result = resolveEsQueryEntity(
        esql('FROM logs-checkout-* | WHERE service.name == "something-else"'),
        known
      );
      expect(result.status).toBe('unknown_entity');
    });

    it('does not treat a data type as a service', () => {
      const withApm = toKnown(['apm', 'checkout']);
      const result = resolveEsQueryEntity(
        esql('FROM traces-apm* | WHERE http.status >= 500'),
        withApm
      );
      expect(result.status).toBe('no_candidate');
      expect(result.entity).toBeUndefined();
    });

    it('reports a query it cannot parse', () => {
      const result = resolveEsQueryEntity(esql('THIS IS NOT ESQL ((('), known);
      expect(['unparsable', 'no_candidate']).toContain(result.status);
      expect(result.entity).toBeUndefined();
    });
  });

  describe('saved search rules', () => {
    it('reads a KQL filter', () => {
      const result = resolveEsQueryEntity(
        kql('service.name: "checkout" and log.level: "ERROR"'),
        known
      );
      expect(result.entity?.name).toBe('checkout');
    });

    it('does not read a negated KQL filter', () => {
      expect(resolveEsQueryEntity(kql('not service.name: "checkout"'), known).status).not.toBe(
        'resolved'
      );
    });

    it('reads a filter pill and skips a negated one', () => {
      const pill = (negate: boolean) => [
        { meta: { key: 'service.name', negate, params: { query: 'checkout' } } },
      ];
      expect(resolveEsQueryEntity(kql('', 'logs-*', pill(false)), known).entity?.name).toBe(
        'checkout'
      );
      expect(resolveEsQueryEntity(kql('', 'logs-*', pill(true)), known).status).not.toBe(
        'resolved'
      );
    });

    it('falls back to the index pattern of the data view', () => {
      const result = resolveEsQueryEntity(
        kql('message: "timeout"', 'remote-*:service-inventory-*'),
        known
      );
      expect(result.entity?.name).toBe('inventory');
    });
  });

  describe('query DSL rules', () => {
    it('reads a term filter on a dataset', () => {
      const result = resolveEsQueryEntity(
        dsl({ bool: { filter: [{ term: { 'data_stream.dataset': 'checkout.log' } }] } }),
        known
      );
      expect(result.matchedBy?.origin).toBe('dataset');
      expect(result.entity?.name).toBe('checkout');
    });

    it('skips must_not', () => {
      const result = resolveEsQueryEntity(
        dsl({ bool: { must_not: [{ term: { 'service.name': 'checkout' } }] } }),
        known
      );
      expect(result.status).not.toBe('resolved');
    });

    it('reads the index list', () => {
      const result = resolveEsQueryEntity(
        dsl({ match_all: {} }, ['logs-payment-api-default']),
        known
      );
      expect(result.entity?.name).toBe('payment-api');
    });
  });

  describe('tags and rule name', () => {
    it('reads a service tag as an explicit name', () => {
      const result = resolveEsQueryEntity(
        esql('FROM logs-* | WHERE log.level == "error"', { tags: ['service:checkout'] }),
        known
      );
      expect(result.matchedBy?.origin).toBe('service_field');
      expect(result.entity?.name).toBe('checkout');
    });

    it('uses a plain tag and a bracket in the rule name as the last resort', () => {
      const byTag = resolveEsQueryEntity(
        esql('FROM logs-* | WHERE log.level == "error"', { tags: ['inventory'] }),
        known
      );
      expect(byTag.matchedBy?.origin).toBe('rule_tag');
      const byName = resolveEsQueryEntity(
        esql('FROM logs-* | WHERE log.level == "error"', { name: '[Checkout] too many errors' }),
        known
      );
      expect(byName.matchedBy?.origin).toBe('rule_name');
      expect(byName.entity?.name).toBe('checkout');
    });

    it('ignores very short names', () => {
      const withShort = toKnown(['ml', 'kb']);
      const result = resolveEsQueryEntity(
        esql('FROM logs-* | WHERE container.name == "kb"', { tags: ['ml'] }),
        withShort
      );
      expect(result.status).toBe('no_candidate');
      expect(result.entity).toBeUndefined();
    });
  });

  describe('rules grouped by service', () => {
    const grouped = esql('FROM logs-checkout-* | STATS errors = COUNT(*) BY service.name');

    it('takes the service of this alert from its group', () => {
      const result = resolveEsQueryEntity(grouped, known, { service: { name: 'inventory' } });
      expect(result.matchedBy).toMatchObject({ origin: 'alert_group', field: 'service.name' });
      expect(result.entity?.name).toBe('inventory');
    });

    it('reads a flat group key too', () => {
      const result = resolveEsQueryEntity(grouped, known, { 'service.name': 'payment-api' });
      expect(result.entity?.name).toBe('payment-api');
    });

    it('does not fall back to the rule when the group names an unknown service', () => {
      const result = resolveEsQueryEntity(grouped, known, { 'service.name': 'something-else' });
      expect(result.status).toBe('unknown_entity');
    });

    it('ignores a group that is not a service', () => {
      const result = resolveEsQueryEntity(grouped, known, { 'cloud.region': 'us-east-1' });
      expect(result.matchedBy?.origin).toBe('index_pattern');
      expect(result.entity?.name).toBe('checkout');
    });
  });

  it('matches names without regard to case, underscores or spaces', () => {
    expect(normalizeName('Cart_Service')).toBe('cart-service');
    const result = resolveEsQueryEntity(
      esql('FROM logs-* | WHERE service.name == "cart-service"'),
      known
    );
    expect(result.entity?.name).toBe('Cart_Service');
  });

  describe('toKnownServices', () => {
    it('keeps the first of two features that share a normalized name', () => {
      const result = toKnownServices([
        createService('Cart_Service'),
        createService('cart-service'),
      ]);
      expect([...result.entries()]).toEqual([['cart-service', 'Cart_Service']]);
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

  it.each([
    ['logs-checkout-*', 'checkout'],
    ['remote-*:service-inventory-*', 'inventory'],
    ['logs-payment-api.log-default', 'payment-api'],
    ['metrics-*:metrics-*', undefined],
    ['logs-*', undefined],
    ['traces-apm*', 'apm'],
  ])('nameFromIndexPattern(%s) is %s', (pattern, expected) => {
    expect(nameFromIndexPattern(pattern)).toBe(expected);
  });
});
