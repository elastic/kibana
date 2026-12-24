/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { PaloAltoNgfw } from './palo_alto_ngfw';

export const PANORAMA_URL = 'https://panorama.example.com';
export const API_URL = `${PANORAMA_URL}/api/`;
export const DG_XPATH =
  "/config/devices/entry[@name='localhost.localdomain']/device-group/entry[@name='dg-lab']";
export const VSYS_XPATH =
  "/config/devices/entry[@name='localhost.localdomain']/vsys/entry[@name='vsys1']";

export const PANORAMA_CONFIG = {
  url: PANORAMA_URL,
  connectionMode: 'panorama',
  deviceGroup: 'dg-lab',
};
export const FIREWALL_CONFIG = {
  url: PANORAMA_URL,
  connectionMode: 'firewall',
};

/** An HTTP 200 PAN-OS answer with the given XML inside <response>. */
export const xml = (inner: string, status = 'success', code?: string) => ({
  status: 200,
  headers: {},
  data: `<response status="${status}"${code ? ` code="${code}"` : ''}>${inner}</response>`,
});

export const ok = (inner = '<msg>command succeeded</msg>') => xml(inner, 'success', '20');
export const notFound = () => xml("<msg>Object doesn't exist</msg>", 'success', '7');
export const panosError = (code: string, msg = 'failed') =>
  xml(`<msg><line>${msg}</line></msg>`, 'error', code);

export interface TestContext extends ActionContext {
  client: ActionContext['client'] & { request: jest.Mock };
}

export const mockCtx = (
  responses: unknown[] = [ok()],
  config: Record<string, unknown> = PANORAMA_CONFIG
): TestContext => {
  const request = jest.fn();
  for (const response of responses) request.mockResolvedValueOnce(response);
  return {
    client: { request },
    config,
    secrets: { authType: 'api_key_header_with_tls', headerField: 'X-PAN-KEY', apiKey: 'test-key' },
    log: {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    },
  } as unknown as TestContext;
};

/** The requests a handler sent: the query (type, action) and the decoded form body. */
export const sent = (ctx: TestContext) =>
  ctx.client.request.mock.calls.map(([config]) => ({
    url: config.url,
    method: config.method,
    query: config.params,
    form: Object.fromEntries(new URLSearchParams(config.data as string)),
  }));

/** Parses the input with the action's schema, as the executor does, then runs the handler. */
export const runAction = async (
  name: string,
  ctx: ActionContext,
  input: Record<string, unknown> = {}
): Promise<Record<string, unknown>> => {
  const action = PaloAltoNgfw.actions[name];
  if (!action) throw new Error(`unknown action ${name}`);
  const parsed = action.input.parse(input);
  return (await action.handler(ctx, parsed)) as Record<string, unknown>;
};

/** Checks schema acceptance: each case is [input, accepted]. */
export const expectInputs = (name: string, cases: Array<[Record<string, unknown>, boolean]>) => {
  const schema = PaloAltoNgfw.actions[name].input;
  for (const [input, accepted] of cases) {
    expect({ input, accepted: schema.safeParse(input).success }).toEqual({
      input,
      accepted,
    });
  }
};
