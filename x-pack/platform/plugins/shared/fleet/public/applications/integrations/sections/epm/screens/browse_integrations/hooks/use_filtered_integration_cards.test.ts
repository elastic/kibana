/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';

import type { IntegrationCardItem } from '../../home';
import type { CategoryFacet } from '../../home/category_facets';

import { applyCardFilter, useFilteredIntegrationCards } from './use_filtered_integration_cards';
import type { FilteredIntegrationCardsParams } from './use_filtered_integration_cards';

const card = (overrides: Partial<IntegrationCardItem>): IntegrationCardItem => ({
  id: 'epr:nginx',
  name: 'nginx',
  title: 'Nginx',
  description: 'Collect logs and metrics from Nginx',
  version: '1.0.0',
  integration: '',
  categories: ['web'],
  icons: [],
  url: '/app/integrations/detail/nginx-1.0.0',
  ...overrides,
});

const nginx = card({});
const nginxOtel = card({
  id: 'epr:nginx_otel',
  name: 'nginx_otel',
  title: 'Nginx OpenTelemetry',
  categories: ['web', 'observability'],
});
const nginxCollection = card({
  id: 'collection:nginx',
  name: 'nginx',
  title: 'Nginx',
  categories: ['web', 'observability'],
  isCollectionCard: true,
  groupMembers: [nginx, nginxOtel],
  searchableContent: 'nginx Nginx nginx_otel Nginx OpenTelemetry',
});
const mysql = card({
  id: 'epr:mysql',
  name: 'mysql',
  title: 'MySQL',
  description: 'Collect MySQL metrics',
  categories: ['datastore'],
});
const deprecated = card({ id: 'epr:old', name: 'old', title: 'Old', isDeprecated: true });
const content = card({
  id: 'epr:dashboards',
  name: 'dashboards',
  title: 'Dashboards',
  type: 'content',
});

const allCategories: CategoryFacet[] = [
  { id: '', title: 'All categories', count: 0 },
  { id: 'web', title: 'Web', count: 0 },
  { id: 'observability', title: 'Observability', count: 0 },
  { id: 'datastore', title: 'Datastore', count: 0 },
  { id: 'nginx_sub', title: 'Nginx sub', count: 0, parent_id: 'web' },
];

const renderFilteredCards = (params: Partial<FilteredIntegrationCardsParams> = {}) =>
  renderHook(() =>
    useFilteredIntegrationCards({
      allCards: [nginxCollection, mysql, deprecated, content],
      allCategories,
      isLoading: false,
      filters: {},
      categories: [],
      ...params,
    })
  ).result.current;

const ids = (items: ReadonlyArray<{ id: string }>) => items.map(({ id }) => id);
const counts = (categories: CategoryFacet[]) =>
  Object.fromEntries(categories.map(({ id, count }) => [id, count]));

describe('useFilteredIntegrationCards', () => {
  it('hides deprecated integrations and content packs by default', () => {
    expect(ids(renderFilteredCards().filteredCards)).toEqual(['collection:nginx', 'epr:mysql']);
  });

  it('shows deprecated integrations and content packs when asked', () => {
    const { filteredCards } = renderFilteredCards({
      filters: { status: ['deprecated'], showContent: true },
    });

    expect(ids(filteredCards)).toEqual([
      'collection:nginx',
      'epr:mysql',
      'epr:old',
      'epr:dashboards',
    ]);
  });

  it('filters by search and counts categories from the search results', () => {
    const { filteredCards, mainCategories } = renderFilteredCards({ filters: { q: 'mysql' } });

    expect(ids(filteredCards)).toEqual(['epr:mysql']);
    expect(counts(mainCategories)).toEqual({ '': 1, web: 0, observability: 0, datastore: 1 });
  });

  it('degrades a collection to the one member in the selected category', () => {
    const { filteredCards, mainCategories } = renderFilteredCards({
      categories: ['observability'],
    });

    expect(ids(filteredCards)).toEqual(['epr:nginx_otel']);
    // Counts ignore the selected category, so the other categories stay reachable.
    expect(counts(mainCategories)).toEqual({ '': 2, web: 1, observability: 1, datastore: 1 });
  });

  it('lists the subcategories of the selected categories', () => {
    expect(ids(renderFilteredCards().availableSubCategories)).toEqual([]);
    expect(ids(renderFilteredCards({ categories: ['web'] }).availableSubCategories)).toEqual([
      'nginx_sub',
    ]);
  });

  it('sorts by title when asked', () => {
    const { filteredCards } = renderFilteredCards({ filters: { sort: 'z-a' } });

    expect(ids(filteredCards)).toEqual(['collection:nginx', 'epr:mysql']);
    expect(ids(renderFilteredCards({ filters: { sort: 'a-z' } }).filteredCards)).toEqual([
      'epr:mysql',
      'collection:nginx',
    ]);
  });
});

describe('applyCardFilter', () => {
  it('keeps a collection with the members that match', () => {
    const otherMember = card({ id: 'epr:nginx_x', name: 'nginx_x', categories: ['observability'] });
    const [collection] = applyCardFilter(
      [{ ...nginxCollection, groupMembers: [nginx, nginxOtel, otherMember] }],
      ({ categories }) => categories.includes('observability')
    );

    expect(ids(collection.groupMembers ?? [])).toEqual(['epr:nginx_otel', 'epr:nginx_x']);
    expect(collection.categories).toEqual(['web', 'observability']);
  });

  it('drops a promoted member the singleton filter rejects', () => {
    expect(
      applyCardFilter(
        [nginxCollection],
        ({ name }) => name === 'nginx_otel',
        () => false
      )
    ).toEqual([]);
  });
});
