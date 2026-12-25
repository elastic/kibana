/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RESPONSE_ACTION_ID_MAX_LENGTH } from '../../../../../../common/endpoint/service/response_actions/constants';
import { getEndpointFileOutputSchema } from '../../../../../../common/workflows/step_types/endpoint/response_actions/get_file/get_file_step_common';
import { buildGetFileResultFields } from './get_file_result_fields';

describe('buildGetFileResultFields', () => {
  const map = buildGetFileResultFields();
  const file = {
    path: '/etc/hosts',
    file_name: 'hosts',
    type: 'file',
    sha256: '8d61673c9d782297b3c774ded4e3d88f31a8869a8f25cf5cdd402ba6822d1d28',
    size: 10,
  };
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
            { path: 'short-hash', sha256: 'abc' },
            { path: 'non-hex-hash', sha256: 'g'.repeat(64) },
          ],
        },
        context()
      ).files
    ).toEqual([
      { path: 'ok', file_name: 'a'.repeat(1024), type: 'b'.repeat(64) },
      { path: 'short-hash' },
      { path: 'non-hex-hash' },
    ]);
  });
  it('keeps the truncation reported by the host', () => {
    expect(map({ ...content, contents_truncated: true }, context())).toMatchObject({
      files: [file],
      files_truncated: true,
    });
    expect(map({ contents: [], contents_truncated: true }, context())).toMatchObject({
      files: [],
      files_truncated: true,
    });
    expect(map({ ...content, contents_truncated: false }, context())).not.toHaveProperty(
      'files_truncated'
    );
  });
  it('does not flag truncation when only malformed entries follow the 100th file', () => {
    const result = map({ contents: [...Array(100).fill(file), null, {}, { path: '' }] }, context());
    expect(result.files).toHaveLength(100);
    expect(result).not.toHaveProperty('files_truncated');
  });
  it('shares one budget across hosts and gives each host its own download path', () => {
    const shared = context().budget;
    shared.remainingBytes = Buffer.byteLength(JSON.stringify(file)) + 1;
    const first = map(content, {
      status: 'success',
      actionId: 'A',
      endpointId: 'h1',
      budget: shared,
    });
    const second = map(content, {
      status: 'success',
      actionId: 'A',
      endpointId: 'h2',
      budget: shared,
    });
    expect(first).toEqual({
      files: [file],
      zip_size: 20,
      download_uri: '/api/endpoint/action/A/file/A.h1/download',
    });
    expect(second).toEqual({
      files: [],
      files_truncated: true,
      zip_size: 20,
      download_uri: '/api/endpoint/action/A/file/A.h2/download',
    });
  });
  it('encodes ids into the download path', () => {
    expect(map(content, { ...context(), actionId: 'a/b', endpointId: 'h 1' }).download_uri).toBe(
      '/api/endpoint/action/a%2Fb/file/a%2Fb.h%201/download'
    );
  });
  it('keeps the download path for the longest ids the schemas accept', () => {
    const id = '漢'.repeat(RESPONSE_ACTION_ID_MAX_LENGTH);
    const uri = map(content, { ...context(), actionId: id, endpointId: id }).download_uri;
    expect(uri).toBeDefined();
    const output = {
      status: 'success',
      action_ids: ['action'],
      started_at: '2026-12-17T10:00:00.000Z',
      dropped_endpoint_ids: [],
      results: [
        { endpoint_id: 'host', agent_type: 'endpoint', status: 'success', download_uri: uri },
      ],
    };
    expect(getEndpointFileOutputSchema.safeParse(output).success).toBe(true);
  });
  it('omits a download path only for ids beyond the schema bound', () => {
    const result = map(content, {
      ...context(),
      endpointId: '漢'.repeat(RESPONSE_ACTION_ID_MAX_LENGTH * 4),
    });
    expect(result).not.toHaveProperty('download_uri');
    expect(result).toMatchObject({ files: [file], zip_size: 20 });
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
  it('caps the list at 100 and charges only the kept files to the shared budget', () => {
    const ctx = context();
    const result = map({ contents: Array(150).fill(file) }, ctx);
    expect(result.files).toHaveLength(100);
    expect(result.files_truncated).toBe(true);
    expect(ctx.budget.remainingBytes).toBe(
      100000 - 100 * (Buffer.byteLength(JSON.stringify(file)) + 1)
    );
  });
});
