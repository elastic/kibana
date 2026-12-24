/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture, ApiServicesFixture } from '@kbn/scout';
import { apiTest, getPlaywrightTagsFor } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

const SECRET_PROVIDERS_PATH = 'internal/workflows/secret_providers';
const INTERNAL_HEADERS = { 'kbn-xsrf': 'scout', 'x-elastic-internal-origin': 'kibana' };
const HEADERS = { ...INTERNAL_HEADERS, 'elastic-api-version': '1' };
const DEFAULT_SPACE = 'default';
// Unique to this run, so that leftovers of an interrupted run never collide with it.
const RUN_ID = Math.random().toString(36).slice(2, 8);
/** A provider id or a space id unique to this run. */
const unique = (name: string) => `${name}-${RUN_ID}`;
// Unique to this run, so that finding one in a response can only mean this run's credentials leaked.
const ACCESS_KEY_ID = `AKIA${RUN_ID.toUpperCase()}EXAMPLE`;
const SECRET_ACCESS_KEY = `scout-secret-access-key-${RUN_ID}`;
const NEW_SECRET_ACCESS_KEY = `scout-rotated-access-key-${RUN_ID}`;

type ProviderBody = Record<string, unknown>;

/** A valid body to create an AWS SSM provider. */
const awsProvider = (overrides: ProviderBody = {}): ProviderBody => ({
  name: 'AWS Production',
  type: 'aws_ssm',
  authType: 'aws_credentials',
  config: { region: 'eu-west-1' },
  credentials: { accessKeyId: ACCESS_KEY_ID, secretAccessKey: SECRET_ACCESS_KEY },
  ...overrides,
});

/** A role with these Workflows privileges, in these spaces, and nothing else. */
const workflowsRole = (privileges: readonly string[], spaces: readonly string[] = ['*']) => ({
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { workflowsManagement: [...privileges] }, spaces: [...spaces] }],
});

/** The providers this suite may have created, so that teardown deletes only those. */
const createdProviders = new Set<{ spaceId: string; id: string }>();

/** The spaces this suite may have created, so that teardown deletes only those. */
const createdSpaces = new Set<string>();

/**
 * Creates a space unique to this run. Only the tests that need a second space create one, so
 * that a failure here does not stop the others.
 */
const createSpace = async ({
  apiServices,
  name,
}: {
  apiServices: ApiServicesFixture;
  name: string;
}): Promise<string> => {
  const id = unique(name);
  createdSpaces.add(id);
  await apiServices.spaces.create({ id });
  return id;
};

/** Calls the secret provider routes of one space with the cookie of one user. */
const providerRoutes = (
  apiClient: ApiClientFixture,
  {
    cookieHeader,
    spaceId = DEFAULT_SPACE,
  }: { cookieHeader: Record<string, string>; spaceId?: string }
) => {
  const headers = { ...HEADERS, ...cookieHeader };
  const path = `s/${spaceId}/${SECRET_PROVIDERS_PATH}`;
  return {
    list: () => apiClient.get(path, { headers, responseType: 'json' }),
    create: async (body: ProviderBody) => {
      const response = await apiClient.post(path, { headers, body, responseType: 'json' });
      // The id may be chosen by the server, so a provider is tracked once it is known.
      if (response.statusCode === 201) {
        createdProviders.add({ spaceId, id: response.body.id });
      }
      return response;
    },
    update: (id: string, body: ProviderBody) =>
      apiClient.patch(`${path}/${id}`, { headers, body, responseType: 'json' }),
    test: (id: string) => apiClient.post(`${path}/${id}/_test`, { headers, responseType: 'json' }),
    remove: (id: string) => apiClient.delete(`${path}/${id}`, { headers, responseType: 'json' }),
  };
};

/** The ids of the providers in a successful list response. */
const idsIn = (response: { statusCode: number; body: { providers: Array<{ id: string }> } }) => {
  expect(response).toHaveStatusCode(200);
  return response.body.providers.map(({ id }) => id);
};

/** The user profile id of the user signed in with this cookie. */
const profileIdOf = async ({
  apiClient,
  cookieHeader,
}: {
  apiClient: ApiClientFixture;
  cookieHeader: Record<string, string>;
}): Promise<string> => {
  const me = await apiClient.get('internal/security/me', {
    headers: { ...INTERNAL_HEADERS, ...cookieHeader },
    responseType: 'json',
  });
  expect(me).toHaveStatusCode(200);
  expect(typeof me.body.profile_uid).toBe('string');
  return me.body.profile_uid;
};

