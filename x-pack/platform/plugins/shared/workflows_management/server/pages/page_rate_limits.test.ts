/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import {
  createPageRateLimits,
  getPageKey,
  getRemoteAddressKey,
  limitPageRequest,
} from './page_rate_limits';
import type { PageResponse } from './page_submission';
import { notFoundPage } from './page_submission';
import { config } from '../config';

const ref = { workflowId: 'wf-1', pageId: 'default', spaceId: 'default' };

describe('createPageRateLimits', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reads the default budgets: 10 bad secrets and 60 requests per page each minute', () => {
    const { limiter } = createPageRateLimits(config.schema.validate({}).pages);

    for (let i = 0; i < 10; i++) {
      limiter.record('remoteAddress', 'k');
    }
    expect(limiter.peek('remoteAddress', 'k')).toEqual({ allowed: false, retryAfterSeconds: 60 });

    for (let i = 0; i < 60; i++) {
      expect(limiter.consume('page', 'k').allowed).toBe(true);
    }
    expect(limiter.consume('page', 'k')).toEqual({ allowed: false, retryAfterSeconds: 60 });
  });

  it('reads the windows and the in-flight caps from kibana.yml', () => {
    const { limiter, admission } = createPageRateLimits(
      config.schema.validate({
        pages: {
          rateLimit: { page: { limit: 1, window: '30s' } },
          admission: { maxInFlight: 2, maxInFlightPerPage: 1 },
        },
      }).pages
    );

    expect(limiter.consume('page', 'k').allowed).toBe(true);
    expect(limiter.consume('page', 'k')).toEqual({ allowed: false, retryAfterSeconds: 30 });

    expect(admission.tryAdmit('a').allowed).toBe(true);
    expect(admission.tryAdmit('a')).toEqual({ allowed: false, retryAfterSeconds: 1, scope: 'key' });
  });

  it('never denies when both limits are off', () => {
    const { limiter, admission } = createPageRateLimits(
      config.schema.validate({
        pages: {
          rateLimit: { enabled: false, page: { limit: 1 } },
          admission: { enabled: false, maxInFlight: 1, maxInFlightPerPage: 1 },
        },
      }).pages
    );

    expect(limiter.consume('page', 'k').allowed).toBe(true);
    expect(limiter.consume('page', 'k').allowed).toBe(true);
    expect(admission.tryAdmit('a').allowed).toBe(true);
    expect(admission.tryAdmit('a').allowed).toBe(true);
  });
});

describe('pages config', () => {
  it('rejects a per-page in-flight cap above the process cap', () => {
    expect(() =>
      config.schema.validate({ pages: { admission: { maxInFlight: 1, maxInFlightPerPage: 2 } } })
    ).toThrow('[maxInFlightPerPage] must be less than or equal to [maxInFlight]');
  });

  it('rejects a window shorter than 1 second', () => {
    expect(() =>
      config.schema.validate({ pages: { rateLimit: { page: { window: '500ms' } } } })
    ).toThrow('must be between 1s and 1h');
  });
});

describe('page keys', () => {
  it('keys the socket budget on the socket and the page, and ignores X-Forwarded-For', () => {
    const request = httpServerMock.createKibanaRequest({
      headers: { 'x-forwarded-for': '198.51.100.1' },
    });
    Object.defineProperty(request.socket, 'remoteAddress', { get: () => '203.0.113.8' });

    expect(getRemoteAddressKey(request, ref)).toBe(`203.0.113.8\0${getPageKey(ref)}`);
    expect(getPageKey(ref)).toBe('default\0wf-1\0default');
  });
});

describe('limitPageRequest', () => {
  const served: PageResponse = { statusCode: 200, html: '<form>', outcome: 'served' };
  const limitsFor = (pages: Record<string, unknown> = {}) =>
    createPageRateLimits(config.schema.validate({ pages }).pages);

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('answers 404 without running once the socket spent its bad-secret budget', async () => {
    const limits = limitsFor({ rateLimit: { remoteAddress: { limit: 2 } } });
    const mismatch = jest.fn(async () => notFoundPage('secret_mismatch'));
    const args = { limits, ref, remoteAddressKey: 'ip-1', run: mismatch };

    await limitPageRequest(args);
    await limitPageRequest(args);
    const run = jest.fn(async () => served);
    const locked = await limitPageRequest({ ...args, run });

    expect(locked).toEqual(
      expect.objectContaining({
        statusCode: 404,
        outcome: 'rate_limited',
        reason: 'address_rate_limited',
      })
    );
    expect(locked.html).toBe(notFoundPage('secret_mismatch').html);
    expect(run).not.toHaveBeenCalled();
    // Another socket still opens the page.
    expect(await limitPageRequest({ ...args, remoteAddressKey: 'ip-2', run })).toBe(served);
  });

  it('does not spend the socket budget on other misses', async () => {
    const limits = limitsFor({ rateLimit: { remoteAddress: { limit: 1 } } });
    const args = { limits, ref, remoteAddressKey: 'ip-1' };

    await limitPageRequest({ ...args, run: async () => notFoundPage('page_not_found') });
    await limitPageRequest({ ...args, run: async () => notFoundPage('page_offline') });

    expect(await limitPageRequest({ ...args, run: async () => served })).toBe(served);
  });

  it('answers 429 while the page is at its in-flight cap, and admits again after release', async () => {
    const limits = limitsFor({ admission: { maxInFlight: 2, maxInFlightPerPage: 1 } });
    let finish: (response: PageResponse) => void = () => undefined;
    const slow = limitPageRequest({
      limits,
      ref,
      remoteAddressKey: 'ip-1',
      run: () => new Promise<PageResponse>((resolve) => (finish = resolve)),
    });

    const denied = await limitPageRequest({
      limits,
      ref,
      remoteAddressKey: 'ip-2',
      run: async () => served,
    });
    expect(denied).toEqual(
      expect.objectContaining({
        statusCode: 429,
        reason: 'in_flight_limit',
        retryAfterSeconds: 1,
      })
    );

    finish(served);
    await slow;
    expect(
      await limitPageRequest({ limits, ref, remoteAddressKey: 'ip-2', run: async () => served })
    ).toBe(served);
  });

  it('releases the slot and answers 404 when the run throws', async () => {
    const limits = limitsFor({ admission: { maxInFlight: 1, maxInFlightPerPage: 1 } });
    const args = { limits, ref, remoteAddressKey: 'ip-1' };

    const failed = await limitPageRequest({
      ...args,
      run: async () => {
        throw new Error('boom');
      },
    });

    expect(failed).toEqual(
      expect.objectContaining({ statusCode: 404, outcome: 'error', reason: 'unexpected_error' })
    );
    expect(await limitPageRequest({ ...args, run: async () => served })).toBe(served);
  });
});
