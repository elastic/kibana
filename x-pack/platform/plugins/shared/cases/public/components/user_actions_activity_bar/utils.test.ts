/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  hasActiveUserActivityFilter,
  hasNonTypeActivityFilter,
  isShowAllSwitch,
  isSingleActivityList,
} from './utils';
import type { UserActivityParams } from './types';

describe('hasActiveUserActivityFilter', () => {
  const baseParams: UserActivityParams = {
    type: 'all',
    sortOrder: 'asc',
    page: 1,
    perPage: 10,
  };

  it('returns false when no filter is applied', () => {
    expect(hasActiveUserActivityFilter(baseParams)).toBe(false);
  });

  it('returns true when the type filter is not "all"', () => {
    expect(hasActiveUserActivityFilter({ ...baseParams, type: 'user' })).toBe(true);
    expect(hasActiveUserActivityFilter({ ...baseParams, type: 'action' })).toBe(true);
  });

  it('returns true when an author filter is applied', () => {
    expect(hasActiveUserActivityFilter({ ...baseParams, authors: ['elastic'] })).toBe(true);
  });

  it('returns true when multiple authors are applied', () => {
    expect(hasActiveUserActivityFilter({ ...baseParams, authors: ['elastic', 'other'] })).toBe(
      true
    );
  });

  it('returns true when a search term is applied', () => {
    expect(hasActiveUserActivityFilter({ ...baseParams, search: 'hello' })).toBe(true);
  });

  it('returns false when search is an empty string', () => {
    expect(hasActiveUserActivityFilter({ ...baseParams, search: '' })).toBe(false);
  });

  it('returns false when authors is an empty array', () => {
    expect(hasActiveUserActivityFilter({ ...baseParams, authors: [] })).toBe(false);
  });

  it('returns true when a source filter is applied', () => {
    expect(hasActiveUserActivityFilter({ ...baseParams, sources: ['agent'] })).toBe(true);
  });

  it('returns false when sources is an empty array', () => {
    expect(hasActiveUserActivityFilter({ ...baseParams, sources: [] })).toBe(false);
  });
});

describe('hasNonTypeActivityFilter', () => {
  it('returns false when search, authors, and sources are unset', () => {
    expect(hasNonTypeActivityFilter({})).toBe(false);
  });

  it('returns true when search is set', () => {
    expect(hasNonTypeActivityFilter({ search: 'hello' })).toBe(true);
  });

  it('returns false when search is an empty string', () => {
    expect(hasNonTypeActivityFilter({ search: '' })).toBe(false);
  });

  it('returns true when authors has at least one entry', () => {
    expect(hasNonTypeActivityFilter({ authors: ['elastic'] })).toBe(true);
  });

  it('returns false when authors is an empty array', () => {
    expect(hasNonTypeActivityFilter({ authors: [] })).toBe(false);
  });

  it('returns true when both search and authors are set', () => {
    expect(hasNonTypeActivityFilter({ search: 'hello', authors: ['elastic'] })).toBe(true);
  });

  it('returns true when sources has at least one entry', () => {
    expect(hasNonTypeActivityFilter({ sources: ['agent'] })).toBe(true);
  });

  it('returns false when sources is an empty array', () => {
    expect(hasNonTypeActivityFilter({ sources: [] })).toBe(false);
  });
});

describe('isSingleActivityList', () => {
  it('returns false when showAll and the non-type filters are unset', () => {
    expect(isSingleActivityList({})).toBe(false);
  });

  it('returns false when showAll is false', () => {
    expect(isSingleActivityList({ showAll: false })).toBe(false);
  });

  it('returns true when showAll is set', () => {
    expect(isSingleActivityList({ showAll: true })).toBe(true);
  });

  it('returns true when a non-type filter is set', () => {
    expect(isSingleActivityList({ search: 'hello' })).toBe(true);
    expect(isSingleActivityList({ authors: ['elastic'] })).toBe(true);
    expect(isSingleActivityList({ sources: ['agent'] })).toBe(true);
  });
});

describe('isShowAllSwitch', () => {
  const paged: UserActivityParams = {
    type: 'all',
    sortOrder: 'asc',
    page: 1,
    perPage: 10,
    authors: ['elastic'],
  };
  const showAll: UserActivityParams = { ...paged, perPage: 100, showAll: true };

  it('returns true when only show all and the page size change', () => {
    expect(isShowAllSwitch(paged, showAll)).toBe(true);
  });

  it('returns false when show all was already on', () => {
    expect(isShowAllSwitch(showAll, showAll)).toBe(false);
  });

  it('returns false when show all is turned off', () => {
    expect(isShowAllSwitch(showAll, paged)).toBe(false);
  });

  it.each<[string, Partial<UserActivityParams>]>([
    ['the type', { type: 'user' }],
    ['the sort order', { sortOrder: 'desc' }],
    ['the search', { search: 'hello' }],
    ['the authors', { authors: ['other'] }],
    ['the sources', { sources: ['agent'] }],
  ])('returns false when %s changes too', (_, change) => {
    expect(isShowAllSwitch(paged, { ...showAll, ...change })).toBe(false);
  });
});
