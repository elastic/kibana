/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditLogger, CoreStart } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';
import { mockAuthenticatedUser } from '@kbn/core-security-common/mocks';
import { MAIN_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';
import {
  createRootWithCorePlugins,
  createTestServers,
  type TestElasticsearchUtils,
} from '@kbn/core-test-helpers-kbn-server';
import {
  SECRET_VALUE_MAX_LENGTH,
  SecretAlreadyExistsError,
  SecretConflictError,
  SecretNotFoundError,
  SecretUndecryptableError,
  SecretValidationError,
  SECRETS_MAX_PER_SPACE,
} from '@kbn/secrets';
import { createSecretsClient } from '../client/secrets_client';
import type { SecretsClient } from '../client/types';
import { SecretsPlugin } from '../plugin';
import {
  getSecretSavedObjectId,
  SECRET_SAVED_OBJECT_TYPE,
} from '../saved_objects/secret_saved_object';
import { createSecretsStorageFactory } from '../storage/saved_objects_secrets_storage';
import type { SecretsPluginStart, SecretsPluginStartDependencies } from '../types';

const DEFAULT_SPACE_ID = 'default';
const OTHER_SPACE_ID = 'team-a';
const VALUE = 'correct-horse-battery-staple';
const NEW_VALUE = 'another-long-secret-value';
const DESCRIPTION = 'Token of the release bot';

type KibanaRoot = ReturnType<typeof createRootWithCorePlugins>;

describe('secrets on Elasticsearch', () => {
  let esServer: TestElasticsearchUtils;
  let root: KibanaRoot;
  let coreStart: Awaited<ReturnType<KibanaRoot['start']>>;
  let secrets: SecretsPluginStart;
  let pluginCore: CoreStart;
  let pluginDependencies: SecretsPluginStartDependencies;

  const getClient = (spaceId = DEFAULT_SPACE_ID): SecretsClient =>
    secrets.getClient({ request: httpServerMock.createKibanaRequest({ spaceId }) });

  /** The storage of a space, built by the factory the plugin uses. */
  const createStorage = (spaceId = DEFAULT_SPACE_ID) =>
    createSecretsStorageFactory({
      savedObjects: coreStart.savedObjects,
      encryptedSavedObjects: pluginDependencies.encryptedSavedObjects,
    })({ spaceId });

  /** The id of the Elasticsearch document of a secret of the default space. */
  const getDocumentId = (name: string): string =>
    `${SECRET_SAVED_OBJECT_TYPE}:${getSecretSavedObjectId({ spaceId: DEFAULT_SPACE_ID, name })}`;

  /** Reads a secret of a space as stored, value included. */
  const getStored = async (name: string, spaceId = DEFAULT_SPACE_ID) =>
    (await createStorage(spaceId).get({ name }))?.entry;

  /**
   * Returns a client of the default space that runs `action` after it has read a secret and
   * before it writes it back, so that `action` races the write.
   */
  const createClientRacedBy = (action: () => Promise<unknown>): SecretsClient => {
    const storage = createStorage();
    const { replace } = storage;
    jest.spyOn(storage, 'replace').mockImplementationOnce(async (params) => {
      await action();
      return replace(params);
    });
    return createSecretsClient({ storage, profileId: null });
  };

  /**
   * Returns a client of a space whose audit events are kept, as a logger configured to include
   * saved object names, or not, would receive them.
   */
  const getAuditedClient = ({
    spaceId,
    includeSavedObjectNames = true,
  }: {
    spaceId: string;
    includeSavedObjectNames?: boolean;
  }) => {
    const log = jest.fn<void, Parameters<AuditLogger['log']>>();
    jest
      .spyOn(pluginCore.security.audit, 'asScoped')
      .mockReturnValue({ log, enabled: true, includeSavedObjectNames });
    return { client: getClient(spaceId), events: () => log.mock.calls.map(([event]) => event) };
  };

  const savedObjectOf = ({ spaceId, name }: { spaceId: string; name: string }) => ({
    type: SECRET_SAVED_OBJECT_TYPE,
    id: getSecretSavedObjectId({ spaceId, name }),
    name,
  });

  beforeAll(async () => {
    // Kibana loads the plugin itself. Its start call is the only way to reach its contract.
    const start = jest.spyOn(SecretsPlugin.prototype, 'start');
    const { startES } = createTestServers({ adjustTimeout: jest.setTimeout });
    esServer = await startES();
    root = createRootWithCorePlugins({ xpack: { secrets: { enabled: true } } }, { oss: false });
    await root.preboot();
    await root.setup();
    coreStart = await root.start();
    secrets = start.mock.results[0].value;
    [pluginCore, pluginDependencies] = start.mock.calls[0];
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await root?.shutdown();
    await esServer?.stop();
  });

  it('creates, lists, updates and deletes a secret, records each step in the audit log and never exposes its value', async () => {
    const spaceId = 'lifecycle';
    const name = 'lifecycle_token';
    const savedObject = savedObjectOf({ spaceId, name });
    const { client, events } = getAuditedClient({ spaceId });

    const created = await client.create({ name, description: DESCRIPTION, value: VALUE });
    const listed = await client.list();
    const updated = await client.update({ name, value: NEW_VALUE });
    await client.delete({ name });

    expect(created).toMatchObject({ name, description: DESCRIPTION });
    expect(listed).toEqual([created]);
    expect(updated).toMatchObject({ name, description: DESCRIPTION });
    for (const secret of [created, ...listed, updated]) {
      expect(secret).not.toHaveProperty('value');
    }
    expect(await client.list()).toEqual([]);
    expect(events()).toEqual(
      [
        ['secret_create', 'creation', 'created'],
        ['secret_find', 'access', 'accessed'],
        ['secret_update', 'change', 'updated'],
        ['secret_delete', 'deletion', 'deleted'],
      ].map(([action, type, past]) => ({
        message: `User has ${past} secret [id=${savedObject.id}] [name=${name}]`,
        event: { action, category: ['database'], type: [type], outcome: 'success' },
        kibana: { saved_object: savedObject },
      }))
    );
    expect(JSON.stringify(events())).not.toContain(VALUE);
    expect(JSON.stringify(events())).not.toContain(NEW_VALUE);
  });

  it('stores the value encrypted', async () => {
    const name = 'encrypted_token';
    await getClient().create({ name, value: VALUE });

    const { _source: document } = await coreStart.elasticsearch.client.asInternalUser.get<
      Record<string, { value: string }>
    >({
      index: MAIN_SAVED_OBJECT_INDEX,
      id: getDocumentId(name),
    });

    expect(document?.[SECRET_SAVED_OBJECT_TYPE].value).toEqual(expect.any(String));
    expect(document?.[SECRET_SAVED_OBJECT_TYPE].value).not.toContain(VALUE);
    expect(await getStored(name)).toMatchObject({ value: VALUE });
  });

  it('stores a value of the maximum length made of characters that JSON escapes', async () => {
    const name = 'escaped_value_token';
    const value = '\u0001'.repeat(SECRET_VALUE_MAX_LENGTH);

    await getClient().create({ name, value });

    expect((await getStored(name))?.value).toEqual(value);
  });

  it('refuses a secret that breaks a rule and stores nothing', async () => {
    const name = 'short_value';

    await expect(getClient().create({ name, value: 'short' })).rejects.toThrow(
      SecretValidationError
    );
    expect(await getStored(name)).toBeUndefined();
  });

  it('counts the secrets of a space and refuses one more once it holds the maximum', async () => {
    const spaceId = 'full';
    await getClient(spaceId).create({ name: 'first_secret', value: VALUE });
    await getClient(spaceId).create({ name: 'second_secret', value: VALUE });
    const storage = createStorage(spaceId);
    expect(await storage.count()).toBe(2);
    expect(await createStorage('empty').count()).toBe(0);

    // Storing the maximum for real would take too long, so only the count is replaced.
    jest.spyOn(storage, 'count').mockResolvedValueOnce(SECRETS_MAX_PER_SPACE);
    const name = 'one_too_many';
    await expect(
      createSecretsClient({ storage, profileId: null }).create({ name, value: VALUE })
    ).rejects.toThrow(SecretValidationError);
    expect(await getStored(name, spaceId)).toBeUndefined();
  });

  it('keeps a name unique in its space but not across spaces', async () => {
    const name = 'shared_name';
    await getClient().create({ name, value: VALUE });

    await expect(getClient().create({ name, value: VALUE })).rejects.toThrow(
      SecretAlreadyExistsError
    );
    await getClient(OTHER_SPACE_ID).create({ name, value: VALUE });
    expect(await getClient(OTHER_SPACE_ID).list()).toEqual([expect.objectContaining({ name })]);
  });

  it('updates and deletes a secret only in its own space', async () => {
    const name = 'space_scoped_token';
    await getClient().create({ name, description: DESCRIPTION, value: VALUE });
    await getClient(OTHER_SPACE_ID).create({ name, value: 'other-space-value' });

    await getClient(OTHER_SPACE_ID).update({ name, description: 'Other', value: NEW_VALUE });

    expect(await getStored(name, OTHER_SPACE_ID)).toMatchObject({
      description: 'Other',
      value: NEW_VALUE,
    });
    expect(await getStored(name)).toMatchObject({ description: DESCRIPTION, value: VALUE });

    await getClient(OTHER_SPACE_ID).delete({ name });

    expect(await getStored(name, OTHER_SPACE_ID)).toBeUndefined();
    expect(await getStored(name)).toMatchObject({ description: DESCRIPTION, value: VALUE });
  });

  it('reports a missing secret as not found', async () => {
    const client = getClient();

    await expect(client.update({ name: 'missing_token', value: VALUE })).rejects.toThrow(
      SecretNotFoundError
    );
    await expect(client.delete({ name: 'missing_token' })).rejects.toThrow(SecretNotFoundError);
  });

  it('resolves the values of a space, reports what it cannot read, and records each read for its workload', async () => {
    const readable = 'resolved_token';
    const broken = 'unreadable_resolved_token';
    const missing = 'missing_resolved_token';
    const workload = {
      plugin_id: 'test',
      type: 'workflow',
      id: 'workflow-1',
      execution_id: 'run-1',
    };
    await getClient().create({ name: readable, value: VALUE });
    await getClient().create({ name: broken, value: NEW_VALUE });
    // Stands for a value encrypted with a key that Kibana no longer has.
    await coreStart.elasticsearch.client.asInternalUser.update({
      index: MAIN_SAVED_OBJECT_INDEX,
      id: getDocumentId(broken),
      doc: { [SECRET_SAVED_OBJECT_TYPE]: { value: 'not-a-ciphertext' } },
      refresh: true,
    });
    const { events } = getAuditedClient({ spaceId: DEFAULT_SPACE_ID });
    const resolver = secrets.getResolver({
      request: httpServerMock.createKibanaRequest({ spaceId: DEFAULT_SPACE_ID }),
      workload,
    });

    const resolved = await resolver.resolve({ names: [readable, broken, missing] });

    expect(resolved).toEqual({
      values: new Map([[readable, VALUE]]),
      missing: [missing],
      unreadable: [{ name: broken, message: expect.any(String) }],
      invalid: [],
    });
    expect(
      events().map((auditEvent) => [
        auditEvent?.kibana?.saved_object?.name,
        auditEvent?.event?.action,
        auditEvent?.event?.outcome,
        auditEvent?.error?.code,
        auditEvent?.kibana?.workload,
      ])
    ).toEqual([
      [readable, 'secret_resolve', 'success', undefined, workload],
      [missing, 'secret_resolve', 'failure', 'SecretNotFoundError', workload],
      [broken, 'secret_resolve', 'failure', 'SecretUndecryptableError', workload],
    ]);
    expect(JSON.stringify(events())).not.toContain(VALUE);
    expect(JSON.stringify(events())).not.toContain(NEW_VALUE);
  });

  it('resolves only the secrets of the space of the request', async () => {
    const name = 'space_resolved_token';
    const onlyInDefault = 'default_only_resolved_token';
    await getClient().create({ name, value: VALUE });
    await getClient().create({ name: onlyInDefault, value: VALUE });
    await getClient(OTHER_SPACE_ID).create({ name, value: NEW_VALUE });

    const resolved = await secrets
      .getResolver({
        request: httpServerMock.createKibanaRequest({ spaceId: OTHER_SPACE_ID }),
        workload: { plugin_id: 'test', type: 'workflow', id: 'workflow-1' },
      })
      .resolve({ names: [name, onlyInDefault] });

    expect(resolved.values).toEqual(new Map([[name, NEW_VALUE]]));
    expect(resolved.missing).toEqual([onlyInDefault]);
  });

  describe('update', () => {
    const createSecret = async (name: string) => {
      const client = getClient();
      const created = await client.create({ name, description: DESCRIPTION, value: VALUE });
      return { client, created };
    };

    it.each([
      ['an update with neither a value nor a description', 'unchanged_token', {}],
      ['a value that breaks a rule', 'invalid_value_token', { value: 'short' }],
    ])('refuses %s and keeps the secret as it was', async (_, name, changes) => {
      const { client } = await createSecret(name);

      await expect(client.update({ name, ...changes })).rejects.toThrow(SecretValidationError);
      expect(await getStored(name)).toMatchObject({ value: VALUE, description: DESCRIPTION });
    });

    it('replaces the value and keeps the description', async () => {
      const { client } = await createSecret('new_value_token');

      await client.update({ name: 'new_value_token', value: NEW_VALUE });

      expect(await getStored('new_value_token')).toMatchObject({
        value: NEW_VALUE,
        description: DESCRIPTION,
      });
    });

    it('replaces the description and keeps the value', async () => {
      const { client } = await createSecret('new_description_token');

      await client.update({ name: 'new_description_token', description: 'Rotated monthly' });

      expect(await getStored('new_description_token')).toMatchObject({
        value: VALUE,
        description: 'Rotated monthly',
      });
    });

    it('clears the description when it is empty', async () => {
      const { client } = await createSecret('cleared_description_token');

      await client.update({ name: 'cleared_description_token', description: '' });

      expect((await getStored('cleared_description_token'))?.description).toBeUndefined();
    });

    it('replaces a value that no longer decrypts, and keeps who created the secret', async () => {
      const name = 'undecryptable_token';
      const { client, created } = await createSecret(name);
      const { createdBy, createdAt } = created;
      // Stands for a value encrypted with a key that Kibana no longer has.
      await coreStart.elasticsearch.client.asInternalUser.update({
        index: MAIN_SAVED_OBJECT_INDEX,
        id: getDocumentId(name),
        doc: { [SECRET_SAVED_OBJECT_TYPE]: { value: 'not-a-ciphertext' } },
        refresh: true,
      });

      await expect(client.update({ name, description: 'Rotated monthly' })).rejects.toThrow(
        SecretUndecryptableError
      );
      const updated = await client.update({ name, value: NEW_VALUE });

      expect(updated).toMatchObject({ createdBy, createdAt });
      expect(await getStored(name)).toMatchObject({ value: NEW_VALUE, description: DESCRIPTION });
    });

    it('records the profile id of who created the secret and of who updated it', async () => {
      const name = 'attributed_token';
      const creator = mockAuthenticatedUser({ username: 'alice', profile_uid: 'u_alice_0' });
      const updater = mockAuthenticatedUser({ username: 'bob', profile_uid: 'u_bob_0' });
      const creatorRequest = httpServerMock.createKibanaRequest({ spaceId: DEFAULT_SPACE_ID });
      const updaterRequest = httpServerMock.createKibanaRequest({ spaceId: DEFAULT_SPACE_ID });
      const users = new Map([
        [creatorRequest, creator],
        [updaterRequest, updater],
      ]);
      const getRealUser = pluginCore.security.authc.getCurrentUser.bind(pluginCore.security.authc);
      // Stands for authentication, which these requests do not go through.
      jest
        .spyOn(pluginCore.security.authc, 'getCurrentUser')
        .mockImplementation((request) => users.get(request) ?? getRealUser(request));

      await secrets.getClient({ request: creatorRequest }).create({ name, value: VALUE });
      const created = await getStored(name);
      await secrets.getClient({ request: updaterRequest }).update({ name, value: NEW_VALUE });

      expect(await getStored(name)).toMatchObject({
        createdBy: 'u_alice_0',
        createdAt: created?.createdAt,
        updatedBy: 'u_bob_0',
      });
    });

    it('reports a secret deleted during the update as not found', async () => {
      const name = 'deleted_during_update_token';
      await createSecret(name);
      const client = createClientRacedBy(() => getClient().delete({ name }));

      await expect(client.update({ name, value: NEW_VALUE })).rejects.toThrow(SecretNotFoundError);
      expect(await getStored(name)).toBeUndefined();
    });

    it('refuses to overwrite a secret changed during the update', async () => {
      const name = 'changed_during_update_token';
      await createSecret(name);
      const client = createClientRacedBy(() =>
        getClient().update({ name, description: 'Changed meanwhile' })
      );

      await expect(client.update({ name, value: NEW_VALUE })).rejects.toThrow(SecretConflictError);
      expect(await getStored(name)).toMatchObject({
        value: VALUE,
        description: 'Changed meanwhile',
      });
    });
  });

  describe('audit', () => {
    it('records one find event for each secret a list returns', async () => {
      const spaceId = 'audited_list';
      const names = ['first_token', 'second_token'];
      const { client, events } = getAuditedClient({ spaceId });
      for (const name of names) {
        await client.create({ name, value: VALUE });
      }
      const createEvents = events().length;

      await client.list();

      const findEvents = events().slice(createEvents);
      expect(findEvents.map((auditEvent) => auditEvent?.event?.action)).toEqual([
        'secret_find',
        'secret_find',
      ]);
      expect(findEvents.map((auditEvent) => auditEvent?.kibana?.saved_object?.name).sort()).toEqual(
        names
      );
    });

    it('records a failed attempt with its error', async () => {
      const spaceId = 'audited_failure';
      const name = 'taken_token';
      const savedObject = savedObjectOf({ spaceId, name });
      const { client, events } = getAuditedClient({ spaceId });
      await client.create({ name, value: VALUE });

      await expect(client.create({ name, value: VALUE })).rejects.toThrow(SecretAlreadyExistsError);

      expect(events()).toHaveLength(2);
      expect(events()[1]).toEqual({
        message: `Failed attempt to create secret [id=${savedObject.id}] [name=${name}]`,
        event: {
          action: 'secret_create',
          category: ['database'],
          type: ['creation'],
          outcome: 'failure',
        },
        kibana: { saved_object: savedObject },
        error: { code: 'SecretAlreadyExistsError', message: expect.any(String) },
      });
    });

    it('leaves out the name when the audit log excludes saved object names', async () => {
      const spaceId = 'audited_without_names';
      const name = 'unnamed_token';
      const { type, id } = savedObjectOf({ spaceId, name });
      const { client, events } = getAuditedClient({ spaceId, includeSavedObjectNames: false });

      await client.create({ name, value: VALUE });
      await expect(client.create({ name, value: VALUE })).rejects.toThrow(SecretAlreadyExistsError);

      expect(events()).toEqual([
        expect.objectContaining({
          message: `User has created secret [id=${id}]`,
          kibana: { saved_object: { type, id } },
        }),
        expect.objectContaining({
          message: `Failed attempt to create secret [id=${id}]`,
          kibana: { saved_object: { type, id } },
          error: { code: 'SecretAlreadyExistsError' },
        }),
      ]);
      expect(JSON.stringify(events())).not.toContain(name);
    });
  });
});
