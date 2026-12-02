/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture, ApiServicesFixture } from '@kbn/scout';
import { apiTest, getPlaywrightTagsFor } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

const SECRETS_PATH = 'internal/workflows/secrets';
const INTERNAL_HEADERS = { 'kbn-xsrf': 'scout', 'x-elastic-internal-origin': 'kibana' };
const HEADERS = { ...INTERNAL_HEADERS, 'elastic-api-version': '1' };
const DEFAULT_SPACE = 'default';
// Unique to this run, so that leftovers of an interrupted run never collide with it.
const RUN_ID = Math.random().toString(36).slice(2, 8);
/** A secret name, space id or value unique to this run. */
const unique = (name: string) => `${name}_${RUN_ID}`;
// Unique to this run, so that finding one in a response can only mean this run's secret leaked.
const VALUE = unique('correct-horse-battery-staple');
const NEW_VALUE = unique('another-long-secret-value');
const MANAGE_SECRETS_ACTION = 'api:workflowsManagement:secrets:manage';

/** A role with these Workflows privileges, in these spaces, and nothing else. */
const workflowsRole = (privileges: readonly string[], spaces: readonly string[] = ['*']) => ({
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { workflowsManagement: [...privileges] }, spaces: [...spaces] }],
});

/** The secrets this suite may have created, so that teardown deletes only those. */
const createdSecrets = new Set<{ spaceId: string; name: string }>();

/** The spaces this suite may have created, so that teardown deletes only those. */
const createdSpaces = new Set<string>();

const USER_PROFILE_DATA_PATH = 'internal/security/user_profile/_data';
/** What an avatar is set to when the profile had none, which shows the default avatar. */
const NO_AVATAR = { initials: null, color: null, imageUrl: null };
/** The avatar a test replaced on a reused user profile, so that teardown puts it back. */
let avatarToRestore:
  | { cookieHeader: Record<string, string>; avatar: Record<string, string | null> }
  | undefined;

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

/** Calls the secrets routes of one space with the cookie of one user. */
const secretsRoutes = (
  apiClient: ApiClientFixture,
  {
    cookieHeader,
    spaceId = DEFAULT_SPACE,
  }: { cookieHeader: Record<string, string>; spaceId?: string }
) => {
  const headers = { ...HEADERS, ...cookieHeader };
  const path = `s/${spaceId}/${SECRETS_PATH}`;
  return {
    list: () => apiClient.get(path, { headers, responseType: 'json' }),
    create: async (body: Record<string, string>) => {
      // Tracked before sending, so that teardown deletes the secret even if the response is lost.
      const secret = { spaceId, name: body.name };
      createdSecrets.add(secret);
      const response = await apiClient.post(path, { headers, body, responseType: 'json' });
      // A refused request stores nothing.
      if (response.statusCode >= 400 && response.statusCode < 500) {
        createdSecrets.delete(secret);
      }
      return response;
    },
    update: (name: string, body: Record<string, string>) =>
      apiClient.patch(`${path}/${name}`, { headers, body, responseType: 'json' }),
    remove: (name: string) =>
      apiClient.delete(`${path}/${name}`, { headers, responseType: 'json' }),
  };
};

/** The names of the secrets in a successful list response. */
const namesIn = (response: { statusCode: number; body: { secrets: Array<{ name: string }> } }) => {
  expect(response).toHaveStatusCode(200);
  return response.body.secrets.map(({ name }) => name);
};

/** The user profile id, the username and the full name of the user signed in with this cookie. */
const currentUserOf = async ({
  apiClient,
  cookieHeader,
}: {
  apiClient: ApiClientFixture;
  cookieHeader: Record<string, string>;
}): Promise<{ profileId: string; username: string; fullName: string }> => {
  const me = await apiClient.get('internal/security/me', {
    headers: { ...INTERNAL_HEADERS, ...cookieHeader },
    responseType: 'json',
  });
  expect(me).toHaveStatusCode(200);
  const { profile_uid: profileId, username, full_name: fullName } = me.body;
  expect(typeof profileId).toBe('string');
  return { profileId, username, fullName };
};

/** The keys of an object that are not among the allowed ones. */
const keysOutside = (object: object, allowed: readonly string[]) =>
  Object.keys(object).filter((key) => !allowed.includes(key));

/** The names of the secrets a list response shows, none when the list was refused. */
const visibleNamesIn = (response: {
  statusCode: number;
  body: { secrets: Array<{ name: string }> };
}) => (response.statusCode === 200 ? namesIn(response) : []);

