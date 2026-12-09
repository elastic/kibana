/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { httpServiceMock } from '@kbn/core/public/mocks';
import { REGISTRY_EXTENSIONS_ROUTE } from '@kbn/esql-types';
import { analyzeSourceQuery, getEditorExtensions } from './extensions';

describe('getEditorExtensions', () => {
  it('encodes the normalized query once and forwards the abort signal', async () => {
    const http = httpServiceMock.createStartContract();
    const result = { recommendedFields: [], recommendedQueries: [] };
    http.get.mockResolvedValue(result);
    const { signal } = new AbortController();

    await expect(
      getEditorExtensions(http, 'FROM logs-*,metrics-* | LIMIT 5', 'classic', signal)
    ).resolves.toEqual(result);

    expect(http.get).toHaveBeenCalledWith(
      `${REGISTRY_EXTENSIONS_ROUTE}classic/FROM%20logs-*%2Cmetrics-*`,
      { signal }
    );
  });
});

describe('analyzeSourceQuery', () => {
  it('returns undefined for an empty query', () => {
    expect(analyzeSourceQuery('')).toBeUndefined();
  });

  it('returns undefined while the source is still being typed', () => {
    expect(analyzeSourceQuery('FROM k')).toBeUndefined();
    expect(analyzeSourceQuery('FROM logs-*')).toBeUndefined();
  });

  it('returns the index pattern and command once the source is complete', () => {
    expect(analyzeSourceQuery('FROM logs-* ')).toEqual({
      indexPattern: 'logs-*',
      commandName: 'FROM',
    });
  });

  it('handles TS queries', () => {
    expect(analyzeSourceQuery('TS metrics-* ')).toEqual({
      indexPattern: 'metrics-*',
      commandName: 'TS',
    });
  });

  it('handles multiple sources', () => {
    expect(analyzeSourceQuery('FROM logs-*, metrics-* ')).toEqual({
      indexPattern: 'logs-*,metrics-*',
      commandName: 'FROM',
    });
  });

  it('returns the pattern when query has a pipe after the source', () => {
    expect(analyzeSourceQuery('FROM logs-* | WHERE x > 5')).toEqual({
      indexPattern: 'logs-*',
      commandName: 'FROM',
    });
  });
});
