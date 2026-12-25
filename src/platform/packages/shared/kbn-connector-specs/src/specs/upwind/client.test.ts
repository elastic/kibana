/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { idProblem, orgIdProblem, vendorErrorDetail } from './client';
import { API_URLS } from './constants';
import {
  ctx,
  ctxWithConfig,
  httpError,
  ok,
  request,
  resetMocksAroundEachTest,
  run,
  sent,
  V1,
} from './test_helpers';

resetMocksAroundEachTest();

describe('Upwind API host', () => {
  it.each(API_URLS)('sends the request to the selected audience %s', async (audience) => {
    request.mockResolvedValue(ok([]));
    await run('listDetections', {}, { ...ctx, secrets: { audience } } as ActionContext);
    expect(sent().url).toBe(`${audience}/v1/organizations/org_unit01/threat-detections`);
  });
});

describe('Upwind identifier and organization ID checks', () => {
  it.each(['det-1', 'café-中文', 'a.b', 'x'.repeat(128)])('accepts %j', (value) => {
    expect(idProblem(value)).toBeUndefined();
  });

  it.each([
    ['', 'must not be empty'],
    ['..', 'must not be "." or ".."'],
    ['%2E%2e', 'must not be "." or ".."'],
    ['a/b', 'must not contain slashes'],
    ['a%2fb', 'must not contain slashes'],
  ])('rejects %j', (value, reason) => {
    expect(idProblem(value)).toContain(reason);
  });

  it('trims the organization ID and bounds its length at 128 characters', () => {
    expect(orgIdProblem(`  ${'o'.repeat(128)}  `)).toBeUndefined();
    expect(orgIdProblem('o'.repeat(129))).toContain('at most 128 characters');
  });

  it('fails an action before any request when the organization ID is missing', async () => {
    await expect(run('listDetections', {}, ctxWithConfig({}))).rejects.toThrow(
      'Upwind organization ID must not be empty'
    );
    expect(request).not.toHaveBeenCalled();
  });
});

describe('Upwind requests', () => {
  it('throws the platform error with its HTTP status after exactly one request', async () => {
    const failure = httpError(429, { message: 'slow down' }, { 'retry-after': '30' });
    request.mockRejectedValue(failure);
    await expect(run('listDetections', {})).rejects.toBe(failure);
    expect(request).toHaveBeenCalledTimes(1);
    expect(sent().url).toBe(`${V1}/threat-detections`);
  });

  const vendorBody = {
    errors: [
      {
        code: 'InvalidParameter',
        message: "Unsupported value for field 'impact_level': 'high'",
        field: 'impact_level',
      },
    ],
  };

  it.each([400, 422])(
    'adds the code, message and field of the vendor errors body to a %d and keeps the status',
    async (status) => {
      const failure = httpError(status, vendorBody);
      request.mockRejectedValue(failure);
      await expect(run('searchAsmFindings', {})).rejects.toBe(failure);
      expect(failure.message).toBe(
        `Request failed with status code ${status}: InvalidParameter: Unsupported value for field 'impact_level': 'high' (field impact_level)`
      );
      expect(failure.response.status).toBe(status);
      expect(failure.message).not.toMatch(/Bearer|unit-test-token|Authorization/);
    }
  );

  it.each([401, 403, 404, 409, 429, 500])('keeps the platform message of a %d', async (status) => {
    const failure = httpError(status, vendorBody);
    request.mockRejectedValue(failure);
    await expect(run('listDetections', {})).rejects.toBe(failure);
    expect(failure.message).toBe(`Request failed with status code ${status}`);
  });

  it('keeps the platform message when the body has no vendor errors list', async () => {
    const failure = httpError(400, { message: 'bad request' });
    request.mockRejectedValue(failure);
    await expect(run('searchAsmFindings', {})).rejects.toBe(failure);
    expect(failure.message).toBe('Request failed with status code 400');
  });

  it('joins several vendor errors and cuts the detail at 300 characters of plain text', () => {
    expect(
      vendorErrorDetail({ errors: [{ code: 'A', message: 'one' }, { message: 'two\nlines' }] })
    ).toBe('A: one; two lines');
    const detail = vendorErrorDetail({ errors: [{ message: 'x'.repeat(400) }] });
    expect(detail).toHaveLength(300);
    expect(detail?.endsWith('...')).toBe(true);
  });

  it('sets no connector timeout and no redirect rule', async () => {
    request.mockResolvedValueOnce(ok([]));
    await run('listDetections', {});
    expect(sent()).not.toHaveProperty('timeout');
    expect(sent()).not.toHaveProperty('maxRedirects');
  });
});

describe('Upwind search pages', () => {
  it('returns the vendor body unchanged, also when the cursor comes back again', async () => {
    const body = { items: [{ id: 1 }], metadata: { next_cursor: 'c-1' }, extra: true };
    request.mockResolvedValueOnce(ok(body));
    await expect(run('listPolicies', { cursor: 'c-1' })).resolves.toEqual(body);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
