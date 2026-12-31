/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { CapeSandbox } from './cape_sandbox';
import { API, ctx, htmlPage, httpError, json, mockClient } from './test_helpers';

const TEST_URL = `${API}/tasks/search/md5/${'0'.repeat(32)}/`;

describe('CAPE Sandbox connector', () => {
  it('ships for Agent Builder and Workflows; submissions, file downloads and deletion are not agent tools', () => {
    expect(CapeSandbox.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
    const notTools = Object.entries(CapeSandbox.actions)
      .filter(([, action]) => !action.isTool)
      .map(([name]) => name);
    expect(notTools).toEqual([
      'submitFile',
      'submitUrl',
      'deleteTask',
      'getPcap',
      'getDroppedFiles',
    ]);
    expect(Object.keys(CapeSandbox.actions)).toHaveLength(10);
    expect(CapeSandbox.actions.deleteTask.scope).toBe('destroy');
  });

  it('is a technical preview with the connection test enabled', () => {
    expect(CapeSandbox.metadata.isTechnicalPreview).toBe(true);
    expect(CapeSandbox.test?.enabled).toBe(true);
  });

  it('takes an http or https server address and refuses other schemes and non-URLs', () => {
    const parse = (url: string) => CapeSandbox.schema?.safeParse({ url }).success;
    expect(parse('https://capesandbox.com')).toBe(true);
    expect(parse('http://10.0.0.5:8000')).toBe(true);
    expect(parse('ftp://cape.example.com')).toBe(false);
    expect(parse('cape.example.com')).toBe(false);
  });

  it('refuses an address with credentials, a query, a fragment or over 2048 characters', () => {
    const parse = (url: string) => CapeSandbox.schema?.safeParse({ url }).success;
    expect(parse('https://user:secret@cape.example.com')).toBe(false);
    expect(parse('https://user@cape.example.com')).toBe(false);
    expect(parse('https://cape.example.com?x=1')).toBe(false);
    expect(parse('https://cape.example.com/?x=1')).toBe(false);
    expect(parse('https://cape.example.com/#top')).toBe(false);
    expect(parse('https://cape.example.com/#')).toBe(false);
    expect(parse(`https://cape.example.com/${'a'.repeat(2048)}`)).toBe(false);
    expect(parse('https://cape.example.com/cape/')).toBe(true);
  });

  it('takes the API token as the whole Authorization header value, with the optional TLS settings', () => {
    expect(CapeSandbox.auth?.types).toEqual([
      expect.objectContaining({ type: 'api_key_header_with_tls', defaults: {} }),
    ]);
  });

  it('checks the URL field against the Kibana allowed hosts', () => {
    expect(CapeSandbox.validateUrls).toEqual({ fields: ['url'] });
  });

  it('test searches the all-zero MD5 below /apiv2 of the address without its trailing slash', async () => {
    mockClient.get.mockResolvedValueOnce(json({ error: false, data: [] }));
    await expect(CapeSandbox.test?.handler(ctx)).resolves.toEqual({
      message: 'Connected to the CAPE API',
    });
    expect(mockClient.get).toHaveBeenCalledWith(TEST_URL, {});
  });

  it('test fails on an HTML page, naming the HTTP status', async () => {
    mockClient.get.mockResolvedValueOnce(htmlPage());
    await expect(CapeSandbox.test?.handler(ctx)).rejects.toThrow(
      "test: CAPE answered an HTML page instead of the API answer (HTTP 200); check the URL and the user's permissions"
    );
  });

  it('test fails with the CAPE text when the search API is disabled', async () => {
    mockClient.get.mockResolvedValueOnce(
      json({ error: true, error_value: 'Task Search API is Disabled' })
    );
    await expect(CapeSandbox.test?.handler(ctx)).rejects.toThrow(
      'test: Task Search API is Disabled'
    );
  });

  it('test throws the platform error of a rejected token with its status', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(401, { detail: 'Invalid token.' }));
    await expect(CapeSandbox.test?.handler(ctx)).rejects.toMatchObject({
      message: 'Request failed with status code 401',
      response: { status: 401 },
    });
    expect(mockClient.get).toHaveBeenCalledTimes(1);
  });
});
