/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { assertV1Success, getBaseUrl, userPath, userPathV1, withVendorMessage } from './client';

const ctxWith = (config: Record<string, unknown>) => ({ config }) as unknown as ActionContext;

describe('getBaseUrl', () => {
  it('builds the OneLogin host from the subdomain', () => {
    expect(getBaseUrl(ctxWith({ subdomain: 'acme-corp' }))).toBe('https://acme-corp.onelogin.com');
  });

  it.each(['evil.example#', 'evil.example/', 'a.b', ''])(
    'refuses the subdomain %j instead of moving the host',
    (subdomain) => {
      expect(() => getBaseUrl(ctxWith({ subdomain }))).toThrow('is not valid for {subdomain}');
    }
  );
});

describe('user paths', () => {
  it('builds the v2 and v1 user routes', () => {
    expect(userPath(42)).toBe('/api/2/users/42');
    expect(userPath(42, '/apps')).toBe('/api/2/users/42/apps');
    expect(userPathV1(42, '/logout')).toBe('/api/1/users/42/logout');
  });
});

describe('assertV1Success', () => {
  it('returns the success message', () => {
    expect(assertV1Success({ status: { error: false, code: 200, message: 'Success' } })).toBe(
      'Success'
    );
    expect(assertV1Success({})).toBe('Success');
  });

  it('throws when a 200 answer carries status.error', () => {
    expect(() =>
      assertV1Success({ status: { error: true, code: 400, message: 'Lock period too short' } })
    ).toThrow('OneLogin rejected the request (400): Lock period too short');
  });
});

describe('withVendorMessage', () => {
  const axiosError = (data: unknown) =>
    Object.assign(new Error('Request failed with status code 422'), {
      isAxiosError: true,
      response: { status: 422, data },
    });

  it("adds OneLogin's v2 and v1 error text and keeps the error", () => {
    const v2 = axiosError({ message: 'The password must be at least 15 characters long' });
    expect(() => withVendorMessage(v2)).toThrow(
      'Request failed with status code 422: The password must be at least 15 characters long'
    );
    const v1 = axiosError({ status: { error: true, code: 422, message: 'Invalid lock time' } });
    expect(() => withVendorMessage(v1)).toThrow(v1);
    expect(v1.message).toBe('Request failed with status code 422: Invalid lock time');
  });

  it('leaves the message as it is when there is no text', () => {
    const empty = axiosError('');
    expect(() => withVendorMessage(empty)).toThrow('Request failed with status code 422');
    expect(empty.message).toBe('Request failed with status code 422');
  });
});
