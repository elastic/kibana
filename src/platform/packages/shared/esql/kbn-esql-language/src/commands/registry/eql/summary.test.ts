/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { Parser } from '@elastic/esql';
import { summary } from './summary';

const getSummary = (query: string) => {
  const {
    root: {
      commands: [command],
    },
  } = Parser.parse(query);
  return summary(command);
};

describe('EQL > summary', () => {
  it('reports the metadata columns', () => {
    expect(getSummary('EQL logs "any where true" METADATA _index, _id')).toEqual({
      newColumns: new Set(),
      metadataColumns: new Set(['_index', '_id']),
    });
  });

  it('reports the match columns of a query parameter as new', () => {
    expect(getSummary('EQL logs ?eql_query').newColumns).toEqual(
      new Set(['_sequence', '_sequence_stage', '_join_keys'])
    );
  });

  it('reports the match columns of a sequence query as new', () => {
    expect(getSummary('EQL logs "sequence [any where true] [any where true]"').newColumns).toEqual(
      new Set(['_sequence', '_sequence_stage', '_join_keys'])
    );
  });
});
