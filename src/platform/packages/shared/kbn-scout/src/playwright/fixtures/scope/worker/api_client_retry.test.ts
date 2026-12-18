/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { test as playwrightTest } from '@playwright/test';
import type supertest from 'supertest';
import { INFRA_RETRY_ANNOTATION } from '@kbn/scout-info';
import type { ScoutLogger } from '../../../../common/services';
import {
  DEFAULT_CONNECTION_RETRIES,
  connectionRetryDelayMs,
  isConnectionRefused,
  resetConnectionRetryState,
  resolveConnectionRetries,
  sendWithConnectionRetry,
} from './api_client_retry';

jest.mock('@playwright/test', () => ({ test: { info: jest.fn() } }));

const infoMock = playwrightTest.info as unknown as jest.Mock;

/** The error supertest builds for a refused connection, which keeps neither code nor syscall. */
const supertestRefusal = () => new Error('ECONNREFUSED: Connection refused');

const systemError = (code: string, syscall?: string) =>
  Object.assign(new Error(`connect ${code}`), { code, syscall });

const okResponse = { status: 200, text: 'ok', headers: {}, body: {} } as supertest.Response;

interface FakeRequest {
  abort: jest.Mock;
  then: (onOk: any, onErr: any) => Promise<any>;
}

const fakeRequest = (outcome: supertest.Response | Error): FakeRequest => {
  const settled =
    outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve<any>(outcome);
  settled.catch(() => {}); // the helper may never await a rejection it decides not to retry
  return {
    abort: jest.fn(),
    then: (onOk, onErr) => settled.then(onOk, onErr),
  };
};

const createLog = () => ({ warning: jest.fn() }) as unknown as ScoutLogger;

/** Returns one request per queued outcome, so a test can assert each attempt is a fresh one. */
const requestQueue = (...outcomes: Array<supertest.Response | Error>) => {
  const built: FakeRequest[] = [];
  const buildRequest = jest.fn(() => {
    const req = fakeRequest(outcomes[Math.min(built.length, outcomes.length - 1)]);
    built.push(req);
    return req as unknown as supertest.Test;
  });
  return { buildRequest, built };
};

const send = (overrides: Partial<Parameters<typeof sendWithConnectionRetry>[0]> = {}) =>
  sendWithConnectionRetry({
    buildRequest: requestQueue(okResponse).buildRequest,
    describeRequest: 'GET api/status',
    log: createLog(),
    delay: async () => {},
    ...overrides,
  });

describe('isConnectionRefused', () => {
  it('matches the error supertest builds for a refused connection', () => {
    expect(isConnectionRefused(supertestRefusal())).toBe(true);
  });

  it('matches an unwrapped connect-time system error', () => {
    expect(isConnectionRefused(systemError('ECONNREFUSED', 'connect'))).toBe(true);
  });

  it('does not match errors that may have reached Kibana', () => {
    expect(isConnectionRefused(systemError('ECONNRESET', 'read'))).toBe(false);
    expect(isConnectionRefused(systemError('ETIMEDOUT', 'connect'))).toBe(false);
    expect(isConnectionRefused(systemError('EPIPE', 'write'))).toBe(false);
  });

  it('does not match ECONNREFUSED raised by a syscall other than connect', () => {
    expect(isConnectionRefused(systemError('ECONNREFUSED', 'read'))).toBe(false);
  });

  it('does not match an assertion failure that merely mentions the code', () => {
    expect(isConnectionRefused(new Error('expected body to contain ECONNREFUSED'))).toBe(false);
  });

  it('does not match a non-error', () => {
    expect(isConnectionRefused('ECONNREFUSED: Connection refused')).toBe(false);
  });
});

describe('resolveConnectionRetries', () => {
  const original = process.env.SCOUT_API_CONNECTION_RETRIES;
  afterEach(() => {
    if (original === undefined) {
      delete process.env.SCOUT_API_CONNECTION_RETRIES;
    } else {
      process.env.SCOUT_API_CONNECTION_RETRIES = original;
    }
  });

  it('defaults when unset or blank', () => {
    delete process.env.SCOUT_API_CONNECTION_RETRIES;
    expect(resolveConnectionRetries()).toBe(DEFAULT_CONNECTION_RETRIES);
    process.env.SCOUT_API_CONNECTION_RETRIES = '  ';
    expect(resolveConnectionRetries()).toBe(DEFAULT_CONNECTION_RETRIES);
  });

  it('honours an override, including turning the retry off', () => {
    process.env.SCOUT_API_CONNECTION_RETRIES = '4';
    expect(resolveConnectionRetries()).toBe(4);
    process.env.SCOUT_API_CONNECTION_RETRIES = '0';
    expect(resolveConnectionRetries()).toBe(0);
  });

  it('rejects a value that is not a non-negative integer', () => {
    process.env.SCOUT_API_CONNECTION_RETRIES = '-1';
    expect(() => resolveConnectionRetries()).toThrow(/non-negative integer/);
    process.env.SCOUT_API_CONNECTION_RETRIES = 'two';
    expect(() => resolveConnectionRetries()).toThrow(/non-negative integer/);
  });
});

describe('connectionRetryDelayMs', () => {
  it('backs off and then caps', () => {
    const mid = () => 0.5;
    expect(connectionRetryDelayMs(0, mid)).toBe(1000);
    expect(connectionRetryDelayMs(1, mid)).toBe(2000);
    expect(connectionRetryDelayMs(2, mid)).toBe(4000);
    expect(connectionRetryDelayMs(3, mid)).toBe(5000);
    expect(connectionRetryDelayMs(9, mid)).toBe(5000);
  });

  it('spreads retries by up to a quarter either way', () => {
    expect(connectionRetryDelayMs(0, () => 0)).toBe(750);
    expect(connectionRetryDelayMs(0, () => 1)).toBe(1250);
  });
});

