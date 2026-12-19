/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { paramOfLink, toCursorPage } from './pagination';

describe('paramOfLink', () => {
  const link = [
    '<https://api.github.com/repositories/1/issues/10/timeline?page=2&after=QUZURVI%3D>; rel="next"',
    '<https://api.github.com/repositories/1/issues/10/timeline?page=9>; rel="last"',
  ].join(', ');

  it('reads a parameter of the requested relation', () => {
    expect(paramOfLink(link, 'next', 'page')).toBe('2');
    expect(paramOfLink(link, 'last', 'page')).toBe('9');
  });

  it('decodes the parameter', () => {
    expect(paramOfLink(link, 'next', 'after')).toBe('QUZURVI=');
  });

  it('returns undefined for a relation the header does not have', () => {
    expect(paramOfLink(link, 'prev', 'page')).toBeUndefined();
  });

  it('returns undefined for a parameter the relation does not have', () => {
    expect(paramOfLink(link, 'last', 'after')).toBeUndefined();
  });

  it('returns an empty parameter as it is', () => {
    expect(paramOfLink('<https://api.github.com/x?after=>; rel="next"', 'next', 'after')).toBe('');
  });

  it('resolves a relative URL against the GitHub API', () => {
    expect(paramOfLink('</orgs/elastic/projectsV2?after=abc>; rel="next"', 'next', 'after')).toBe(
      'abc'
    );
  });

  it.each([undefined, null, 42, ['<x?page=2>; rel="next"']])(
    'returns undefined for a header that is not a string: %p',
    (header) => {
      expect(paramOfLink(header, 'next', 'page')).toBeUndefined();
    }
  );

  it('returns undefined for a header without relations', () => {
    expect(paramOfLink('not a link header', 'next', 'page')).toBeUndefined();
  });
});

describe('toCursorPage', () => {
  const data = [{ id: 1 }];

  it('reads the after cursor of the next link', () => {
    const link = [
      '<https://api.github.com/orgs/elastic/projectsV2?per_page=1&before=QkVGT1JF>; rel="prev"',
      '<https://api.github.com/orgs/elastic/projectsV2?per_page=1&after=QUZURVI%3D>; rel="next"',
    ].join(', ');

    expect(toCursorPage({ data, headers: { link } }, 'projects')).toEqual({
      projects: data,
      nextCursor: 'QUZURVI=',
      hasMore: true,
    });
  });

  it('ends paging without a link header', () => {
    expect(toCursorPage({ data, headers: {} }, 'items')).toEqual({
      items: data,
      nextCursor: null,
      hasMore: false,
    });
  });

  it('ends paging when only a previous link is sent', () => {
    const link = '<https://api.github.com/orgs/elastic/projectsV2?before=QkVGT1JF>; rel="prev"';

    expect(toCursorPage({ data, headers: { link } }, 'fields')).toMatchObject({
      nextCursor: null,
      hasMore: false,
    });
  });

  it('ends paging when the next link has no or an empty cursor', () => {
    const noCursor = '<https://api.github.com/orgs/elastic/projectsV2?page=2>; rel="next"';
    const emptyCursor = '<https://api.github.com/orgs/elastic/projectsV2?after=>; rel="next"';

    expect(toCursorPage({ data, headers: { link: noCursor } }, 'fields').hasMore).toBe(false);
    expect(toCursorPage({ data, headers: { link: emptyCursor } }, 'fields').hasMore).toBe(false);
  });

  it('ignores a link header that is not a string', () => {
    expect(
      toCursorPage({ data, headers: { link: 42 as unknown as string } }, 'fields').nextCursor
    ).toBeNull();
  });
});
