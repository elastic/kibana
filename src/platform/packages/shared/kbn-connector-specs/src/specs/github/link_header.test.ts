/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { paramOfLink } from './link_header';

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
