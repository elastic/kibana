/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildGetFileResultFields } from './get_file_result_fields';
describe('buildGetFileResultFields', () => {
  const map = buildGetFileResultFields();
  const file = { path: '/etc/hosts', file_name: 'hosts', type: 'file', sha256: 'abc', size: 10 };
  const content = { contents: [file], zip_size: 20 };
  const context = () => ({
    status: 'success' as const,
    actionId: 'A',
    endpointId: 'h',
    budget: { remainingBytes: 100000 },
  });
  it('maps metadata and builds a host download path', () => {
    expect(map(content, context())).toEqual({
      files: [file],
      zip_size: 20,
      download_uri: '/api/endpoint/action/A/file/A.h/download',
    });
  });
  it('omits fields for failures and absent content', () => {
    expect(map(content, { ...context(), status: 'failed' })).toEqual({});
    expect(map(null, context())).toEqual({});
  });
  it('omits download for exports', () => {
    expect(map({ ...content, exported: true }, context())).toEqual({ files: [file], zip_size: 20 });
  });
  it('filters malformed entries and bounds optional fields', () => {
    expect(
      map(
        {
          contents: [
            null,
            {},
            { path: '' },
            { path: 'x'.repeat(4097) },
            { path: 'ok', size: -1, sha256: '', file_name: 'a'.repeat(1025), type: 'b'.repeat(65) },
          ],
        },
        context()
      ).files
    ).toEqual([{ path: 'ok', file_name: 'a'.repeat(1024), type: 'b'.repeat(64) }]);
  });
  it('charges UTF-8 bytes and exhausts the shared budget', () => {
    const ctx = context();
    const entry = { path: 'é' };
    ctx.budget.remainingBytes = Buffer.byteLength(JSON.stringify(entry)) + 2;
    expect(map({ contents: [entry, file] }, ctx)).toMatchObject({
      files: [entry],
      files_truncated: true,
    });
    expect(ctx.budget.remainingBytes).toBe(0);
  });
  it('caps the list at 100', () => {
    const result = map({ contents: Array(150).fill(file) }, context());
    expect(result.files).toHaveLength(100);
    expect(result.files_truncated).toBe(true);
  });
});
