/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { TenableSc } from './tenable_sc';

export const SERVER_URL = 'https://sc.example.com';
export const REST = `${SERVER_URL}/rest`;

export interface TestContext extends ActionContext {
  client: ActionContext['client'] & { request: jest.Mock };
}

export const mockCtx = (opts?: {
  request?: jest.Mock;
  config?: Record<string, unknown>;
}): TestContext => {
  const request = opts?.request ?? jest.fn();
  return {
    client: { request, getUri: () => SERVER_URL },
    config: { url: SERVER_URL, ...opts?.config },
    secrets: {
      authType: 'api_key_header_with_tls',
      apiKey: 'accesskey=test-access; secretkey=test-secret;',
      headerField: 'x-apikey',
    },
    log: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  } as unknown as TestContext;
};

/** A Security Center success envelope. */
export const scResponse = (response: unknown) => ({
  status: 200,
  data: { type: 'regular', response, error_code: 0, error_msg: '', warnings: [] },
});

/** An axios-shaped rejection carrying a Security Center error envelope, as the executor hands it over. */
export const scHttpError = (status: number, errorCode: number, errorMsg: string) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    status,
    response: {
      status,
      headers: {} as Record<string, string>,
      data: { type: 'regular', response: '', error_code: errorCode, error_msg: errorMsg },
    },
  });

/** Runs one action of the spec against a mock context, through its input schema. */
export const runAction = async (
  name: string,
  ctx: ActionContext,
  input: Record<string, unknown> = {}
): Promise<Record<string, unknown>> => {
  const action = TenableSc.actions[name];
  return (await action.handler(ctx, action.input.parse(input))) as Record<string, unknown>;
};

/** The first issue message of a rejected input, or undefined when the input is accepted. */
export const inputError = (name: string, input: Record<string, unknown>): string | undefined =>
  TenableSc.actions[name].input.safeParse(input).error?.issues[0]?.message;

/** The request configs the handler sent, in order. */
export const sentRequests = (ctx: TestContext): Array<Record<string, unknown>> =>
  ctx.client.request.mock.calls.map((call) => call[0] as Record<string, unknown>);