const FORBIDDEN = { list: 403, create: 403, update: 403, remove: 403 };
const LIST_ONLY = { ...FORBIDDEN, list: 200 };
const ALLOWED = { list: 200, create: 201, update: 200, remove: 204 };

const USERS = [
  {
    title: 'a user who can only read workflows can neither list nor change secrets',
    privileges: ['read'],
    statuses: FORBIDDEN,
  },
  {
    title: 'a user who can create workflows lists secrets but cannot change them',
    privileges: ['minimal_read', 'workflow_create'],
    statuses: LIST_ONLY,
  },
  {
    title: 'a user who can update workflows lists secrets but cannot change them',
    privileges: ['minimal_read', 'workflow_update'],
    statuses: LIST_ONLY,
  },
  {
    title: 'a user who can only manage secrets lists and changes them',
    privileges: ['minimal_read', 'workflow_secret_manage'],
    statuses: ALLOWED,
  },
  {
    title: 'a user with all Workflows privileges lists and changes secrets',
    privileges: ['all'],
    statuses: ALLOWED,
  },
] as const;

// Local only: Elastic Cloud deployments do not boot with the `secrets` config set.
const LOCAL_STATEFUL_CLASSIC = getPlaywrightTagsFor('stateful', 'classic', 'local');

apiTest.describe('Workflow secrets routes', { tag: LOCAL_STATEFUL_CLASSIC }, () => {
  apiTest.afterAll(async ({ apiClient, apiServices, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
    const failures: string[] = [];
    for (const { spaceId, name } of createdSecrets) {
      try {
        const routes = secretsRoutes(apiClient, { cookieHeader, spaceId });
        const { statusCode } = await routes.remove(name);
        // Secrets that a test already deleted answer 404, which is fine here.
        if (statusCode !== 204 && statusCode !== 404) {
          failures.push(`${spaceId}/${name}: ${statusCode}`);
        }
      } catch (error) {
        failures.push(`${spaceId}/${name}: ${String(error)}`);
      }
    }
    for (const id of createdSpaces) {
      try {
        await apiServices.spaces.delete(id);
      } catch (error) {
        failures.push(`space ${id}: ${String(error)}`);
      }
    }
    if (avatarToRestore) {
      try {
        const { statusCode } = await apiClient.post(USER_PROFILE_DATA_PATH, {
          headers: { ...INTERNAL_HEADERS, ...avatarToRestore.cookieHeader },
          body: { avatar: avatarToRestore.avatar },
          responseType: 'json',
        });
        if (statusCode !== 200) {
          failures.push(`avatar: ${statusCode}`);
        }
      } catch (error) {
        failures.push(`avatar: ${String(error)}`);
      }
    }
    // Checked last, so that one failed deletion does not keep the others from running.
    expect(failures).toStrictEqual([]);
  });

  apiTest('registers the Manage Secrets privilege', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('admin');

    const response = await apiClient.get('api/security/privileges?includeActions=true', {
      headers: { ...INTERNAL_HEADERS, ...cookieHeader },
      responseType: 'json',
    });
    expect(response).toHaveStatusCode(200);
    const { workflowsManagement } = response.body.features;

    // Pins the action name that secrets_disabled.spec.ts expects to be missing.
    expect(workflowsManagement.workflow_secret_manage).toContain(MANAGE_SECRETS_ACTION);
    expect(workflowsManagement.all).toContain(MANAGE_SECRETS_ACTION);
  });

  USERS.forEach(({ title, privileges, statuses }, index) => {
    apiTest(title, async ({ apiClient, samlAuth }) => {
      const existing = unique(`user_${index}_existing`);
      const admin = await samlAuth.asInteractiveUser('admin');
      expect(
        await secretsRoutes(apiClient, admin).create({ name: existing, value: VALUE })
      ).toHaveStatusCode(201);
      const { profileId: adminId } = await currentUserOf({
        apiClient,
        cookieHeader: admin.cookieHeader,
      });
      // A worker has one custom role, so each test signs in with its own right before using it.
      const { cookieHeader } = await samlAuth.asInteractiveUser(workflowsRole(privileges));
      const secrets = secretsRoutes(apiClient, { cookieHeader });

      const listed = await secrets.list();
      expect(listed).toHaveStatusCode(statuses.list);
      // A role that may list must also see the secret seeded above.
      expect(visibleNamesIn(listed).includes(existing)).toBe(statuses.list === 200);
      // Only a role that may manage secrets sees who changed them, among them the admin who seeded one.
      const authorIds =
        listed.statusCode === 200 ? listed.body.authors.map(({ uid }: { uid: string }) => uid) : [];
      expect(authorIds).toStrictEqual(
        statuses.create === 201 ? expect.arrayContaining([adminId]) : []
      );
      expect(
        await secrets.create({ name: unique(`user_${index}_new`), value: VALUE })
      ).toHaveStatusCode(statuses.create);
      expect(await secrets.update(existing, { description: 'Changed' })).toHaveStatusCode(
        statuses.update
      );
      expect(await secrets.remove(existing)).toHaveStatusCode(statuses.remove);
    });
  });

  apiTest(
    'a user who manages secrets in one space cannot list or change them in another',
    async ({ apiClient, apiServices, samlAuth }) => {
      const spaceId = await createSpace({ apiServices, name: 'secrets_role_space' });
      const existing = unique('other_space_existing');
      const description = 'Seeded by an admin';
      const adminRoutes = secretsRoutes(apiClient, await samlAuth.asInteractiveUser('admin'));
      expect(
        await adminRoutes.create({ name: existing, description, value: VALUE })
      ).toHaveStatusCode(201);
      const { cookieHeader } = await samlAuth.asInteractiveUser(
        workflowsRole(['minimal_read', 'workflow_secret_manage'], [spaceId])
      );
      const ownSpace = secretsRoutes(apiClient, { cookieHeader, spaceId });
      const otherSpace = secretsRoutes(apiClient, { cookieHeader });
      const name = unique('one_space_secret');

      expect(await ownSpace.create({ name, value: VALUE })).toHaveStatusCode(201);
      expect(await otherSpace.list()).toHaveStatusCode(403);
      expect(await otherSpace.create({ name, value: VALUE })).toHaveStatusCode(403);
      expect(await otherSpace.update(existing, { description: 'Changed' })).toHaveStatusCode(403);
      expect(await otherSpace.remove(existing)).toHaveStatusCode(403);

      // The refused writes changed nothing.
      const listed = await adminRoutes.list();
      expect(namesIn(listed)).not.toContain(name);
      const seeded = listed.body.secrets.find(
        (secret: { name: string }) => secret.name === existing
      );
      expect(seeded).toMatchObject({ name: existing, description });
    }
  );

  apiTest(
    'keeps a secret in the space it was created in',
    async ({ apiClient, apiServices, samlAuth }) => {
      const spaceId = await createSpace({ apiServices, name: 'secrets_bound_space' });
      const { cookieHeader } = await samlAuth.asInteractiveUser(workflowsRole(['all']));
      const ownSpace = secretsRoutes(apiClient, { cookieHeader, spaceId });
      const otherSpace = secretsRoutes(apiClient, { cookieHeader });
      const name = unique('space_bound_secret');

      expect(await ownSpace.create({ name, value: VALUE })).toHaveStatusCode(201);

      expect(namesIn(await ownSpace.list())).toContain(name);
      expect(namesIn(await otherSpace.list())).not.toContain(name);
      expect(await otherSpace.update(name, { value: NEW_VALUE })).toHaveStatusCode(404);
      expect(await otherSpace.remove(name)).toHaveStatusCode(404);
      expect(await ownSpace.update(name, { value: NEW_VALUE })).toHaveStatusCode(200);
      expect(await ownSpace.remove(name)).toHaveStatusCode(204);
    }
  );

  apiTest(
    'refuses to list or create secrets in a space that does not exist',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(workflowsRole(['all']));
      const missingSpace = secretsRoutes(apiClient, {
        cookieHeader,
        spaceId: unique('missing_space'),
      });

      expect(await missingSpace.list()).toHaveStatusCode(404);
      expect(
        await missingSpace.create({ name: unique('orphan_secret'), value: VALUE })
      ).toHaveStatusCode(404);
    }
  );

  apiTest(
    'never returns a value, records the profile of who created and updated a secret, saves an update and deletes it',
    async ({ apiClient, samlAuth }) => {
      // A worker has one custom role, so the second user has a built-in one.
      const creator = await samlAuth.asInteractiveUser(workflowsRole(['all']));
      const updater = await samlAuth.asInteractiveUser('admin');
      const creatorUser = await currentUserOf({ apiClient, cookieHeader: creator.cookieHeader });
      const updaterUser = await currentUserOf({ apiClient, cookieHeader: updater.cookieHeader });
      const { profileId: creatorId } = creatorUser;
      const { profileId: updaterId } = updaterUser;
      expect(creatorId).not.toBe(updaterId);
      // An avatar of the creator's own, so that the list can only show it by reading the profile.
      // The profile outlives the test, so the avatar it had is put back in teardown.
      const profileHeaders = { ...INTERNAL_HEADERS, ...creator.cookieHeader };
      const previousProfile = await apiClient.get(
        'internal/security/user_profile?dataPath=avatar',
        {
          headers: profileHeaders,
          responseType: 'json',
        }
      );
      expect(previousProfile).toHaveStatusCode(200);
      avatarToRestore = {
        cookieHeader: creator.cookieHeader,
        avatar: previousProfile.body.data?.avatar ?? NO_AVATAR,
      };
      const creatorAvatar = { initials: 'RB', color: '#BADA55' };
      expect(
        await apiClient.post(USER_PROFILE_DATA_PATH, {
          headers: profileHeaders,
          body: { avatar: creatorAvatar },
          responseType: 'json',
        })
      ).toHaveStatusCode(200);
      const secrets = secretsRoutes(apiClient, creator);
      const name = unique('lifecycle_secret');
      const description = 'Token of the release bot';
      const newDescription = 'Token of the deploy bot';

      const created = await secrets.create({ name, description, value: VALUE });
      expect(created).toHaveStatusCode(201);
      const updated = await secretsRoutes(apiClient, updater).update(name, {
        value: NEW_VALUE,
        description: newDescription,
      });
      expect(updated).toHaveStatusCode(200);
      const listed = await secrets.list();
      expect(listed).toHaveStatusCode(200);
      const listedSecret = listed.body.secrets.find(
        (secret: { name: string }) => secret.name === name
      );

      expect(created.body).toMatchObject({
        name,
        description,
        createdBy: creatorId,
        updatedBy: creatorId,
      });
      // The list reads the stored secret, so it shows that the update was saved.
      for (const secret of [updated.body, listedSecret]) {
        expect(secret).toMatchObject({
          name,
          description: newDescription,
          createdBy: creatorId,
          updatedBy: updaterId,
        });
      }
      // The creator cannot look up profiles, so the list resolves the authors on the server, with
      // only what the table shows of them (the name and the avatar) and no contact details.
      expect(typeof creatorUser.fullName).toBe('string');
      for (const { profileId, username, fullName, data } of [
        { ...creatorUser, data: { avatar: creatorAvatar } },
        { ...updaterUser, data: {} },
      ]) {
        const author = listed.body.authors.find(({ uid }: { uid: string }) => uid === profileId);
        expect(author).toMatchObject({ user: { username, full_name: fullName }, data });
        expect(keysOutside(author, ['uid', 'user', 'data'])).toStrictEqual([]);
        expect(keysOutside(author.user, ['username', 'full_name'])).toStrictEqual([]);
        expect(keysOutside(author.data, ['avatar'])).toStrictEqual([]);
      }
      // No response has a value field, nor contains a value anywhere else in its body.
      for (const secret of [created.body, updated.body, listedSecret]) {
        expect(secret.value).toBeUndefined();
      }
      for (const body of [created.body, updated.body, listed.body]) {
        const text = JSON.stringify(body);
        expect(text).not.toContain(VALUE);
        expect(text).not.toContain(NEW_VALUE);
      }

      expect(await secrets.remove(name)).toHaveStatusCode(204);
      expect(namesIn(await secrets.list())).not.toContain(name);
      expect(await secrets.remove(name)).toHaveStatusCode(404);
    }
  );

  apiTest(
    'reports a broken rule, a name already taken and a missing secret',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(workflowsRole(['all']));
      const secrets = secretsRoutes(apiClient, { cookieHeader });
      const name = unique('taken_secret');

      expect(await secrets.create({ name, value: VALUE })).toHaveStatusCode(201);
      expect(await secrets.create({ name, value: VALUE })).toHaveStatusCode(409);
      expect(await secrets.create({ name: 'Not_Lowercase', value: VALUE })).toHaveStatusCode(400);
      expect(await secrets.remove('Not_Lowercase')).toHaveStatusCode(400);
      const missing = unique('missing_secret');
      expect(await secrets.update(missing, { value: NEW_VALUE })).toHaveStatusCode(404);
      expect(await secrets.remove(missing)).toHaveStatusCode(404);
    }
  );

  apiTest('refuses a request that does not match its schema', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser(workflowsRole(['all']));
    const secrets = secretsRoutes(apiClient, { cookieHeader });
    const name = unique('schema_secret');

    expect(await secrets.create({ name, value: VALUE })).toHaveStatusCode(201);
    expect(await secrets.create({ name: unique('valueless_secret') })).toHaveStatusCode(400);
    expect(
      await secrets.update(name, { name: 'renamed_secret', description: 'Renamed' })
    ).toHaveStatusCode(400);
  });
});
