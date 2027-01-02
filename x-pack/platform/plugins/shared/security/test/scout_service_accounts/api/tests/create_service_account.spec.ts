/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout';
import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import {
  ES_SERVICE_ACCOUNT_NAMESPACE,
  ES_SERVICE_ACCOUNT_TOKEN_NAME,
  SERVICE_ACCOUNT_DESCRIPTION_MAX_LENGTH,
} from '../../../../common/service_accounts';
import {
  deleteServiceAccounts,
  type ServiceAccountPrincipal,
} from '../fixtures/service_account_cleanup';

/**
 * Local only: this suite needs the `service_accounts` custom server config set, and custom config
 * sets are not available on Elastic Cloud.
 */
const LOCAL_ONLY = ['@local-stateful-classic'];

const CREATE_ENDPOINT = 'internal/security/service_account';
/**
 * The endpoint is `access: 'internal'`, and Scout's `apiClient` adds no headers of its own. The
 * origin header is what a real internal caller sends, and what keeps the suite passing should the
 * server config ever stop disabling `server.restrictInternalApis`.
 */
const REQUEST_HEADERS = { 'kbn-xsrf': 'true', 'x-elastic-internal-origin': 'kibana' };

/**
 * How many roles Elasticsearch allows on a user-managed service account, and so the most Kibana
 * sends to it: `ES_SERVICE_ACCOUNT_MAX_ROLES`. UIAM's cap is far lower, so this also shows that
 * the UIAM limit does not leak into this backend.
 */
const ES_MAX_ROLES = 1000;

/**
 * The longest role name Elasticsearch accepts on a user-managed service account, and so the
 * longest Kibana sends to it: `ES_SERVICE_ACCOUNT_ROLE_NAME_MAX_LENGTH`. Elasticsearch has a
 * larger general limit that this API does not use, so only a real cluster shows which one applies.
 */
const ES_MAX_ROLE_NAME_LENGTH = 507;

