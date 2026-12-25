/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import {
  getEndpointFileInputSchema,
  getEndpointFileOutputSchema,
  getEndpointFileStepCommonDefinition,
} from './get_file_step_common';

describe('security.getEndpointFile', () => {
  const hosts = { endpoint_ids: ['host'] };
  const input = { ...hosts, path: '/etc/passwd' };

  it('preserves the path and drops unsupported route parameters', () => {
    const expected = { ...hosts, path: '/tmp/file ' };
    expect(
      getEndpointFileInputSchema.parse({ ...expected, force: true, paths: [], export: {} })
    ).toEqual(expected);
  });

  it('requires a path', () => {
    expect(getEndpointFileInputSchema.safeParse(hosts).success).toBe(false);
  });

  it.each(['', ' \t\n', 'x'.repeat(4097)])('rejects invalid path case %#', (path) => {
    expect(getEndpointFileInputSchema.safeParse({ ...hosts, path }).success).toBe(false);
  });

  it('keeps the blank-path check in the JSON schema the workflow editor validates with', () => {
    const jsonSchema = z.toJSONSchema(getEndpointFileInputSchema, { io: 'input' }) as {
      properties: { path: { pattern?: string } };
    };
    const pattern = new RegExp(jsonSchema.properties.path.pattern ?? '');
    expect(pattern.test(' \t\n')).toBe(false);
    expect(pattern.test(' /etc/hosts')).toBe(true);
  });

  it('allows 25 hosts and rejects 26', () => {
    const ids = Array.from({ length: 26 }, (_, index) => String(index));
    expect(
      getEndpointFileInputSchema.safeParse({ ...input, endpoint_ids: ids.slice(1) }).success
    ).toBe(true);
    expect(getEndpointFileInputSchema.safeParse({ ...input, endpoint_ids: ids }).success).toBe(
      false
    );
  });

  it('preserves file metadata for up to 100 files', () => {
    const file = {
      path: input.path,
      file_name: 'passwd',
      sha256: 'a'.repeat(64),
      size: 12,
      type: 'file',
    };
    const output = (count: number) => ({
      status: 'success',
      action_ids: ['action'],
      started_at: '2026-12-17T10:00:00.000Z',
      dropped_endpoint_ids: [],
      results: [
        {
          endpoint_id: 'host',
          agent_type: 'endpoint',
          status: 'success',
          zip_size: 42,
          files: Array(count).fill(file),
          files_truncated: true,
          download_uri: '/api/endpoint/action/action/file/action.host/download',
        },
      ],
    });
    expect(getEndpointFileOutputSchema.parse(output(100))).toEqual(output(100));
    expect(getEndpointFileOutputSchema.safeParse(output(101)).success).toBe(false);
  });

  it('rejects a sha256 that is not 64 hex characters', () => {
    const withSha = (sha256: string) => ({
      status: 'success',
      action_ids: ['action'],
      started_at: '2026-12-17T10:00:00.000Z',
      dropped_endpoint_ids: [],
      results: [
        {
          endpoint_id: 'host',
          agent_type: 'endpoint',
          status: 'success',
          files: [{ path: input.path, sha256 }],
        },
      ],
    });
    expect(getEndpointFileOutputSchema.safeParse(withSha('A'.repeat(64))).success).toBe(true);
    for (const sha256 of ['abc', 'g'.repeat(64), 'a'.repeat(65)])
      expect(getEndpointFileOutputSchema.safeParse(withSha(sha256)).success).toBe(false);
  });

  it.each([
    'download_uri',
    'File Operations (All)',
    'Enterprise',
    '100 MB',
    'dropped_endpoint_ids',
  ])('documents %s', (term) => {
    expect(getEndpointFileStepCommonDefinition.documentation?.details).toContain(term);
  });
});
