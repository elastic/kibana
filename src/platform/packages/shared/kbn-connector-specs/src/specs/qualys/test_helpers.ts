/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { Qualys } from './qualys';

export const API = 'https://qualysapi.qualys.com';

export interface TestContext extends ActionContext {
  client: ActionContext['client'] & { request: jest.Mock };
}

export const mockCtx = (opts?: {
  request?: jest.Mock;
  config?: Record<string, unknown>;
}): TestContext => {
  const request = opts?.request ?? jest.fn();
  return {
    client: { request, getUri: () => API },
    config: { region: 'US1', ...opts?.config },
    secrets: { authType: 'basic', username: 'api-user', password: 'test-password' },
    log: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  } as unknown as TestContext;
};

/** A Qualys answer: an XML (or CSV, JSON) body as text. */
export const answer = (data: string, headers: Record<string, string> = {}) => ({
  status: 200,
  data,
  headers,
});

const DOCTYPE = (root: string) =>
  `<?xml version="1.0" encoding="UTF-8" ?><!DOCTYPE ${root} SYSTEM "https://qualysapi.qualys.com/api/2.0/simple_return.dtd">`;

/** A list output: ROOT > RESPONSE > inner. */
export const listOutput = (root: string, inner: string) =>
  `${DOCTYPE(root)}<${root}><RESPONSE><DATETIME>2026-12-15T10:00:00Z</DATETIME>${inner}</RESPONSE></${root}>`;

export const simpleReturn = (textValue: string, items: Record<string, string> = {}) =>
  `${DOCTYPE('SIMPLE_RETURN')}<SIMPLE_RETURN><RESPONSE><DATETIME>2026-12-15T10:00:00Z</DATETIME><TEXT>${textValue}</TEXT>${
    Object.keys(items).length
      ? `<ITEM_LIST>${Object.entries(items)
          .map(([k, v]) => `<ITEM><KEY>${k}</KEY><VALUE>${v}</VALUE></ITEM>`)
          .join('')}</ITEM_LIST>`
      : ''
  }</RESPONSE></SIMPLE_RETURN>`;

export const simpleError = (code: string, textValue: string) =>
  `${DOCTYPE('SIMPLE_RETURN')}<SIMPLE_RETURN><RESPONSE><DATETIME>2026-12-15T10:00:00Z</DATETIME><CODE>${code}</CODE><TEXT>${textValue}</TEXT></RESPONSE></SIMPLE_RETURN>`;

/** An axios-shaped rejection, exactly as the executor hands it to a handler. */
export const httpError = (status: number, data: unknown = '') =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    status,
    response: { status, data, headers: {} },
  });

/** Runs one action of the spec against a mock context, through its input schema. */
export const runAction = async (
  name: string,
  ctx: ActionContext,
  input: Record<string, unknown> = {}
): Promise<Record<string, unknown>> => {
  const action = Qualys.actions[name];
  return (await action.handler(ctx, action.input.parse(input))) as Record<string, unknown>;
};

/** Asserts each [input, accepted] pair against the action's input schema. */
export const expectInputs = (name: string, cases: Array<[Record<string, unknown>, boolean]>) => {
  const schema = Qualys.actions[name].input;
  for (const [input, accepted] of cases) {
    expect({ input, accepted: schema.safeParse(input).success }).toEqual({ input, accepted });
  }
};

/** The request configs the handler sent, in order. */
export const sentRequests = (ctx: TestContext): Array<Record<string, unknown>> =>
  ctx.client.request.mock.calls.map((call) => call[0] as Record<string, unknown>);
