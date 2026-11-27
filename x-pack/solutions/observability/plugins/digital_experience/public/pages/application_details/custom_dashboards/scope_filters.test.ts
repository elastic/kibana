/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENVIRONMENT_ALL_VALUE, ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import { FilterStateStore, buildQueryFromFilters, type Filter } from '@kbn/es-query';
import {
  SCOPE_FILTER_OWNER,
  buildScopeFilters,
  isScopeFilter,
  withScopeFilters,
} from './scope_filters';

const ENVIRONMENT_FIELDS = [
  'service.environment',
  'resource.attributes.deployment.environment.name',
];

describe('buildScopeFilters', () => {
  it.each([undefined, ENVIRONMENT_ALL_VALUE])(
    'scopes to the service name alone for all environments (%s)',
    (environment) => {
      const filters = buildScopeFilters({ serviceName: 'shop', environment });

      expect(filters).toHaveLength(1);
      expect(filters[0].query).toEqual({ term: { 'service.name': 'shop' } });
    }
  );

  it('scopes to an environment in either environment field', () => {
    const [, environmentFilter] = buildScopeFilters({
      serviceName: 'shop',
      environment: 'production',
    });

    expect(environmentFilter.query).toEqual({
      bool: {
        should: ENVIRONMENT_FIELDS.map((field) => ({ term: { [field]: 'production' } })),
        minimum_should_match: 1,
      },
    });
    expect(environmentFilter.meta.alias).toBe('environment: production');
  });

  it('scopes "Not defined" to the sentinel or documents without an environment field', () => {
    const [, environmentFilter] = buildScopeFilters({
      serviceName: 'shop',
      environment: ENVIRONMENT_NOT_DEFINED_VALUE,
    });

    expect(environmentFilter.query).toEqual({
      bool: {
        should: [
          { term: { 'service.environment': ENVIRONMENT_NOT_DEFINED_VALUE } },
          { bool: { must_not: ENVIRONMENT_FIELDS.map((field) => ({ exists: { field } })) } },
        ],
        minimum_should_match: 1,
      },
    });
  });

  it('builds the service name as a custom filter without a key by default', () => {
    const [filter] = buildScopeFilters({ serviceName: 'shop', environment: undefined });

    expect(filter.meta).toEqual({
      type: 'custom',
      disabled: false,
      negate: false,
      alias: 'service.name: shop',
      controlledBy: SCOPE_FILTER_OWNER,
    });
  });

  it('builds the service name as a phrase filter keyed by the field on request', () => {
    const [filter] = buildScopeFilters({
      serviceName: 'shop',
      environment: undefined,
      serviceNameVariant: 'phrase',
    });

    expect(filter.meta).toEqual(
      expect.objectContaining({ key: 'service.name', type: 'phrase', params: { query: 'shop' } })
    );
    expect(filter.query).toEqual({ match_phrase: { 'service.name': 'shop' } });
  });

  it.each(['phrase', 'custom'] as const)(
    'builds %s app-state filters that name no data view',
    (serviceNameVariant) => {
      const filters = buildScopeFilters({
        serviceName: 'shop',
        environment: 'production',
        serviceNameVariant,
      });

      for (const filter of filters) {
        expect(filter.$state).toEqual({ store: FilterStateStore.APP_STATE });
        expect(filter.meta.index).toBeUndefined();
        expect(isScopeFilter(filter)).toBe(true);
      }
    }
  );

  describe('with courier:ignoreFilterIfFieldNotInIndex on', () => {
    // A data view without `service.name`, e.g. sample web logs.
    const dataView = { id: 'logs', title: 'kibana_sample_data_logs', fields: [] };
    const query = (filters: Filter[]) =>
      buildQueryFromFilters(filters, dataView, { ignoreFilterIfFieldNotInIndex: true });

    it('drops the phrase filter for a data view without the field', () => {
      const filters = buildScopeFilters({
        serviceName: 'shop',
        environment: undefined,
        serviceNameVariant: 'phrase',
      });

      expect(query(filters).filter).toEqual([]);
    });

    it('keeps the custom filters, which have no key to match', () => {
      const filters = buildScopeFilters({ serviceName: 'shop', environment: 'production' });

      expect(query(filters).filter).toHaveLength(2);
    });
  });
});

describe('withScopeFilters', () => {
  const ownFilter: Filter = {
    meta: { key: 'url.path', type: 'phrase', params: { query: '/cart' } },
    query: { match_phrase: { 'url.path': '/cart' } },
  };

  it('keeps the dashboard’s own filters and replaces the previous scope', () => {
    const previous = buildScopeFilters({ serviceName: 'shop', environment: 'staging' });
    const next = buildScopeFilters({ serviceName: 'shop', environment: 'production' });

    expect(withScopeFilters([ownFilter, ...previous], next)).toEqual([ownFilter, ...next]);
  });

  it('adds the scope to a dashboard without filters', () => {
    const scope = buildScopeFilters({ serviceName: 'shop', environment: undefined });

    expect(withScopeFilters(undefined, scope)).toEqual(scope);
  });
});
