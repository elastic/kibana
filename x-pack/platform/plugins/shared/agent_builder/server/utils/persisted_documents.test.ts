/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { persistedDocumentId } from './persisted_documents';

describe('persistedDocumentId', () => {
  it('uses a stable digest above the 512-byte Elasticsearch limit', () => {
    const keyAtLimit = '€'.repeat(168);
    const idAtLimit = `default_${keyAtLimit}`;
    const keyOverLimit = `${keyAtLimit}a`;

    expect(Buffer.byteLength(idAtLimit)).toBe(512);
    expect(persistedDocumentId('default', keyAtLimit)).toBe(idAtLimit);

    const idOverLimit = persistedDocumentId('default', keyOverLimit);
    expect(idOverLimit).toMatch(/^::[0-9a-f]{64}$/);
    expect(persistedDocumentId('default', keyOverLimit)).toBe(idOverLimit);
    expect(persistedDocumentId('another', keyOverLimit)).not.toBe(idOverLimit);
    expect(persistedDocumentId('default', `${keyAtLimit}b`)).not.toBe(idOverLimit);
  });
});
