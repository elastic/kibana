/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';

export const KEYCLOAK_URL = 'https://keycloak.example.com';
export const REALM_URL = `${KEYCLOAK_URL}/admin/realms/kbn-test`;

/** The answers below are the ones of a Keycloak 26.8.4 server. */
export const USER_ID = '1ea40714-cf80-442c-a67d-f8afb3b35de8';
export const SESSION_ID = 'rvx9sgZd4NiM1PjG2YZFoecq';
export const CREDENTIAL_ID = '65f9c099-c589-4de2-8679-880a0d5d0a3d';

export const BRIEF_USER = {
  id: USER_ID,
  username: 'alice',
  firstName: 'Alice',
  lastName: 'Martin',
  email: 'alice@example.com',
  emailVerified: true,
  enabled: true,
  createdTimestamp: 1798404268939,
  access: { manage: false },
};

export const USER = {
  ...BRIEF_USER,
  totp: false,
  disableableCredentialTypes: [],
  requiredActions: [],
  notBefore: 0,
  access: {
    manageGroupMembership: false,
    delegate: false,
    resetPassword: false,
    view: true,
    mapRoles: false,
    impersonate: false,
    manage: false,
  },
};

export const GROUP = {
  id: '2bff315f-c278-4fa6-b45f-035d8a2e0981',
  name: 'finance',
  path: '/finance',
  subGroups: [],
};

export const SESSION = {
  id: SESSION_ID,
  username: 'alice',
  userId: USER_ID,
  ipAddress: '172.22.0.1',
  start: 1798404372000,
  lastAccess: 1798404372000,
  rememberMe: false,
  clients: { '464c7f72-9ab3-4a87-973f-a8b9e50cec6b': 'demo-app' },
  transientUser: false,
};

export const CREDENTIAL = {
  id: CREDENTIAL_ID,
  type: 'otp',
  userLabel: 'phone',
  createdDate: 1798404404050,
  credentialData: '{"subType":"totp","digits":6,"counter":0,"period":30,"algorithm":"HmacSHA1"}',
};

export const EVENT = {
  id: 'ead3e93b-3e25-4003-bed3-527007364d25',
  time: 1798404403773,
  type: 'LOGIN_ERROR',
  realmId: 'bd7c17f6-725a-4c9f-8984-8bc318bf8a68',
  clientId: 'demo-app',
  ipAddress: '172.22.0.1',
  error: 'user_not_found',
  details: {
    auth_method: 'openid-connect',
    grant_type: 'password',
    client_auth_method: 'client-secret',
    username: 'ghost',
  },
};

/** The answer to a read. */
export const answer = (data: unknown) => ({ status: 200, data });

/** The answer to a change: no body. */
export const NO_CONTENT = { status: 204, data: '' };

/** An axios-shaped rejection, as a handler receives it. */
export const httpError = (status: number, data?: unknown) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });

export const mockCtx = (request: jest.Mock, config: Record<string, unknown> = {}): ActionContext =>
  ({
    client: { request },
    config: { url: KEYCLOAK_URL, realm: 'kbn-test', ...config },
  }) as unknown as ActionContext;
