/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KiDocumentReference } from '../../../../../../../common/http_api/knowledge_indicators';
import { countKiConnections } from './count_ki_connections';

describe('countKiConnections', () => {
  it('returns 0 for missing or empty references', () => {
    expect(countKiConnections(undefined)).toBe(0);
    expect(countKiConnections([])).toBe(0);
  });

  it('counts references with a non-empty uri and ignores null entries', () => {
    const references: Array<KiDocumentReference | null> = [
      null,
      { uri: '' },
      { uri: 'ki://a' },
      { relation: 'relates_to' },
      { uri: 'ki://b', relation: 'derived_from' },
    ];
    expect(countKiConnections(references)).toBe(2);
  });
});