/** Unique per run, so a failed cleanup cannot make the next run collide. */
const uniqueName = (prefix: string) => `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

/** A sorted copy, for comparing role lists whose order Elasticsearch does not preserve. */
const sorted = (values: string[]) => [...values].sort();

/** Distinct role names, since Kibana drops duplicates before it counts. */
const distinctRoles = (count: number) => Array.from({ length: count }, (_, i) => `role-${i}`);

/** Upper bound on the directory walk below: the route caps a page at 100 accounts. */
const MAX_PAGES = 50;

/**
 * Finds one account in the directory, following the cursor from page to page. The directory is
 * sorted by principal and cluster-wide, so a page proves nothing about whether an account is
 * listed. The walk throws when it ends without a match, so a missing account is a failure.
 */
const findInDirectory = async (
  apiClient: ApiClientFixture,
  headers: Record<string, string>,
  id: string
): Promise<Record<string, unknown>> => {
  let after: string | undefined;

  for (let page = 0; page < MAX_PAGES; page++) {
    const query = after === undefined ? '' : `?after=${encodeURIComponent(after)}`;
    const response = await apiClient.get(`${CREATE_ENDPOINT}${query}`, {
      headers,
      responseType: 'json',
    });

    expect(response.statusCode).toBe(200);
    const { serviceAccounts, nextPage } = response.body as {
      serviceAccounts: Array<Record<string, unknown> & { id: string }>;
      nextPage?: string;
    };
    const account = serviceAccounts.find((entry) => entry.id === id);
    if (account) return account;
    if (nextPage === undefined) break;
    after = nextPage;
  }

  throw new Error(`The service account ${id} is not in the directory.`);
};

apiTest.describe('Create Elasticsearch service accounts', { tag: LOCAL_ONLY }, () => {
  const created: ServiceAccountPrincipal[] = [];

  apiTest.afterAll(async ({ esClient, config }) => {
    await deleteServiceAccounts(esClient, config, created);
  });

  apiTest(
    'creates the account with the requested roles, mints its token, and reports the id, name and roles',
    async ({ apiClient, esClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      const name = uniqueName('relay');
      created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });

      const response = await apiClient.post(CREATE_ENDPOINT, {
        headers: { ...cookieHeader, ...REQUEST_HEADERS },
        responseType: 'json',
        body: { name, roles: ['viewer', 'editor'] },
      });

      expect(response.statusCode).toBe(200);
      // The long-lived credential never leaves the security plugin.
      expect(response.body).toStrictEqual({
        id: `${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
        name,
        roles: ['viewer', 'editor'],
      });

      const account = await esClient.transport.request<Record<string, { roles: string[] }>>({
        method: 'GET',
        path: `/_security/service/${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
      });
      const { roles, ...rest } = account[`${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`];
      expect(rest).toMatchObject({ type: 'user_managed', enabled: true });
      // Elasticsearch does not keep the roles in the order they were sent.
      expect(sorted(roles)).toStrictEqual(['editor', 'viewer']);

      const credentials = await esClient.transport.request<{ tokens: Record<string, unknown> }>({
        method: 'GET',
        path: `/_security/service/${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}/credential`,
      });
      expect(Object.keys(credentials.tokens)).toContain(ES_SERVICE_ACCOUNT_TOKEN_NAME);
    }
  );

  // Every account is created with explicit roles. There is no "same as me" default: copying the
  // creator's roles is the borrowed identity that service accounts exist to replace.
  apiTest('refuses a request that names no roles', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
    const name = uniqueName('no-roles');
    created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });
    const headers = { ...cookieHeader, ...REQUEST_HEADERS };

    for (const body of [{ name }, { name, roles: [] }]) {
      const response = await apiClient.post(CREATE_ENDPOINT, {
        headers,
        responseType: 'json',
        body,
      });

      expect(response.statusCode, `${JSON.stringify(body)} should be rejected`).toBe(400);
    }
  });

  apiTest(
    `creates an account with ${ES_MAX_ROLES} roles, the most Elasticsearch allows`,
    async ({ apiClient, esClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      const name = uniqueName('max-roles');
      created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });
      const roles = distinctRoles(ES_MAX_ROLES);

      const response = await apiClient.post(CREATE_ENDPOINT, {
        headers: { ...cookieHeader, ...REQUEST_HEADERS },
        responseType: 'json',
        body: { name, roles },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toMatchObject({
        id: `${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
        name,
        roles,
      });

      // Elasticsearch itself has to accept that many, not just Kibana's validation.
      const account = await esClient.transport.request<Record<string, { roles: string[] }>>({
        method: 'GET',
        path: `/_security/service/${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
      });
      expect(sorted(account[`${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`].roles)).toStrictEqual(
        sorted(roles)
      );
    }
  );

  apiTest(
    `refuses more than ${ES_MAX_ROLES} roles without writing anything`,
    async ({ apiClient, esClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      // Registered up front even though the request is expected to fail: if the limit ever
      // regresses, the account it creates has to be cleaned up like any other.
      const name = uniqueName('too-many-roles');
      created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });

      const response = await apiClient.post(CREATE_ENDPOINT, {
        headers: { ...cookieHeader, ...REQUEST_HEADERS },
        responseType: 'json',
        body: { name, roles: distinctRoles(ES_MAX_ROLES + 1) },
      });

      expect(response.statusCode).toBe(400);
      expect(response.body.message).toContain('roles');

      const account = await esClient.transport.request<Record<string, unknown>>({
        method: 'GET',
        path: `/_security/service/${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
      });
      expect(account).toStrictEqual({});
    }
  );

  apiTest(
    `creates an account with a ${ES_MAX_ROLE_NAME_LENGTH}-character role name, the longest Elasticsearch allows`,
    async ({ apiClient, esClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      const name = uniqueName('max-role-name');
      created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });
      const roles = ['a'.repeat(ES_MAX_ROLE_NAME_LENGTH)];

      const response = await apiClient.post(CREATE_ENDPOINT, {
        headers: { ...cookieHeader, ...REQUEST_HEADERS },
        responseType: 'json',
        body: { name, roles },
      });

      expect(response.statusCode).toBe(200);

      const account = await esClient.transport.request<Record<string, { roles: string[] }>>({
        method: 'GET',
        path: `/_security/service/${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
      });
      expect(account[`${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`].roles).toStrictEqual(roles);
    }
  );

  apiTest(
    `refuses a role name longer than ${ES_MAX_ROLE_NAME_LENGTH} characters without writing anything`,
    async ({ apiClient, esClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      // Registered up front even though the request is expected to fail: if the limit ever
      // regresses, the account it creates has to be cleaned up like any other.
      const name = uniqueName('long-role-name');
      created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });

      const response = await apiClient.post(CREATE_ENDPOINT, {
        headers: { ...cookieHeader, ...REQUEST_HEADERS },
        responseType: 'json',
        body: { name, roles: ['a'.repeat(ES_MAX_ROLE_NAME_LENGTH + 1)] },
      });

      expect(response.statusCode).toBe(400);
      expect(response.body.message).toContain('roles');

      const account = await esClient.transport.request<Record<string, unknown>>({
        method: 'GET',
        path: `/_security/service/${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
      });
      expect(account).toStrictEqual({});
    }
  );

  apiTest('refuses a name that is already taken', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
    const name = uniqueName('duplicate');
    created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });
    const headers = { ...cookieHeader, ...REQUEST_HEADERS };

    const first = await apiClient.post(CREATE_ENDPOINT, {
      headers,
      responseType: 'json',
      body: { name, roles: ['viewer'] },
    });
    expect(first.statusCode).toBe(200);

    // Elasticsearch's PUT would silently replace the account's roles, so Kibana refuses first.
    const second = await apiClient.post(CREATE_ENDPOINT, {
      headers,
      responseType: 'json',
      body: { name, roles: ['editor'] },
    });
    expect(second.statusCode).toBe(409);
  });

  apiTest(
    'stores a trimmed description with the account and reports it',
    async ({ apiClient, esClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      const name = uniqueName('described');
      created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });

      const response = await apiClient.post(CREATE_ENDPOINT, {
        headers: { ...cookieHeader, ...REQUEST_HEADERS },
        responseType: 'json',
        body: { name, roles: ['viewer'], description: '  Relays the nightshift alerts.\n' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toStrictEqual({
        id: `${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
        name,
        roles: ['viewer'],
        description: 'Relays the nightshift alerts.',
      });

      const account = await esClient.transport.request<Record<string, { description?: string }>>({
        method: 'GET',
        path: `/_security/service/${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
      });
      expect(account[`${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`].description).toBe(
        'Relays the nightshift alerts.'
      );
    }
  );

  apiTest(
    'creates the account without a description when the one sent is blank',
    async ({ apiClient, esClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      const name = uniqueName('blank-description');
      created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });

      const response = await apiClient.post(CREATE_ENDPOINT, {
        headers: { ...cookieHeader, ...REQUEST_HEADERS },
        responseType: 'json',
        body: { name, roles: ['viewer'], description: '   ' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toStrictEqual({
        id: `${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
        name,
        roles: ['viewer'],
      });

      const account = await esClient.transport.request<Record<string, { description?: string }>>({
        method: 'GET',
        path: `/_security/service/${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
      });
      expect(account[`${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`].description).toBeUndefined();
    }
  );

  apiTest(
    'stores trimmed initials and a color with the account and reports them',
    async ({ apiClient, esClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      const name = uniqueName('avatar');
      created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });

      const response = await apiClient.post(CREATE_ENDPOINT, {
        headers: { ...cookieHeader, ...REQUEST_HEADERS },
        responseType: 'json',
        body: { name, roles: ['viewer'], initials: ' AZ\n', color: '#1a2b3c' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toStrictEqual({
        id: `${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
        name,
        roles: ['viewer'],
        initials: 'AZ',
        color: '#1a2b3c',
      });

      const account = await esClient.transport.request<
        Record<string, { initials?: string; color?: string }>
      >({
        method: 'GET',
        path: `/_security/service/${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
      });
      const { initials, color } = account[`${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`];
      expect({ initials, color }).toStrictEqual({ initials: 'AZ', color: '#1a2b3c' });
    }
  );

  apiTest(
    'stores an emoji as initials and a three digit color',
    async ({ apiClient, esClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      const name = uniqueName('avatar-emoji');
      created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });

      const response = await apiClient.post(CREATE_ENDPOINT, {
        headers: { ...cookieHeader, ...REQUEST_HEADERS },
        responseType: 'json',
        body: { name, roles: ['viewer'], initials: '🙂', color: '#ABC' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toMatchObject({ initials: '🙂', color: '#ABC' });

      const account = await esClient.transport.request<
        Record<string, { initials?: string; color?: string }>
      >({
        method: 'GET',
        path: `/_security/service/${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
      });
      const { initials, color } = account[`${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`];
      expect({ initials, color }).toStrictEqual({ initials: '🙂', color: '#ABC' });
    }
  );

  apiTest(
    'creates the account without initials or a color when none are sent, or the initials are blank',
    async ({ apiClient, esClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      const headers = { ...cookieHeader, ...REQUEST_HEADERS };

      for (const avatar of [{}, { initials: '   ' }]) {
        const name = uniqueName('no-avatar');
        created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });

        const response = await apiClient.post(CREATE_ENDPOINT, {
          headers,
          responseType: 'json',
          body: { name, roles: ['viewer'], ...avatar },
        });

        expect(response.statusCode).toBe(200);
        expect(response.body).toStrictEqual({
          id: `${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
          name,
          roles: ['viewer'],
        });

        const account = await esClient.transport.request<
          Record<string, { initials?: string; color?: string }>
        >({
          method: 'GET',
          path: `/_security/service/${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
        });
        const { initials, color } = account[`${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`];
        expect({ initials, color }).toStrictEqual({ initials: undefined, color: undefined });
      }
    }
  );

  apiTest(
    'accepts blank initials and a blank color, and reports neither',
    async ({ apiClient, esClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      const headers = { ...cookieHeader, ...REQUEST_HEADERS };
      const name = uniqueName('blank-avatar');
      const id = `${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`;
      created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });

      const response = await apiClient.post(CREATE_ENDPOINT, {
        headers,
        responseType: 'json',
        body: { name, roles: ['viewer'], initials: '', color: '' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toStrictEqual({ id, name, roles: ['viewer'] });

      // Neither field is stored, so Elasticsearch has nothing to give back for either.
      const account = await esClient.transport.request<
        Record<string, { initials?: string; color?: string }>
      >({
        method: 'GET',
        path: `/_security/service/${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
      });
      const { initials, color } = account[id];
      expect({ initials, color }).toStrictEqual({ initials: undefined, color: undefined });

      const getResponse = await apiClient.get(`${CREATE_ENDPOINT}/${encodeURIComponent(id)}`, {
        headers,
        responseType: 'json',
      });
      expect(getResponse.statusCode).toBe(200);
      const getKeys = Object.keys(getResponse.body as Record<string, unknown>);
      expect(getKeys).not.toContain('initials');
      expect(getKeys).not.toContain('color');

      const listKeys = Object.keys(await findInDirectory(apiClient, headers, id));
      expect(listKeys).not.toContain('initials');
      expect(listKeys).not.toContain('color');
    }
  );

  apiTest(
    `refuses a description longer than ${SERVICE_ACCOUNT_DESCRIPTION_MAX_LENGTH} characters without writing anything`,
    async ({ apiClient, esClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      // Registered up front even though the request is expected to fail: if the limit ever
      // regresses, the account it creates has to be cleaned up like any other.
      const name = uniqueName('long-description');
      created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });

      const response = await apiClient.post(CREATE_ENDPOINT, {
        headers: { ...cookieHeader, ...REQUEST_HEADERS },
        responseType: 'json',
        body: {
          name,
          roles: ['viewer'],
          description: 'a'.repeat(SERVICE_ACCOUNT_DESCRIPTION_MAX_LENGTH + 1),
        },
      });

      expect(response.statusCode).toBe(400);
      expect(response.body.message).toContain('description');

      const account = await esClient.transport.request<Record<string, unknown>>({
        method: 'GET',
        path: `/_security/service/${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
      });
      expect(account).toStrictEqual({});
    }
  );

  apiTest(
    'rejects a name that could escape the Elasticsearch path',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');

      // All three fail on the same rule: `SERVICE_ACCOUNT_NAME_REGEX` rejects `/` outright, so a
      // bare separator and a name pointing at another namespace are refused alongside traversal.
      for (const name of ['../_cluster/settings', 'elastic/', '/']) {
        const response = await apiClient.post(CREATE_ENDPOINT, {
          headers: { ...cookieHeader, ...REQUEST_HEADERS },
          responseType: 'json',
          body: { name, roles: ['viewer'] },
        });

        // Rejected by Kibana's own validation, before anything reaches Elasticsearch.
        expect(response.statusCode, `name [${name}] should be rejected`).toBe(400);
      }
    }
  );

  // Elasticsearch reports no roles at all for an API-key authentication, whatever the key can
  // actually do, which is one more reason the account's roles come from the request alone.
  //
  // Note the key also has to carry Kibana access: Kibana's privilege check always demands its
  // login action alongside the cluster privilege, so a key scoped to Elasticsearch alone is
  // refused before `manage_security` is even considered.
  apiTest(
    'API-key caller: creates the account with the requested roles',
    async ({ apiClient, esClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole({
        kibana: [{ base: ['all'], feature: {}, spaces: ['*'] }],
        elasticsearch: { cluster: ['manage_security'] },
      });
      const name = uniqueName('from-api-key-scoped');
      created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });

      const response = await apiClient.post(CREATE_ENDPOINT, {
        headers: { ...apiKeyHeader, ...REQUEST_HEADERS },
        responseType: 'json',
        body: { name, roles: ['viewer'] },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toStrictEqual({
        id: `${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
        name,
        roles: ['viewer'],
      });

      const account = await esClient.transport.request<Record<string, unknown>>({
        method: 'GET',
        path: `/_security/service/${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`,
      });
      // Exactly what was asked for. The key is owned by an admin, so anything wider here would
      // mean Kibana fell back to the owner's privileges.
      expect(account[`${ES_SERVICE_ACCOUNT_NAMESPACE}/${name}`]).toMatchObject({
        roles: ['viewer'],
      });
    }
  );

  apiTest(
    'API-key caller: refuses a key without `manage_security`',
    async ({ apiClient, requestAuth }) => {
      // Kibana access is granted, so the refusal below is attributable to the missing
      // `manage_security` cluster privilege rather than to the key having no Kibana access.
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole({
        kibana: [{ base: ['all'], feature: {}, spaces: ['*'] }],
        elasticsearch: { cluster: ['read_security'] },
      });

      // Registered up front even though the request is expected to fail: if the authorization
      // check ever regresses, the account it creates has to be cleaned up like any other.
      const name = uniqueName('unauthorized-key');
      created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });

      const response = await apiClient.post(CREATE_ENDPOINT, {
        headers: { ...apiKeyHeader, ...REQUEST_HEADERS },
        responseType: 'json',
        body: { name, roles: ['viewer'] },
      });

      expect(response.statusCode).toBe(403);
    }
  );

  apiTest('refuses a caller without `manage_security`', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
    const name = uniqueName('unauthorized');
    created.push({ namespace: ES_SERVICE_ACCOUNT_NAMESPACE, name });

    const response = await apiClient.post(CREATE_ENDPOINT, {
      headers: { ...cookieHeader, ...REQUEST_HEADERS },
      responseType: 'json',
      body: { name, roles: ['viewer'] },
    });

    expect(response.statusCode).toBe(403);
  });
});
