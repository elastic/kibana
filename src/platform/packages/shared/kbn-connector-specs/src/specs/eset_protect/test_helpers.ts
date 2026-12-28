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

export const DEVICES_API = 'https://eu.device-management.eset.systems';
export const AUTOMATION_API = 'https://eu.automation.eset.systems';
export const APPLICATION_CONTROL_API = 'https://eu.application-control.eset.systems';
export const INCIDENTS_API = 'https://eu.incident-management.eset.systems';
export const TOKEN_URL = 'https://eu.business-account.iam.eset.systems/oauth/token';

export const DEVICE_UUID = '123e4567-e89b-12d3-a456-426614174000';
export const GROUP_UUID = '00000000-0000-0000-7001-000000000001';
export const TASK_UUID = '6b1f0c9e-3d57-4f0a-9a53-0c5a4f0d2b11';
export const EXECUTABLE_UUID = '9c7a2f64-51de-4c39-8b0e-2f7d1b6a3e55';
export const INCIDENT_UUID = 'c2d6e0a8-7b43-4e19-a5f2-81c4b9d7063e';
export const RESPONSE_ID = '11111111-2222-3333-4444-555555555555';
export const REQUEST_ID = '22222222-3333-4444-5555-666666666666';
export const EXPIRE_TIME = '2026-12-28T12:00:00Z';

// Both hashes come from the examples of https://help.eset.com/eset_connect/en-US/automation.html
export const SHA1 = 'c3499c2729730a7f807efb8676a92dcb6f8a3f8f';
export const SHA256 = '50d858e0985ecc7f60418aaf0cc5ab587f42c2570a884095a9e8ccacd0f6545c';

// The answers below follow the schemas of the ESET Connect specifications, which have no example:
// https://eu.esetconnect.eset.systems/swagger/api/device-management.json, and the same address for
// automation, application-control and incident-management.

export const DEVICE = {
  uuid: DEVICE_UUID,
  displayName: 'desktop-abc123',
  systemHostname: 'DESKTOP-ABC123',
  primaryLocalIpAddress: '192.168.1.10',
  lastSyncTime: '2026-12-27T08:15:00Z',
  operatingSystem: { displayName: 'Microsoft Windows 11 Pro' },
  functionalityStatus: 'DEVICE_FUNCTIONALITY_STATUS_OK',
};

export const TASK_CREATED = {
  task: { uuid: TASK_UUID, displayName: 'Elastic: isolate devices' },
};

export const HASH_BLOCKED = {
  executable: {
    uuid: EXECUTABLE_UUID,
    hash: { sha1: SHA1 },
    blockingScopes: [{ deviceUuid: DEVICE_UUID }],
  },
};

export const HASH_BLOCKED_ON_GROUP = {
  executable: {
    uuid: EXECUTABLE_UUID,
    hash: { sha256: SHA256 },
    blockingScopes: [{ deviceGroupUuid: GROUP_UUID }],
  },
};

/** The page of a proxy or a portal that answers HTTP 200 in place of ESET. */
export const SIGN_IN_PAGE = '<html><title>Sign in</title></html>';

/** An axios-shaped error with the status, body and headers on error.response. */
export const httpError = (
  status: number,
  data?: unknown,
  headers: Record<string, string> = {}
): AxiosError => {
  const config = { headers: new AxiosHeaders() } as AxiosRequestConfig;
  const response = {
    status,
    statusText: String(status),
    data,
    headers,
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

/** The answer that ESET gives when the result is not ready after 30 seconds. */
export const PENDING_RESPONSE = {
  status: 202,
  data: '',
  headers: { 'response-id': RESPONSE_ID, 'request-id': REQUEST_ID },
};

interface MockOptions {
  region?: string;
  tokenUrl?: string;
}

/**
 * A ctx whose client records each request in `calls` and answers it with the response of
 * `respond`, or rejects it when `respond` throws.
 */
export const makeRawCtx = (
  respond: () => { status: number; data: unknown; headers: Record<string, string> },
  { region = 'eu', tokenUrl = TOKEN_URL }: MockOptions = {}
) => {
  const calls: AxiosRequestConfig[] = [];
  const request = async (config: AxiosRequestConfig) => {
    calls.push(config);
    return respond();
  };
  const ctx = {
    client: { request },
    config: { region },
    secrets: { authType: 'oauth_password', tokenUrl },
  } as unknown as ActionContext;
  return { ctx, calls };
};

/** A ctx whose client answers HTTP 200 with the body that `respond` returns. */
export const makeCtx = (respond: () => unknown = () => ({}), options?: MockOptions) =>
  makeRawCtx(() => ({ status: 200, data: respond(), headers: {} }), options);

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
