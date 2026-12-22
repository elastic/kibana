/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { JuniperSrx } from './juniper_srx';

export const DEVICE_URL = 'https://srx.example.com:3443';
export const RPC_URL = `${DEVICE_URL}/rpc`;

/** The boundary a Juniper vSRX on Junos 23.2R2.21 answered with. */
const BOUNDARY = 'harqgehabymwiax';

const XNM = 'xmlns="urn:test:xnm" xmlns:xnm="urn:test:xnm"';

export interface TestContext extends ActionContext {
  client: ActionContext['client'] & { request: jest.Mock };
}

export const mockCtx = (opts?: {
  request?: jest.Mock;
  config?: Record<string, unknown>;
}): TestContext => {
  const request = opts?.request ?? jest.fn();
  return {
    client: { request, getUri: () => DEVICE_URL },
    config: {
      url: DEVICE_URL,
      addressBookName: 'global',
      addressSetName: 'SOAR-CONTAINMENT',
      broadSessionClear: 'refuse',
      ...opts?.config,
    },
    secrets: { authType: 'basic_with_tls', username: 'srx-automation', password: 'test-password' },
    log: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  } as unknown as TestContext;
};

/** A reply the way the device sends it: one multipart part holding XML. */
export const xmlReply = (payload: string) => ({
  status: 200,
  data: `--${BOUNDARY}\r\nContent-Type: application/xml; charset=utf-8\r\n\r\n${payload}\r\n--${BOUNDARY}--\r\n`,
});

export const xnmError = (message: string, extra = '') =>
  `<xnm:error ${XNM}>${extra}<message>${message}</message></xnm:error>`;

export const xnmWarning = (message: string) =>
  `<xnm:warning ${XNM}><message>\n${message}\n</message></xnm:warning>`;

export const loadReply = (inner = '') =>
  xmlReply(`<load-configuration-results>${inner}<load-success/></load-configuration-results>`);

/** An axios-shaped rejection, as the executor hands it to a handler. */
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
  const action = JuniperSrx.actions[name];
  return (await action.handler(ctx, action.input.parse(input))) as Record<string, unknown>;
};

/** Asserts each [input, accepted] pair against the action's own input schema. */
export const expectInputs = (name: string, cases: Array<[Record<string, unknown>, boolean]>) => {
  const schema = JuniperSrx.actions[name].input;
  for (const [input, accepted] of cases) {
    expect({ input, accepted: schema.safeParse(input).success }).toEqual({ input, accepted });
  }
};

/** The request documents the handler sent, in order. */
export const sentBodies = (ctx: TestContext): string[] =>
  ctx.client.request.mock.calls.map((call) => String((call[0] as { data: unknown }).data));
