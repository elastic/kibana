/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isDocumentQuery } from './document_query';

describe('isDocumentQuery', () => {
  it('returns true for a query of only FROM, WHERE, SORT, LIMIT, KEEP and DROP with a SET header', () => {
    const query = [
      'SET project_routing="_alias:*";',
      'FROM logs-*',
      '| WHERE message : "timeout"',
      '| SORT @timestamp DESC',
      '| LIMIT 100',
      '| KEEP @timestamp, message',
      '| DROP message',
    ].join('\n');

    expect(isDocumentQuery(query)).toBe(true);
  });

  it.each([
    ['a STATS query', 'FROM logs-* | STATS matches = COUNT(*) BY service.name'],
    ['an MV_EXPAND query', 'FROM logs-* | MV_EXPAND tags | LIMIT 10'],
    ['a FROM subquery', 'FROM logs-*, (FROM traces-* | WHERE x > 1) | LIMIT 10'],
    ['a query without FROM', 'ROW message = "timeout"'],
    ['an unparsable query', 'FROM logs-* |'],
  ])('returns false for %s', (_name, query) => {
    expect(isDocumentQuery(query)).toBe(false);
  });
});
