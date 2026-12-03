/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpSetup } from '@kbn/core/public';
import {
  readApprovedLists,
  setApproved,
  setUpApproval,
  turnOnApprovalAlerts,
} from './approved_lists_api';

const http = () => {
  const mock = {
    get: jest.fn(),
    post: jest.fn().mockResolvedValue({ id: 'container-id' }),
    delete: jest.fn().mockResolvedValue({}),
    patch: jest.fn().mockResolvedValue({}),
  };
  return { mock, http: mock as unknown as HttpSetup };
};

describe('the approved lists', () => {
  it('reads both lists, and reads as not set up when either is missing, creating nothing', async () => {
    const { mock, http: client } = http();
    mock.get.mockImplementation(
      async (path: string, { query }: { query: Record<string, string> }) => {
        if (path === '/api/lists') return {};
        if (path === '/api/detection_engine/rules') return { enabled: false };
        return {
          data: [
            {
              value: query.list_id === 'ai-security-approved-tools' ? 'claude_code' : 'example.org',
            },
          ],
        };
      }
    );
    expect(await readApprovedLists(client)).toEqual({
      tools: new Set(['claude_code']),
      domains: new Set(['example.org']),
      alertsOn: false,
    });
    mock.get.mockRejectedValue(new Error('404'));
    expect(await readApprovedLists(client)).toBeUndefined();
    expect(mock.post).not.toHaveBeenCalled();
  });

  it('reads as not set up when the lists exist and a rule does not, as after a set-up that stopped', async () => {
    const { mock, http: client } = http();
    mock.get.mockImplementation(async (path: string) => {
      if (path === '/api/detection_engine/rules') throw new Error('404');
      return { data: [] };
    });
    expect(await readApprovedLists(client)).toBeUndefined();
  });

  it('adds an item to approve and deletes it to take the approval away', async () => {
    const { mock, http: client } = http();
    await setApproved(client, 'ai-security-approved-tools', 'cursor', true);
    expect(mock.post).toHaveBeenCalledWith('/api/lists/items', {
      version: '2023-10-31',
      body: JSON.stringify({ list_id: 'ai-security-approved-tools', value: 'cursor' }),
    });
    await setApproved(client, 'ai-security-approved-tools', 'cursor', false);
    expect(mock.delete).toHaveBeenCalledWith('/api/lists/items', {
      version: '2023-10-31',
      query: { list_id: 'ai-security-approved-tools', value: 'cursor' },
    });
  });

  it("sets up both lists, an exception list for each and both rules, on the space's summary index", async () => {
    const { mock, http: client } = http();
    await setUpApproval(client, 'gen-v22-off');
    const paths = mock.post.mock.calls.map(([path]) => path);
    expect(paths).toEqual([
      '/api/lists/index',
      '/api/lists',
      '/api/lists',
      '/api/exception_lists',
      '/api/exception_lists/items',
      '/api/detection_engine/rules',
      '/api/exception_lists',
      '/api/exception_lists/items',
      '/api/detection_engine/rules',
    ]);
    const rules = mock.post.mock.calls
      .filter(([path]) => path === '/api/detection_engine/rules')
      .map(([, options]) => JSON.parse(options.body));
    expect(rules.map((rule) => rule.name)).toEqual([
      'AI tool not approved',
      'AI tool used with an account outside the company',
    ]);
    expect(rules[0].index).toEqual(['.ai-agent-sessions-gen-v22-off']);
    expect(rules[0].exceptions_list[0].id).toBe('container-id');
  });

  it("sends the API's own date version on every call, which the server rejects otherwise", async () => {
    const { mock, http: client } = http();
    await setUpApproval(client, 'gen-v22-off');
    const versions = mock.post.mock.calls.map(([, options]) => options.version);
    expect(versions.every((version: string) => /^\d{4}-\d{2}-\d{2}$/.test(version))).toBe(true);
  });

  it('can be pressed again after a failure part way, leaving what exists as it is', async () => {
    const { mock, http: client } = http();
    const conflict = Object.assign(new Error('conflict'), { response: { status: 409 } });
    mock.post.mockImplementation(async (path: string) => {
      if (path === '/api/detection_engine/rules') return {};
      throw conflict;
    });
    mock.get.mockResolvedValue({ id: 'existing-container-id' });
    await expect(setUpApproval(client, 'gen-v22-off')).resolves.toBeUndefined();
    const rule = JSON.parse(
      mock.post.mock.calls.find(([path]) => path === '/api/detection_engine/rules')![1].body
    );
    expect(rule.exceptions_list[0].id).toBe('existing-container-id');
  });

  it('creates the rules off, and turns both on when asked', async () => {
    const { mock, http: client } = http();
    await setUpApproval(client, 'gen-v22-off');
    const rules = mock.post.mock.calls
      .filter(([path]) => path === '/api/detection_engine/rules')
      .map(([, options]) => JSON.parse(options.body));
    expect(rules.map((rule) => rule.enabled)).toEqual([false, false]);
    await turnOnApprovalAlerts(client);
    expect(
      mock.patch.mock.calls.map(([path, options]) => [path, JSON.parse(options.body)])
    ).toEqual([
      ['/api/detection_engine/rules', { rule_id: 'ai-security-tool-not-approved', enabled: true }],
      [
        '/api/detection_engine/rules',
        { rule_id: 'ai-security-account-outside-company', enabled: true },
      ],
    ]);
  });
});