// The test of a provider calls its secret manager, which this suite never does: a provider that
// does not exist answers 404 once the user is allowed, before any request leaves Kibana.
const FORBIDDEN = { list: 403, create: 403, update: 403, testMissing: 403, remove: 403 };
const ALLOWED = { list: 200, create: 201, update: 200, testMissing: 404, remove: 204 };

const USERS = [
  {
    title: 'a user who can only read workflows can neither list nor change secret providers',
    privileges: ['read'],
    statuses: FORBIDDEN,
  },
  {
    title:
      'a user who can create and update workflows can neither list nor change secret providers',
    privileges: ['minimal_read', 'workflow_create', 'workflow_update'],
    statuses: FORBIDDEN,
  },
  {
    title: 'a user who can only manage secrets lists and changes secret providers',
    privileges: ['minimal_read', 'workflow_secret_manage'],
    statuses: ALLOWED,
  },
  {
    title: 'a user with all Workflows privileges lists and changes secret providers',
    privileges: ['all'],
    statuses: ALLOWED,
  },
] as const;

// Local only: Elastic Cloud deployments do not boot with the `secrets` config set.
const LOCAL_STATEFUL_CLASSIC = getPlaywrightTagsFor('stateful', 'classic', 'local');

apiTest.describe('Workflow secret provider routes', { tag: LOCAL_STATEFUL_CLASSIC }, () => {
  apiTest.afterAll(async ({ apiClient, apiServices, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
    const failures: string[] = [];
    for (const { spaceId, id } of createdProviders) {
      try {
        const { statusCode } = await providerRoutes(apiClient, { cookieHeader, spaceId }).remove(
          id
        );
        // Providers that a test already deleted answer 404, which is fine here.
        if (statusCode !== 204 && statusCode !== 404) {
          failures.push(`${spaceId}/${id}: ${statusCode}`);
        }
      } catch (error) {
        failures.push(`${spaceId}/${id}: ${String(error)}`);
      }
    }
    for (const id of createdSpaces) {
      try {
        await apiServices.spaces.delete(id);
      } catch (error) {
        failures.push(`space ${id}: ${String(error)}`);
      }
    }
    // Checked last, so that one failed deletion does not keep the others from running.
    expect(failures).toStrictEqual([]);
  });

  USERS.forEach(({ title, privileges, statuses }, index) => {
    apiTest(title, async ({ apiClient, samlAuth }) => {
      const existing = unique(`user-${index}-existing`);
      const admin = await samlAuth.asInteractiveUser('admin');
      expect(
        await providerRoutes(apiClient, admin).create(awsProvider({ id: existing }))
      ).toHaveStatusCode(201);
      // A worker has one custom role, so each test signs in with its own right before using it.
      const { cookieHeader } = await samlAuth.asInteractiveUser(workflowsRole(privileges));
      const providers = providerRoutes(apiClient, { cookieHeader });

      const listed = await providers.list();
      expect(listed).toHaveStatusCode(statuses.list);
      // A role that may list must also see the provider seeded above.
      expect(listed.statusCode === 200 && idsIn(listed).includes(existing)).toBe(
        statuses.list === 200
      );
      expect(
        await providers.create(awsProvider({ id: unique(`user-${index}-new`) }))
      ).toHaveStatusCode(statuses.create);
      expect(await providers.update(existing, { description: 'Changed' })).toHaveStatusCode(
        statuses.update
      );
      expect(await providers.test(unique(`user-${index}-missing`))).toHaveStatusCode(
        statuses.testMissing
      );
      expect(await providers.remove(existing)).toHaveStatusCode(statuses.remove);
    });
  });

  apiTest(
    'a user who manages secrets in one space cannot list or change secret providers in another',
    async ({ apiClient, apiServices, samlAuth }) => {
      const spaceId = await createSpace({ apiServices, name: 'providers-role-space' });
      const existing = unique('other-space-existing');
      const adminRoutes = providerRoutes(apiClient, await samlAuth.asInteractiveUser('admin'));
      expect(
        await adminRoutes.create(awsProvider({ id: existing, description: 'Seeded by an admin' }))
      ).toHaveStatusCode(201);
      const { cookieHeader } = await samlAuth.asInteractiveUser(
        workflowsRole(['minimal_read', 'workflow_secret_manage'], [spaceId])
      );
      const ownSpace = providerRoutes(apiClient, { cookieHeader, spaceId });
      const otherSpace = providerRoutes(apiClient, { cookieHeader });
      const id = unique('one-space-provider');

      expect(await ownSpace.create(awsProvider({ id }))).toHaveStatusCode(201);
      expect(await otherSpace.list()).toHaveStatusCode(403);
      expect(await otherSpace.create(awsProvider({ id }))).toHaveStatusCode(403);
      expect(await otherSpace.update(existing, { description: 'Changed' })).toHaveStatusCode(403);
      expect(await otherSpace.test(existing)).toHaveStatusCode(403);
      expect(await otherSpace.remove(existing)).toHaveStatusCode(403);

      // The refused writes changed nothing.
      const listed = await adminRoutes.list();
      expect(idsIn(listed)).not.toContain(id);
      const seeded = listed.body.providers.find(
        (provider: { id: string }) => provider.id === existing
      );
      expect(seeded).toMatchObject({ id: existing, description: 'Seeded by an admin' });
    }
  );

  apiTest(
    'keeps a secret provider in the space it was created in',
    async ({ apiClient, apiServices, samlAuth }) => {
      const spaceId = await createSpace({ apiServices, name: 'providers-bound-space' });
      const { cookieHeader } = await samlAuth.asInteractiveUser(workflowsRole(['all']));
      const ownSpace = providerRoutes(apiClient, { cookieHeader, spaceId });
      const otherSpace = providerRoutes(apiClient, { cookieHeader });
      const id = unique('space-bound-provider');

      expect(await ownSpace.create(awsProvider({ id }))).toHaveStatusCode(201);

      expect(idsIn(await ownSpace.list())).toContain(id);
      expect(idsIn(await otherSpace.list())).not.toContain(id);
      expect(await otherSpace.update(id, { name: 'Taken over' })).toHaveStatusCode(404);
      expect(await otherSpace.test(id)).toHaveStatusCode(404);
      expect(await otherSpace.remove(id)).toHaveStatusCode(404);
      expect(await ownSpace.update(id, { name: 'AWS Prod' })).toHaveStatusCode(200);
      expect(await ownSpace.remove(id)).toHaveStatusCode(204);
    }
  );

  apiTest(
    'refuses to list or create secret providers in a space that does not exist',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(workflowsRole(['all']));
      const missingSpace = providerRoutes(apiClient, {
        cookieHeader,
        spaceId: unique('missing-space'),
      });

      expect(await missingSpace.list()).toHaveStatusCode(404);
      expect(await missingSpace.create(awsProvider())).toHaveStatusCode(404);
    }
  );

  apiTest(
    'never returns the credentials, records the profile of who created and updated a provider, saves an update and deletes it',
    async ({ apiClient, samlAuth }) => {
      // A worker has one custom role, so the second user has a built-in one.
      const creator = await samlAuth.asInteractiveUser(workflowsRole(['all']));
      const updater = await samlAuth.asInteractiveUser('admin');
      const creatorId = await profileIdOf({ apiClient, cookieHeader: creator.cookieHeader });
      const updaterId = await profileIdOf({ apiClient, cookieHeader: updater.cookieHeader });
      expect(creatorId).not.toBe(updaterId);
      const providers = providerRoutes(apiClient, creator);
      const id = unique('lifecycle-provider');

      const created = await providers.create(
        awsProvider({ id, description: 'The production account' })
      );
      expect(created).toHaveStatusCode(201);
      const updated = await providerRoutes(apiClient, updater).update(id, {
        name: 'AWS Prod',
        description: '',
        config: { region: 'us-east-1' },
        credentials: { accessKeyId: ACCESS_KEY_ID, secretAccessKey: NEW_SECRET_ACCESS_KEY },
      });
      expect(updated).toHaveStatusCode(200);
      const listed = await providers.list();
      expect(listed).toHaveStatusCode(200);
      const listedProvider = listed.body.providers.find(
        (provider: { id: string }) => provider.id === id
      );

      expect(created.body).toMatchObject({
        id,
        name: 'AWS Production',
        description: 'The production account',
        type: 'aws_ssm',
        authType: 'aws_credentials',
        config: { region: 'eu-west-1' },
        createdBy: creatorId,
        updatedBy: creatorId,
      });
      // The list reads the stored provider, so it shows that the update was saved.
      for (const provider of [updated.body, listedProvider]) {
        expect(provider).toMatchObject({
          id,
          name: 'AWS Prod',
          type: 'aws_ssm',
          authType: 'aws_credentials',
          config: { region: 'us-east-1' },
          createdBy: creatorId,
          updatedBy: updaterId,
        });
        // An empty description clears it.
        expect(provider.description).toBeUndefined();
      }
      // No response has a credentials field, nor contains a credential anywhere else in its body.
      for (const provider of [created.body, updated.body, listedProvider]) {
        expect(provider.credentials).toBeUndefined();
      }
      for (const body of [created.body, updated.body, listed.body]) {
        const text = JSON.stringify(body);
        expect(text).not.toContain(ACCESS_KEY_ID);
        expect(text).not.toContain(SECRET_ACCESS_KEY);
        expect(text).not.toContain(NEW_SECRET_ACCESS_KEY);
      }

      expect(await providers.remove(id)).toHaveStatusCode(204);
      expect(idsIn(await providers.list())).not.toContain(id);
      expect(await providers.remove(id)).toHaveStatusCode(404);
    }
  );

  apiTest(
    'derives the id of a provider from its name, and a different one for the same name',
    async ({ apiClient, apiServices, samlAuth }) => {
      // A space of its own, so that the ids do not depend on what other tests created.
      const spaceId = await createSpace({ apiServices, name: 'providers-id-space' });
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      const providers = providerRoutes(apiClient, { cookieHeader, spaceId });

      const first = await providers.create(awsProvider({ name: 'AWS Staging' }));
      const second = await providers.create(awsProvider({ name: 'AWS Staging' }));

      expect(first).toHaveStatusCode(201);
      expect(second).toHaveStatusCode(201);
      expect([first.body.id, second.body.id]).toStrictEqual(['aws-staging', 'aws-staging-1']);
    }
  );

  apiTest(
    'reports a broken rule, an id already taken and a missing provider',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(workflowsRole(['all']));
      const providers = providerRoutes(apiClient, { cookieHeader });
      const id = unique('taken-provider');
      const missing = unique('missing-provider');

      expect(await providers.create(awsProvider({ id }))).toHaveStatusCode(201);
      expect(await providers.create(awsProvider({ id }))).toHaveStatusCode(409);
      expect(await providers.create(awsProvider({ id: 'Not_An_Id' }))).toHaveStatusCode(400);
      expect(
        await providers.create(awsProvider({ config: { region: 'cn-north-1' } }))
      ).toHaveStatusCode(400);
      expect(
        await providers.create(awsProvider({ credentials: { accessKeyId: ACCESS_KEY_ID } }))
      ).toHaveStatusCode(400);
      expect(await providers.update(id, {})).toHaveStatusCode(400);
      expect(await providers.remove('Not_An_Id')).toHaveStatusCode(400);
      expect(await providers.update(missing, { name: 'AWS Prod' })).toHaveStatusCode(404);
      expect(await providers.test(missing)).toHaveStatusCode(404);
      expect(await providers.remove(missing)).toHaveStatusCode(404);
    }
  );

  apiTest('refuses a request that does not match its schema', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser(workflowsRole(['all']));
    const providers = providerRoutes(apiClient, { cookieHeader });
    const id = unique('schema-provider');

    expect(await providers.create(awsProvider({ id }))).toHaveStatusCode(201);
    expect(await providers.create(awsProvider({ type: 'gcp_secret_manager' }))).toHaveStatusCode(
      400
    );
    expect(await providers.create(awsProvider({ credentials: undefined }))).toHaveStatusCode(400);
    expect(await providers.create(awsProvider({ authType: 'aws_iam_role' }))).toHaveStatusCode(400);
    expect(await providers.create(awsProvider({ authType: undefined }))).toHaveStatusCode(400);
    expect(await providers.update(id, { type: 'aws_ssm' })).toHaveStatusCode(400);
    expect(await providers.update(id, { authType: 'aws_credentials' })).toHaveStatusCode(400);
    expect(await providers.update(id, { id: unique('renamed-provider') })).toHaveStatusCode(400);
  });
});
