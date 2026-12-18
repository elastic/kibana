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

/**
 * Namespace declarations on the device's reply elements. Only the prefixes matter to the reader,
 * which reads `xnm:error` and `xnm:warning` by name, so these carry placeholder URNs rather than
 * the device's own namespace addresses.
 */
const NAMESPACES = 'xmlns:xnm="urn:test:xnm" xmlns:junos="urn:test:junos"';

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

/** Wraps a payload the way the device does: a multipart envelope with per-part headers. */
export const multipart = (payload: string, contentType = 'application/xml; charset=utf-8') =>
  `--${BOUNDARY}\r\nContent-Type: ${contentType}\r\n\r\n${payload}\r\n--${BOUNDARY}--\r\n`;

export const xmlReply = (payload: string) => ({ status: 200, data: multipart(payload) });

/** A load-configuration reply announces text/plain and carries XML. */
export const textPlainXmlReply = (payload: string) => ({
  status: 200,
  data: multipart(payload, 'text/plain; charset=utf-8'),
});

export const jsonReply = (data: unknown) => ({
  status: 200,
  data: multipart(JSON.stringify(data), 'application/json; charset=utf-8'),
});

export const LOAD_SUCCESS = `<load-configuration-results ${NAMESPACES}><load-success/></load-configuration-results>`;

export const ROLLBACK_SUCCESS = `<rollback-config-results ${NAMESPACES}><load-success/></rollback-config-results>`;

/** A successful commit on a shared device carries a warning from somebody else's policy ordering. */
export const COMMIT_SUCCESS = `<commit-results ${NAMESPACES}><xnm:warning><source-daemon>none</source-daemon><message>Policy 'default-permit' is placed below policies that use dynamic-applications</message></xnm:warning><routing-engine junos:style="normal"><name>re0</name><commit-success/><commit-revision-information><new-db-revision>re0-1797414811-137</new-db-revision></commit-revision-information></routing-engine></commit-results>`;

export const COMMIT_CHECK_SUCCESS = `<commit-results ${NAMESPACES}><routing-engine><name>re0</name><commit-check-success/></routing-engine></commit-results>`;

/** The device answers a refused request with HTTP 200 and this element. */
export const xnmError = (token: string, message: string) =>
  `<rpc-reply ${NAMESPACES}><xnm:error><token>${token}</token><message>${message}</message></xnm:error></rpc-reply>`;

/** An axios-shaped rejection, exactly as the executor hands it to a handler. */
export const httpError = (status: number, data: unknown = '') =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    status,
    response: { status, data, headers: {} },
  });

/** The configuration JSON shape: name keys, direct leaf values, `@` metadata. */
export const addressBookJson = (opts?: {
  addresses?: Array<{ name: string; 'ip-prefix': string }>;
  sets?: Array<{ name: string; address?: Array<{ name: string }> }>;
}) => ({
  configuration: {
    '@': { 'junos:commit-user': 'srx-automation' },
    security: {
      'address-book': [
        {
          name: 'global',
          address: opts?.addresses ?? [{ name: 'SOAR-SEED', 'ip-prefix': '198.51.100.254/32' }],
          'address-set': opts?.sets ?? [
            { name: 'SOAR-CONTAINMENT', address: [{ name: 'SOAR-SEED' }] },
          ],
        },
      ],
    },
  },
});

/** The configuration JSON shape of an applications read, which lists both kinds of entry. */
export const applicationsJson = (applications: string[], sets: string[] = []) => ({
  configuration: {
    applications: {
      application: applications.map((name) => ({ name, protocol: 'tcp' })),
      'application-set': sets.map((name) => ({ name })),
    },
  },
});

/** The configuration JSON shape of a policy read, with scalar arrays inside the match. */
export const policiesJson = (
  policies: Array<Record<string, unknown>>,
  zones: { from: string; to: string } = { from: 'trust', to: 'untrust' }
) => ({
  configuration: {
    security: {
      policies: {
        policy: [{ 'from-zone-name': zones.from, 'to-zone-name': zones.to, policy: policies }],
      },
    },
  },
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

/** The request configs the handler sent, in order. */
export const sentRequests = (ctx: TestContext): Array<Record<string, unknown>> =>
  ctx.client.request.mock.calls.map((call) => call[0] as Record<string, unknown>);

/** The request documents the handler sent, in order. */
export const sentBodies = (ctx: TestContext): string[] =>
  sentRequests(ctx).map((request) => String(request.data));
