/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AxiosError, AxiosHeaders } from 'axios';
import type { AxiosRequestConfig, AxiosResponse } from 'axios';
import type { ActionContext } from '../../connector_spec';

export const API = 'https://api.connect.withsecure.com';
export const ORGANIZATION_ID = '2fd54218-1db0-49b8-b4ad-6a2fd54218b9';
export const DEVICE_ID = 'ec8a0100-d313-4896-b3cb-02188e060bf3';
export const INCIDENT_ID = '2c902c73-e2a6-40fd-9532-257ee102e1c1';

// The answers below come from the examples of the WithSecure Elements API specification:
// https://connect.withsecure.com/specs/elements/rendered/api-spec.yaml

/** The answer to an accepted device operation. The identifier is a text, as in the schema. */
export const OPERATION_ACCEPTED = {
  multistatus: [{ target: DEVICE_ID, status: 202, operationId: '7243413413490181' }],
  transactionId: '0000-abcdef-1234',
};

/** The answer to a refused device operation: the HTTP status is 207, as for an accepted one. */
export const OPERATION_REFUSED = {
  multistatus: [
    {
      target: DEVICE_ID,
      status: 400,
      details: 'Requested device is in invalid state. State: inactive',
    },
  ],
  transactionId: '0000-abcdef-1234',
};

export const INCIDENT_UPDATED = {
  multistatus: [{ target: INCIDENT_ID, status: 204 }],
  transactionId: '0000-d1467e4907a54c87',
};

export const INCIDENT_NOT_FOUND = {
  multistatus: [{ target: INCIDENT_ID, status: 404, details: 'Incident ID not found' }],
  transactionId: '0000-d1467e4907a54c90',
};

export const COMMENT_ADDED = {
  items: [{ incidentId: INCIDENT_ID, comment: 'example comment' }],
};

export const UNAUTHORIZED = {
  message: 'Unauthorized.',
  code: 401000,
  transactionId: '0000-someTransactionId',
};

/** An axios-shaped error with the status and body on error.response, as the executor sees it. */
export const httpError = (status: number, data?: unknown): AxiosError => {
  const config = { headers: new AxiosHeaders() } as AxiosRequestConfig;
  const response = {
    status,
    statusText: String(status),
    data,
    headers: {},
    config,
  } as AxiosResponse;
  return new AxiosError(
    `Request failed with status code ${status}`,
    String(status),
    config as never,
    {},
    response
  );
};

/**
 * A ctx whose client records each request in `calls` and answers it with `respond`, or rejects it
 * when `respond` throws.
 */
export const makeCtx = (respond: () => unknown = () => ({})) => {
  const calls: AxiosRequestConfig[] = [];
  const request = async (config: AxiosRequestConfig) => {
    calls.push(config);
    return { data: respond() };
  };
  return { ctx: { client: { request } } as unknown as ActionContext, calls };
};

/** Calls an action's handler after parsing its input the way the executor does. */
export const run = async (
  actions: Record<string, { input: unknown; handler: unknown }>,
  name: string,
  ctx: ActionContext,
  input: Record<string, unknown>
) => {
  const action = actions[name] as {
    input: { parse: (value: unknown) => unknown };
    handler: (context: ActionContext, value: unknown) => Promise<unknown>;
  };
  return action.handler(ctx, action.input.parse(input));
};
