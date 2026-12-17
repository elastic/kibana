/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PackageInvalidArchiveError } from '../../../../errors';

import { parseEsqlViewAsset } from './parse';

describe('parseEsqlViewAsset', () => {
  it('reads the name and query of a yml view', () => {
    expect(
      parseEsqlViewAsset(
        'pkg-1.0.0/elasticsearch/esql_view/a.yml',
        'name: my_view\nquery: FROM x\n'
      )
    ).toEqual({ name: 'my_view', query: 'FROM x' });
  });

  it('reads the name and query of a json view', () => {
    expect(
      parseEsqlViewAsset(
        'pkg-1.0.0/elasticsearch/esql_view/a.json',
        JSON.stringify({ name: 'my_view', query: 'FROM x' })
      )
    ).toEqual({ name: 'my_view', query: 'FROM x' });
  });

  it.each([
    ['no name', JSON.stringify({ query: 'FROM x' })],
    ['an empty name', JSON.stringify({ name: '', query: 'FROM x' })],
    ['a name that is not a string', JSON.stringify({ name: 42, query: 'FROM x' })],
    ['an empty document', 'null'],
  ])('rejects a view with %s', (_description, content) => {
    expect(() => parseEsqlViewAsset('pkg-1.0.0/elasticsearch/esql_view/a.json', content)).toThrow(
      PackageInvalidArchiveError
    );
  });

  it('still throws on content that is not valid json', () => {
    expect(() =>
      parseEsqlViewAsset('pkg-1.0.0/elasticsearch/esql_view/a.json', '{ nope')
    ).toThrow();
  });
});
