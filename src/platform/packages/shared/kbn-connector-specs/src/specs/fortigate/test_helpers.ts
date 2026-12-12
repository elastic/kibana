/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { encodeSegment, requireObjectName } from './client';
import { Fortigate } from './fortigate';

export const UNIT_URL = 'https://fortigate.example.com';

/** The envelope FortiOS repeats on every answer, as the live unit sends it. */
export const envelope = (extra: Record<string, unknown> = {}) => ({
  status: 'success',
  http_status: 200,
  vdom: 'root',
  version: 'v8.0.2',
  build: 251,
  serial: 'FGTTEST0000000000',
  ...extra,
});

export const okResponse = (body: Record<string, unknown> = {}) => ({
  status: 200,
  data: envelope(body),
});

/** An axios-shaped rejection, exactly as the executor hands it to a handler. */
export const httpError = (status: number, data: Record<string, unknown> = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data: { ...data } },
  });

/** A FortiOS write failure: HTTP 500 with a numeric error in the body. */
export const cliError = (code: number, status = 500) =>
  httpError(status, {
    status: 'error',
    http_status: status,
    error: code,
    vdom: 'root',
  });

/** A FortiOS read failure: HTTP 404 with status error, a key and NO numeric error field. */
export const readNotFound = (mkey: string) =>
  httpError(404, { status: 'error', http_status: 404, mkey, vdom: 'root' });

export interface TestContext extends ActionContext {
  client: ActionContext['client'] & { request: jest.Mock };
}

export const mockCtx = (opts?: {
  request?: jest.Mock;
  config?: Record<string, unknown>;
}): TestContext => {
  const request = opts?.request ?? jest.fn();
  return {
    client: {
      request,
      getUri: () => UNIT_URL,
    },
    config: { apiUrl: UNIT_URL, ...opts?.config },
    secrets: { authType: 'bearer', token: 'test-token' },
    log: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  } as unknown as TestContext;
};

/** Runs one action of the spec against a mock context. */
export const runAction = async (
  name: string,
  ctx: ActionContext,
  input: Record<string, unknown> = {}
): Promise<Record<string, unknown>> => {
  const action = Fortigate.actions?.[name];
  if (!action) throw new Error(`unknown action ${name}`);
  const parsed = action.input.parse(input);
  return (await action.handler(ctx, parsed)) as Record<string, unknown>;
};

/** Parses an action input and returns the validation error message, if any. */
export const inputError = (name: string, input: Record<string, unknown>): string | undefined => {
  const action = Fortigate.actions?.[name];
  if (!action) throw new Error(`unknown action ${name}`);
  const result = action.input.safeParse(input);
  return result.success ? undefined : JSON.stringify(result.error.issues);
};

/** The request configs the handler sent, in order. */
export const sentRequests = (ctx: TestContext): Array<Record<string, unknown>> =>
  ctx.client.request.mock.calls.map((call) => call[0] as Record<string, unknown>);

/** The input schema of one action, for the generated boundary cases. */
export const inputSchemaFor = (name: string) => {
  const action = Fortigate.actions?.[name];
  if (!action) throw new Error(`unknown action ${name}`);
  return action.input;
};

/**
 * What the connector does with a value that goes into a URL path: it either refuses it, or
 * turns it into exactly one percent-encoded segment. 'escapes' means it would change the route.
 */
export const pathOutcome = (value: unknown): 'rejected' | 'one-segment' | 'escapes' => {
  let name: string;
  try {
    name = requireObjectName(String(value), 'value');
  } catch {
    return 'rejected';
  }
  const segment = encodeSegment(name);
  if (/[/\\?#]/.test(segment)) return 'escapes';
  return decodeURIComponent(segment) === name ? 'one-segment' : 'escapes';
};

/** The API root every request URL starts with. */
export const BASE = `${UNIT_URL}/api/v2`;

/** An address group read with the given member names. */
export const groupResponse = (members: string[], name = 'kbn-soar-blocklist') =>
  okResponse({ results: [{ name, member: members.map((m) => ({ name: m, q_origin_key: m })) }] });

/** The requests that changed something (everything but GET). */
export const writesOf = (ctx: TestContext) =>
  sentRequests(ctx).filter((req) => req.method !== 'GET');

/** Asserts each [input, accepted] pair against the action's input schema. */
export const expectInputs = (name: string, cases: Array<[Record<string, unknown>, boolean]>) => {
  for (const [input, accepted] of cases) {
    expect({ input, accepted: inputError(name, input) === undefined }).toEqual({ input, accepted });
  }
};
