/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { getApiOrigin, idProblem, orgIdProblem, toSearchPage, vendorErrorDetail } from './client';
import { TOKEN_URLS } from './constants';
import {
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

describe('Upwind API host from the region', () => {
  it.each([
    ['US', 'https://api.upwind.io'],
    ['EU', 'https://api.eu.upwind.io'],
    ['ME', 'https://api.me.upwind.io'],
  ])('builds the %s host', (region, host) => {
    expect(getApiOrigin(ctxWithConfig({ region }))).toBe(host);
  });

  it('uses the US host when the config has no region', () => {
    expect(getApiOrigin(ctxWithConfig({ organizationId: 'o' }))).toBe('https://api.upwind.io');
  });

  it('fails before any request when the token URL is not the one of the selected region', async () => {
    const context = {
      ...ctxWithConfig({ region: 'EU', organizationId: 'o' }),
      secrets: { tokenUrl: TOKEN_URLS.US },
    } as ActionContext;
    await expect(run('listDetections', {}, context)).rejects.toThrow(
      `Upwind token URL ${TOKEN_URLS.US} is not the one of region EU: choose ${TOKEN_URLS.EU}`
    );
    expect(request).not.toHaveBeenCalled();
  });

  it('accepts the token URL of the selected region', () => {
    const context = {
      ...ctxWithConfig({ region: 'ME' }),
      secrets: { tokenUrl: TOKEN_URLS.ME },
    } as ActionContext;
    expect(getApiOrigin(context)).toBe('https://api.me.upwind.io');
  });

  it('sends the request to the host of the selected region', async () => {
    request.mockResolvedValue(ok([]));
    await run('listDetections', {}, ctxWithConfig({ region: 'ME', organizationId: 'o' }));
    expect(sent().url).toBe('https://api.me.upwind.io/v1/organizations/o/threat-detections');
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
    await expect(run('listDetections', {}, ctxWithConfig({ region: 'US' }))).rejects.toThrow(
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

  it('cuts the errors list of a 200 answer at 300 characters as well', async () => {
    request.mockResolvedValueOnce(ok({ items: [], errors: [{ message: 'x'.repeat(400) }] }));
    await expect(run('getStory', { storyId: 's-1' })).rejects.toThrow(
      new Error(`Upwind getStory returned errors: [{"message":"${'x'.repeat(284)}...`)
    );
  });

  it('sets no connector timeout and no redirect rule', async () => {
    request.mockResolvedValueOnce(ok([]));
    await run('listDetections', {});
    expect(sent()).not.toHaveProperty('timeout');
    expect(sent()).not.toHaveProperty('maxRedirects');
  });
});

describe('Upwind search pages', () => {
  it('keeps items and metadata of one page', () => {
    expect(toSearchPage({ items: [1], metadata: { next_cursor: 'n' } }, undefined)).toEqual({
      items: [1],
      metadata: { next_cursor: 'n' },
    });
  });

  it('drops a next_cursor equal to the cursor that was sent and flags it', () => {
    expect(toSearchPage({ items: [], metadata: { next_cursor: 'c-1' } }, 'c-1')).toEqual({
      items: [],
      metadata: { repeatedCursor: true },
    });
  });

  it.each([
    ['listDetections', {}],
    ['listThreatEvents', {}],
    ['searchAssets', { conditions: [{ field: 'id', operator: 'eq', value: ['a'] }] }],
    ['listVulnerabilityFindings', {}],
  ])('fails %s on a 200 answer without the documented list', async (action, input) => {
    request.mockResolvedValueOnce(ok({ errors: [{ code: 'Internal', message: 'busy' }] }));
    await expect(run(action, input)).rejects.toThrow(
      new Error('Upwind returned an unexpected response: Internal: busy')
    );
  });

  it.each(['listDetections', 'searchStories'])(
    'fails %s on an HTML page with status 200',
    async (action) => {
      request.mockResolvedValueOnce(ok('<html><body>Sign in</body></html>'));
      const input =
        action === 'searchStories'
          ? { conditions: [{ field: 'status', operator: 'eq', value: ['open'] }] }
          : {};
      await expect(run(action, input)).rejects.toThrow(
        new Error('Upwind returned an unexpected response')
      );
    }
  );
});