describe('sendWithConnectionRetry', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetConnectionRetryState();
    infoMock.mockReturnValue({ annotations: [] });
  });

  it('returns the response without retrying or annotating when the first attempt works', async () => {
    const { buildRequest, built } = requestQueue(okResponse);
    const log = createLog();
    const annotations: unknown[] = [];
    infoMock.mockReturnValue({ annotations });

    await expect(send({ buildRequest, log })).resolves.toBe(okResponse);

    expect(built).toHaveLength(1);
    expect(log.warning).not.toHaveBeenCalled();
    expect(annotations).toHaveLength(0);
  });

  it('resends a refused connection and builds a fresh request for each attempt', async () => {
    const { buildRequest, built } = requestQueue(supertestRefusal(), okResponse);

    await expect(send({ buildRequest })).resolves.toBe(okResponse);

    expect(buildRequest).toHaveBeenCalledTimes(2);
    expect(built[0]).not.toBe(built[1]);
  });

  it('annotates the test and warns once the retry recovers it', async () => {
    const { buildRequest } = requestQueue(supertestRefusal(), okResponse);
    const log = createLog();
    const annotations: Array<{ type: string; description: string }> = [];
    infoMock.mockReturnValue({ annotations });

    await send({ buildRequest, log, describeRequest: 'POST api/alerting/rules' });

    expect(annotations).toEqual([
      {
        type: INFRA_RETRY_ANNOTATION,
        description: 'POST api/alerting/rules was refused by the host and succeeded on attempt 2',
      },
    ]);
    expect(log.warning).toHaveBeenCalled();
  });

  it('still returns the response when there is no test to annotate', async () => {
    const { buildRequest } = requestQueue(supertestRefusal(), okResponse);
    infoMock.mockImplementation(() => {
      throw new Error('test.info() can only be called while test is running');
    });

    await expect(send({ buildRequest })).resolves.toBe(okResponse);
  });

  it('gives up once the attempts run out, throwing the original error', async () => {
    const refusal = supertestRefusal();
    const { buildRequest } = requestQueue(refusal);

    await expect(send({ buildRequest, retries: 2 })).rejects.toBe(refusal);
    expect(buildRequest).toHaveBeenCalledTimes(3);
  });

  it('does not resend when retries are turned off', async () => {
    const refusal = supertestRefusal();
    const { buildRequest } = requestQueue(refusal);

    await expect(send({ buildRequest, retries: 0 })).rejects.toBe(refusal);
    expect(buildRequest).toHaveBeenCalledTimes(1);
  });

  it('does not resend an error that is not a refused connection', async () => {
    const failure = new Error('expected 200, got 500');
    const { buildRequest } = requestQueue(failure);

    await expect(send({ buildRequest })).rejects.toBe(failure);
    expect(buildRequest).toHaveBeenCalledTimes(1);
  });

  it('aborts and does not resend when the signal is already aborted', async () => {
    const refusal = supertestRefusal();
    const { buildRequest, built } = requestQueue(refusal);
    const controller = new AbortController();
    controller.abort();

    await expect(send({ buildRequest, signal: controller.signal })).rejects.toBe(refusal);

    expect(buildRequest).toHaveBeenCalledTimes(1);
    expect(built[0].abort).toHaveBeenCalled();
  });

  it('stops resending when the caller aborts during the backoff', async () => {
    const refusal = supertestRefusal();
    const { buildRequest } = requestQueue(refusal);
    const controller = new AbortController();

    await expect(
      send({
        buildRequest,
        signal: controller.signal,
        delay: async () => controller.abort(),
      })
    ).rejects.toBe(refusal);

    expect(buildRequest).toHaveBeenCalledTimes(1);
  });

  it('aborts the in-flight attempt when the caller aborts', async () => {
    const controller = new AbortController();
    const { buildRequest, built } = requestQueue(okResponse);

    const sent = send({ buildRequest, signal: controller.signal });
    controller.abort();
    await sent;

    expect(built[0].abort).toHaveBeenCalled();
  });

  it('stops paying the backoff once the host has proved unreachable', async () => {
    const firstRequests = requestQueue(supertestRefusal());
    await expect(send({ buildRequest: firstRequests.buildRequest, retries: 2 })).rejects.toThrow();
    expect(firstRequests.buildRequest).toHaveBeenCalledTimes(3);

    // The host is down rather than blipping, so the next call must not retry at all.
    const laterRequests = requestQueue(supertestRefusal());
    await expect(send({ buildRequest: laterRequests.buildRequest, retries: 2 })).rejects.toThrow();
    expect(laterRequests.buildRequest).toHaveBeenCalledTimes(1);
  });

  it('retries again once the host answers', async () => {
    const downRequests = requestQueue(supertestRefusal());
    await expect(send({ buildRequest: downRequests.buildRequest, retries: 1 })).rejects.toThrow();

    await send({ buildRequest: requestQueue(okResponse).buildRequest });

    const blipRequests = requestQueue(supertestRefusal(), okResponse);
    await expect(send({ buildRequest: blipRequests.buildRequest })).resolves.toBe(okResponse);
    expect(blipRequests.buildRequest).toHaveBeenCalledTimes(2);
  });

  it('leaves no abort listener behind once the request settles', async () => {
    const controller = new AbortController();
    const { buildRequest } = requestQueue(supertestRefusal(), okResponse);
    const removeSpy = jest.spyOn(controller.signal, 'removeEventListener');

    await send({ buildRequest, signal: controller.signal });

    expect(removeSpy).toHaveBeenCalledTimes(2);
  });
});
