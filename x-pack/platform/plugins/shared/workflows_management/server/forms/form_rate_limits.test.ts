/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFormRateLimits, getFormKey, limitFormRequest } from './form_rate_limits';
import type { FormResult } from './form_submission';
import { config } from '../config';

const ref = { workflowId: 'wf-1', formId: 'default', spaceId: 'default' };

describe('createFormRateLimits', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reads the default budget: 60 submits per form each minute', () => {
    const { limiter } = createFormRateLimits(config.schema.validate({}).forms);

    for (let i = 0; i < 60; i++) {
      expect(limiter.consume('submissions', 'k').allowed).toBe(true);
    }
    expect(limiter.consume('submissions', 'k')).toEqual({ allowed: false, retryAfterSeconds: 60 });
  });

  it('reads the window and the in-flight caps from kibana.yml', () => {
    const { limiter, admission } = createFormRateLimits(
      config.schema.validate({
        forms: {
          rateLimit: { submissions: { limit: 1, window: '30s' } },
          admission: { maxInFlight: 2, maxInFlightPerForm: 1 },
        },
      }).forms
    );

    expect(limiter.consume('submissions', 'k').allowed).toBe(true);
    expect(limiter.consume('submissions', 'k')).toEqual({ allowed: false, retryAfterSeconds: 30 });

    expect(admission.tryAdmit('a').allowed).toBe(true);
    expect(admission.tryAdmit('a')).toEqual({ allowed: false, retryAfterSeconds: 1, scope: 'key' });
  });

  it('never denies when both limits are off', () => {
    const { limiter, admission } = createFormRateLimits(
      config.schema.validate({
        forms: {
          rateLimit: { enabled: false, submissions: { limit: 1 } },
          admission: { enabled: false, maxInFlight: 1, maxInFlightPerForm: 1 },
        },
      }).forms
    );

    expect(limiter.consume('submissions', 'k').allowed).toBe(true);
    expect(limiter.consume('submissions', 'k').allowed).toBe(true);
    expect(admission.tryAdmit('a').allowed).toBe(true);
    expect(admission.tryAdmit('a').allowed).toBe(true);
  });
});

describe('forms config', () => {
  it('rejects a per-form in-flight cap above the process cap', () => {
    expect(() =>
      config.schema.validate({ forms: { admission: { maxInFlight: 1, maxInFlightPerForm: 2 } } })
    ).toThrow('[maxInFlightPerForm] must be less than or equal to [maxInFlight]');
  });

  it('rejects a window shorter than 1 second', () => {
    expect(() =>
      config.schema.validate({ forms: { rateLimit: { submissions: { window: '500ms' } } } })
    ).toThrow('must be between 1s and 1h');
  });

  it('has no per-address budget, because Kibana sees the proxy, not the visitor', () => {
    expect(() =>
      config.schema.validate({ forms: { rateLimit: { remoteAddress: { limit: 10 } } } })
    ).toThrow('[forms.rateLimit.remoteAddress]: Additional properties are not allowed');
  });
});

describe('getFormKey', () => {
  it('keys on the space, the workflow, and the form', () => {
    expect(getFormKey(ref)).toBe('default\0wf-1\0default');
  });
});

describe('limitFormRequest', () => {
  const form = { spaceId: 'default', formObjectId: 'form-object-1' };
  const served: FormResult = { status: 'shell', outcome: 'served' };
  const limitsFor = (forms: Record<string, unknown> = {}) =>
    createFormRateLimits(config.schema.validate({ forms }).forms);

  it('answers 429 while the form is at its in-flight cap, and admits again after release', async () => {
    const limits = limitsFor({ admission: { maxInFlight: 2, maxInFlightPerForm: 1 } });
    let finish: (response: FormResult) => void = () => undefined;
    const slow = limitFormRequest({
      limits,
      form,
      run: () => new Promise<FormResult>((resolve) => (finish = resolve)),
    });

    const denied = await limitFormRequest({
      limits,
      form,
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
    expect(await limitFormRequest({ limits, form, run: async () => served })).toBe(served);
  });

  it('releases the slot and answers 404 when the run throws', async () => {
    const limits = limitsFor({ admission: { maxInFlight: 1, maxInFlightPerForm: 1 } });
    const args = { limits, form };

    const failed = await limitFormRequest({
      ...args,
      run: async () => {
        throw new Error('boom');
      },
    });

    expect(failed).toEqual(
      expect.objectContaining({ status: 'not_found', outcome: 'error', reason: 'unexpected_error' })
    );
    expect(await limitFormRequest({ ...args, run: async () => served })).toBe(served);
  });
});
