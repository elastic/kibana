/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { projectsPath, toCursorPage } from './projects';

describe('projectsPath', () => {
  it('builds the path of an organization', () => {
    expect(projectsPath('org', 'elastic')).toBe('/orgs/elastic/projectsV2');
  });

  it('builds the path of a user', () => {
    expect(projectsPath('user', 'octocat')).toBe('/users/octocat/projectsV2');
  });

  it('URL-encodes the owner', () => {
    expect(projectsPath('org', '../admin')).toBe('/orgs/..%2Fadmin/projectsV2');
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
