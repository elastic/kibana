/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { CiscoIse } from './cisco_ise';

export const NODE_URL = 'https://ise.example.com';
export const ERS = `${NODE_URL}/ers/config`;
export const MNT = `${NODE_URL}/admin/API/mnt`;

export interface TestContext extends ActionContext {
  client: ActionContext['client'] & { request: jest.Mock };
}

export const mockCtx = (opts?: {
  request?: jest.Mock;
  config?: Record<string, unknown>;
}): TestContext => {
  const request = opts?.request ?? jest.fn();
  return {
    client: { request, getUri: () => NODE_URL },
    config: { url: NODE_URL, ...opts?.config },
    secrets: { authType: 'basic_with_tls', username: 'ers-admin', password: 'test-password' },
    log: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  } as unknown as TestContext;
};

/** A configuration API answer: JSON body with a status. */
export const jsonResponse = (data: unknown) => ({ status: 200, data });

/** The empty body ISE sends with HTTP 204 for a successful ANC operation. */
export const noContent = () => ({ status: 204, data: '' });

/** A monitoring API answer: an XML document as a string. */
export const xmlResponse = (xml: string) => ({ status: 200, data: xml });

/** An axios-shaped rejection, exactly as the executor hands it to a handler. */
export const httpError = (status: number, data: unknown = '') =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    status,
    response: { status, data, headers: {} },
  });

/** The error document the monitoring API answers business failures with. */
export const mntError = (internal: string) =>
  httpError(
    500,
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><mnt-rest-result>` +
      `<http-code>500</http-code><cpm-code>34110</cpm-code>` +
      `<description>Server has encountered error while processing the REST request</description>` +
      `<module-name>MnT</module-name><internal-error-info>${internal}</internal-error-info>` +
      `<status>SERVER_ERROR</status></mnt-rest-result>`
  );

/** The error envelope the configuration API answers with; a 404 body can also be empty. */
export const ersError = (status: number, title: string) =>
  httpError(status, { ERSResponse: { messages: [{ title, type: 'ERROR', code: status }] } });

/** A `SearchResult` page as the configuration API sends it. */
export const searchResult = (resources: Array<Record<string, unknown>>) =>
  jsonResponse({ SearchResult: { total: resources.length, resources } });

/** Runs one action of the spec against a mock context, through its input schema. */
export const runAction = async (
  name: string,
  ctx: ActionContext,
  input: Record<string, unknown> = {}
): Promise<Record<string, unknown>> => {
  const action = CiscoIse.actions[name];
  return (await action.handler(ctx, action.input.parse(input))) as Record<string, unknown>;
};

/** Asserts each [input, accepted] pair against the action's input schema. */
export const expectInputs = (name: string, cases: Array<[Record<string, unknown>, boolean]>) => {
  const schema = CiscoIse.actions[name].input;
  for (const [input, accepted] of cases) {
    expect({ input, accepted: schema.safeParse(input).success }).toEqual({ input, accepted });
  }
};

/** The request configs the handler sent, in order. */
export const sentRequests = (ctx: TestContext): Array<Record<string, unknown>> =>
  ctx.client.request.mock.calls.map((call) => call[0] as Record<string, unknown>);
