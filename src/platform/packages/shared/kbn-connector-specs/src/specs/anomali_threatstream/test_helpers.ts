/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { AnomaliThreatStream } from './anomali_threatstream';

export const API_URL = 'https://api.threatstream.com';

export interface TestContext extends ActionContext {
  client: ActionContext['client'] & { request: jest.Mock };
}

export const mockCtx = (response: unknown = {}, status = 200): TestContext =>
  ({
    client: { request: jest.fn().mockResolvedValue({ status, data: response }) },
    config: { url: API_URL },
    secrets: { authType: 'api_key_header_with_tls', apiKey: 'apikey u@example.com:k' },
    log: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  }) as unknown as TestContext;

/** An axios-shaped rejection carrying a ThreatStream error body, as the executor hands it over. */
export const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    status,
    response: { status, headers: {}, data },
  });

/** Runs one action of the spec against a mock context, through its input schema. */
export const runAction = async (
  name: string,
  ctx: ActionContext,
  input: Record<string, unknown> = {}
): Promise<Record<string, unknown>> => {
  const action = AnomaliThreatStream.actions[name];
  return (await action.handler(ctx, action.input.parse(input))) as Record<string, unknown>;
};

/** The first issue message of a rejected input, or undefined when the input is accepted. */
export const inputError = (name: string, input: Record<string, unknown>): string | undefined =>
  AnomaliThreatStream.actions[name].input.safeParse(input).error?.issues[0]?.message;

/** The one request config the handler sent. */
export const sentRequest = (ctx: TestContext): Record<string, unknown> => {
  expect(ctx.client.request).toHaveBeenCalledTimes(1);
  return ctx.client.request.mock.calls[0][0] as Record<string, unknown>;
};
