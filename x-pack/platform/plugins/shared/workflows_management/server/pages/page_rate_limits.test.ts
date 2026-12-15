/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPageRateLimits, getPageKey, limitPageRequest } from './page_rate_limits';
import type { PageResult } from './page_submission';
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

  it('reads the default budget: 60 submits per page each minute', () => {
    const { limiter } = createPageRateLimits(config.schema.validate({}).pages);

    for (let i = 0; i < 60; i++) {
      expect(limiter.consume('submissions', 'k').allowed).toBe(true);
    }
    expect(limiter.consume('submissions', 'k')).toEqual({ allowed: false, retryAfterSeconds: 60 });
  });

  it('reads the window and the in-flight caps from kibana.yml', () => {
    const { limiter, admission } = createPageRateLimits(
      config.schema.validate({
        pages: {
          rateLimit: { submissions: { limit: 1, window: '30s' } },
          admission: { maxInFlight: 2, maxInFlightPerPage: 1 },
        },
      }).pages
    );

    expect(limiter.consume('submissions', 'k').allowed).toBe(true);
    expect(limiter.consume('submissions', 'k')).toEqual({ allowed: false, retryAfterSeconds: 30 });

    expect(admission.tryAdmit('a').allowed).toBe(true);
    expect(admission.tryAdmit('a')).toEqual({ allowed: false, retryAfterSeconds: 1, scope: 'key' });
  });

  it('never denies when both limits are off', () => {
    const { limiter, admission } = createPageRateLimits(
      config.schema.validate({
        pages: {
          rateLimit: { enabled: false, submissions: { limit: 1 } },
          admission: { enabled: false, maxInFlight: 1, maxInFlightPerPage: 1 },
        },
      }).pages
    );

    expect(limiter.consume('submissions', 'k').allowed).toBe(true);
    expect(limiter.consume('submissions', 'k').allowed).toBe(true);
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
      config.schema.validate({ pages: { rateLimit: { submissions: { window: '500ms' } } } })
    ).toThrow('must be between 1s and 1h');
  });

  it('has no per-address budget, because Kibana sees the proxy, not the visitor', () => {
    expect(() =>
      config.schema.validate({ pages: { rateLimit: { remoteAddress: { limit: 10 } } } })
    ).toThrow('[pages.rateLimit.remoteAddress]: Additional properties are not allowed');
  });
});

describe('getPageKey', () => {
  it('keys on the space, the workflow, and the page', () => {
    expect(getPageKey(ref)).toBe('default\0wf-1\0default');
  });
});

describe('limitPageRequest', () => {
  const page = { spaceId: 'default', pageObjectId: 'page-object-1' };
  const served: PageResult = { status: 'shell', outcome: 'served' };
  const limitsFor = (pages: Record<string, unknown> = {}) =>
    createPageRateLimits(config.schema.validate({ pages }).pages);

  it('answers 429 while the page is at its in-flight cap, and admits again after release', async () => {
    const limits = limitsFor({ admission: { maxInFlight: 2, maxInFlightPerPage: 1 } });
    let finish: (response: PageResult) => void = () => undefined;
    const slow = limitPageRequest({
      limits,
      page,
      run: () => new Promise<PageResult>((resolve) => (finish = resolve)),
    });

    const denied = await limitPageRequest({
      limits,
      page,
      run: async () => served,
    });
    expect(denied).toEqual(
      expect.objectContaining({
        status: 'rate_limited',
        reason: 'in_flight_limit',
        retryAfterSeconds: 1,
      })
    );

    finish(served);
    await slow;
    expect(await limitPageRequest({ limits, page, run: async () => served })).toBe(served);
  });

  it('releases the slot and answers 404 when the run throws', async () => {
    const limits = limitsFor({ admission: { maxInFlight: 1, maxInFlightPerPage: 1 } });
    const args = { limits, page };

    const failed = await limitPageRequest({
      ...args,
      run: async () => {
        throw new Error('boom');
      },
    });

    expect(failed).toEqual(
      expect.objectContaining({ status: 'not_found', outcome: 'error', reason: 'unexpected_error' })
    );
    expect(await limitPageRequest({ ...args, run: async () => served })).toBe(served);
  });
});
