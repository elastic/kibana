/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { forescoutGet, listOf, parseForescoutJson } from './client';

const BASE = 'https://forescout-em.example.com';
const mockClient = { get: jest.fn() };
const ctx = {
  client: mockClient,
  config: { url: `${BASE}/` },
  log: { debug: jest.fn() },
} as unknown as ActionContext;

beforeEach(() => {
  jest.resetAllMocks();
});

describe('forescoutGet', () => {
  it('sends one GET for HAL JSON, read as text', async () => {
    mockClient.get.mockResolvedValue({ data: '{"policies":[]}' });

    await expect(forescoutGet(ctx, '/api/policies')).resolves.toEqual({
      policies: [],
    });
    expect(mockClient.get).toHaveBeenCalledWith(`${BASE}/api/policies`, {
      params: undefined,
      headers: { Accept: 'application/hal+json' },
      responseType: 'text',
    });
  });

  it('throws a failed GET unchanged', async () => {
    const error = Object.assign(new Error('Request failed with status code 500'), {
      response: { status: 500, data: '{"message":"Internal error"}' },
    });
    mockClient.get.mockRejectedValue(error);

    await expect(forescoutGet(ctx, '/api/policies')).rejects.toBe(error);
    expect(error.message).toBe('Request failed with status code 500');
    expect(mockClient.get).toHaveBeenCalledTimes(1);
  });
});

describe('response helpers', () => {
  it('keeps ids that do not fit a JavaScript number as their digits', () => {
    expect(
      parseForescoutJson('{"rules":[{"ruleId":1888088576231977382,"name":"HVAC","count":5}]}')
    ).toEqual({ rules: [{ ruleId: '1888088576231977382', name: 'HVAC', count: 5 }] });
  });

  it('drops the HAL links of list items', () => {
    expect(
      listOf({ hosts: [{ hostId: 1, links: [{ rel: 'self' }] }] }, 'hosts', 'listHosts')
    ).toEqual([{ hostId: 1 }]);
  });
});
