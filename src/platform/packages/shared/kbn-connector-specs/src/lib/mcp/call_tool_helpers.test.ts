/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { callToolContent, callToolJson } from './call_tool_helpers';
import { withMcpClient } from './with_mcp_client';

jest.mock('./with_mcp_client');

const mockWithMcpClient = withMcpClient as jest.MockedFunction<typeof withMcpClient>;

describe('call tool helpers', () => {
  const reportOperation = jest.fn();
  const ctx = { reportOperation } as unknown as ActionContext;

  beforeEach(() => {
    jest.clearAllMocks();
    mockWithMcpClient.mockImplementation(async (_ctx, fn) =>
      fn({
        callTool: jest.fn().mockResolvedValue({ content: [{ type: 'text', text: '{"a":1}' }] }),
      } as never)
    );
  });

  it('reports the tool name before calling it, so a failing call is still attributed', async () => {
    mockWithMcpClient.mockRejectedValueOnce(new Error('boom'));

    await expect(callToolContent(ctx, 'upload_file')).rejects.toThrow('boom');

    expect(reportOperation).toHaveBeenCalledWith('upload_file');
  });

  it('reports the tool name for JSON calls', async () => {
    await expect(callToolJson(ctx, 'who_am_i')).resolves.toEqual({ a: 1 });

    expect(reportOperation).toHaveBeenCalledWith('who_am_i');
  });

  it('works when the context has no reporter', async () => {
    await expect(callToolJson({} as unknown as ActionContext, 'who_am_i')).resolves.toEqual({
      a: 1,
    });
  });
});
