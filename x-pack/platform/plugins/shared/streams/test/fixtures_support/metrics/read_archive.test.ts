/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { gzipSync } from 'zlib';
import { parseArchiveDocuments } from './read_archive';

const archive = (...records: object[]): Buffer =>
  gzipSync(records.map((record) => JSON.stringify(record, null, 2)).join('\n\n') + '\n\n');

describe('parseArchiveDocuments', () => {
  it('returns the source of every doc record in order', () => {
    expect(
      parseArchiveDocuments(
        archive(
          { type: 'doc', value: { index: '.ds-a', id: '1', source: { name: 'first' } } },
          { type: 'doc', value: { index: '.ds-a', id: '2', source: { name: 'second' } } }
        )
      )
    ).toEqual([{ name: 'first' }, { name: 'second' }]);
  });

  it('skips records that are not documents', () => {
    expect(
      parseArchiveDocuments(
        archive(
          { type: 'data_stream', value: { data_stream: 'metrics-x' } },
          { type: 'doc', value: { index: '.ds-a', id: '1', source: { name: 'only' } } }
        )
      )
    ).toEqual([{ name: 'only' }]);
  });

  it('returns nothing for an empty archive', () => {
    expect(parseArchiveDocuments(gzipSync(''))).toEqual([]);
  });
});
