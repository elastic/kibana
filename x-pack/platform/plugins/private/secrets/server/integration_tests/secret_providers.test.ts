/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditLogger, CoreStart } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { mockAuthenticatedUser } from '@kbn/core-security-common/mocks';
import { MAIN_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';
import {
  createRootWithCorePlugins,
  createTestServers,
  type TestElasticsearchUtils,
} from '@kbn/core-test-helpers-kbn-server';
import {
  AWS_SSM_PROVIDER_TYPE,
  SECRET_PROVIDERS_MAX_PER_SPACE,
  SecretProviderAlreadyExistsError,
  SecretProviderConflictError,
  SecretProviderNotFoundError,
  SecretProviderUndecryptableError,
  SecretValidationError,
} from '@kbn/secrets';
import { SecretsPlugin } from '../plugin';
import { createSecretProvidersClient } from '../providers/client';
import type { SecretProvidersClient } from '../providers/client_types';
import {
  AWS_CALLER_IDENTITY_RESPONSE,
  AWS_SECRET_ACCESS_KEY,
  AWS_SSM_CONFIG,
  AWS_SSM_CREDENTIALS,
  createAwsSsmProviderRequest,
  createCannedHttp,
  respondWith,
} from '../providers/test_fixtures';
import {
  getSecretProviderSavedObjectId,
  SECRET_PROVIDER_SAVED_OBJECT_TYPE,
} from '../saved_objects/secret_provider_saved_object';
import { createSecretProvidersStorageFactory } from '../storage/saved_objects_secret_providers_storage';
import type { SecretsPluginStart, SecretsPluginStartDependencies } from '../types';

const DEFAULT_SPACE_ID = 'default';
const NEW_CREDENTIALS = {
  accessKeyId: 'AKIAI44QH8DHBEXAMPLE',
  secretAccessKey: 'je7MtGbClwBF/2Zp9',
};

type KibanaRoot = ReturnType<typeof createRootWithCorePlugins>;

describe('secret providers on Elasticsearch', () => {
  let esServer: TestElasticsearchUtils;
  let root: KibanaRoot;
  let coreStart: Awaited<ReturnType<KibanaRoot['start']>>;
  let secrets: SecretsPluginStart;
  let pluginCore: CoreStart;
  let pluginDependencies: SecretsPluginStartDependencies;

  const clientLogger = loggingSystemMock.createLogger();
  // For the clients of tests that test no provider: a request would fail the test.
  const { createHttp: unusedHttp } = createCannedHttp(async () => {
    throw new Error('No request is expected');
  });

  const getClient = (spaceId = DEFAULT_SPACE_ID): SecretProvidersClient =>
    secrets.getProvidersClient({ request: httpServerMock.createKibanaRequest({ spaceId }) });

  /** The storage of a space, built by the factory the plugin uses, with a logger of its own. */
  const createStorage = (spaceId = DEFAULT_SPACE_ID) => {
    const logger = loggingSystemMock.createLogger();
    const storage = createSecretProvidersStorageFactory({
      savedObjects: coreStart.savedObjects,
      encryptedSavedObjects: pluginDependencies.encryptedSavedObjects,
      logger,
    })({ spaceId });
    return { storage, logger };
  };

  /** Reads a provider of a space as stored, credentials included. */
  const getStored = async (id: string, spaceId = DEFAULT_SPACE_ID) =>
    (await createStorage(spaceId).storage.getWithCredentials({ id }))?.provider;

  /** The id of the Elasticsearch document of a provider of the default space. */
  const getDocumentId = (id: string): string =>
    `${SECRET_PROVIDER_SAVED_OBJECT_TYPE}:${getSecretProviderSavedObjectId({
      spaceId: DEFAULT_SPACE_ID,
      id,
    })}`;

  /** Changes a provider of the default space in Elasticsearch, behind the back of Kibana. */
  const tamper = (id: string, attributes: Record<string, unknown>) =>
    coreStart.elasticsearch.client.asInternalUser.update({
      index: MAIN_SAVED_OBJECT_INDEX,
      id: getDocumentId(id),
      doc: { [SECRET_PROVIDER_SAVED_OBJECT_TYPE]: attributes },
      refresh: true,
    });

  /**
   * Returns a client of the default space that runs `action` after it has read a provider and
   * before it writes it back, so that `action` races the write.
   */
  const createClientRacedBy = (action: () => Promise<unknown>): SecretProvidersClient => {
    const { storage } = createStorage();
    const { replace } = storage;
    jest.spyOn(storage, 'replace').mockImplementationOnce(async (params) => {
      await action();
      return replace(params);
    });
    return createSecretProvidersClient({
      storage,
      createHttp: unusedHttp,
      logger: clientLogger,
      profileId: null,
    });
  };

  beforeAll(async () => {
    // Kibana loads the plugin itself. Its start call is the only way to reach its contract.
    const start = jest.spyOn(SecretsPlugin.prototype, 'start');
    const { startES } = createTestServers({ adjustTimeout: jest.setTimeout });
    esServer = await startES();
    root = createRootWithCorePlugins(
      { xpack: { secrets: { enabled: true }, actions: { allowedHosts: ['allowed.example'] } } },
      { oss: false }
    );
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

  it('creates, lists, updates and deletes a provider, records each step in the audit log and never exposes its credentials', async () => {
    const spaceId = 'lifecycle';
    const log = jest.fn<void, Parameters<AuditLogger['log']>>();
    jest
      .spyOn(pluginCore.security.audit, 'asScoped')
      .mockReturnValue({ log, enabled: true, includeSavedObjectNames: true });
    const client = getClient(spaceId);

    const created = await client.create(createAwsSsmProviderRequest({ description: 'Production' }));
    const listed = await client.list();
    const updated = await client.update({ id: created.id, name: 'AWS Prod' });
    await client.delete({ id: created.id });

    expect(created).toMatchObject({
      id: 'aws-production',
      name: 'AWS Production',
      description: 'Production',
      type: AWS_SSM_PROVIDER_TYPE,
      config: AWS_SSM_CONFIG,
    });
    expect(listed).toEqual([created]);
    expect(updated).toMatchObject({ id: created.id, name: 'AWS Prod', description: 'Production' });
    for (const provider of [created, ...listed, updated]) {
      expect(provider).not.toHaveProperty('credentials');
    }
    expect(await client.list()).toEqual([]);

    const savedObject = {
      type: SECRET_PROVIDER_SAVED_OBJECT_TYPE,
      id: getSecretProviderSavedObjectId({ spaceId, id: created.id }),
      name: created.id,
    };
    const events = log.mock.calls.map(([event]) => event);
    expect(events).toEqual(
      [
        ['secret_provider_create', 'creation', 'created', ''],
        ['secret_provider_find', 'access', 'accessed', ''],
        ['secret_provider_update', 'change', 'updated', ' [fields=name]'],
        ['secret_provider_delete', 'deletion', 'deleted', ''],
      ].map(([action, type, past, fields]) => ({
        message: `User has ${past} secret provider [id=${savedObject.id}] [name=${created.id}]${fields}`,
        event: { action, category: ['database'], type: [type], outcome: 'success' },
        kibana: { saved_object: savedObject },
      }))
    );
    expect(JSON.stringify(events)).not.toContain(AWS_SECRET_ACCESS_KEY);
  });

  it('stores the credentials encrypted, and the rest as it is', async () => {
    const { id } = await getClient().create(createAwsSsmProviderRequest({ id: 'encrypted' }));

    const { _source: document } = await coreStart.elasticsearch.client.asInternalUser.get<
      Record<string, Record<string, unknown>>
    >({ index: MAIN_SAVED_OBJECT_INDEX, id: getDocumentId(id) });

    const attributes = document?.[SECRET_PROVIDER_SAVED_OBJECT_TYPE];
    expect(attributes).toMatchObject({
      id,
      type: AWS_SSM_PROVIDER_TYPE,
      authType: 'aws_credentials',
      config: AWS_SSM_CONFIG,
      credentials: expect.any(String),
    });
    expect(JSON.stringify(document)).not.toContain(AWS_SECRET_ACCESS_KEY);
    expect(JSON.stringify(document)).not.toContain(AWS_SSM_CREDENTIALS.accessKeyId);
    expect(await getStored(id)).toMatchObject({ credentials: AWS_SSM_CREDENTIALS });
  });

  it('gives providers with the same name different ids, also when they are created at once', async () => {
    const client = getClient('same-name');

    const first = await client.create(createAwsSsmProviderRequest());
    const atOnce = await Promise.all([
      client.create(createAwsSsmProviderRequest()),
      client.create(createAwsSsmProviderRequest()),
    ]);

    expect(first.id).toBe('aws-production');
    expect(atOnce.map(({ id }) => id).sort()).toEqual(['aws-production-1', 'aws-production-2']);
  });

  it('keeps an id unique in its space but not across spaces', async () => {
    const request = createAwsSsmProviderRequest({ id: 'shared-id' });
    await getClient('space-a').create(request);

    await expect(getClient('space-a').create(request)).rejects.toThrow(
      SecretProviderAlreadyExistsError
    );
    await expect(getClient('space-b').create(request)).resolves.toMatchObject({ id: 'shared-id' });
  });

  it('lists, updates, tests and deletes a provider only in its own space', async () => {
    const id = 'isolated';
    await getClient('owner').create(createAwsSsmProviderRequest({ id }));
    const stranger = getClient('stranger');

    expect(await stranger.list()).toEqual([]);
    await expect(stranger.update({ id, name: 'Taken over' })).rejects.toThrow(
      SecretProviderNotFoundError
    );
    await expect(stranger.test({ id })).rejects.toThrow(SecretProviderNotFoundError);
    await expect(stranger.delete({ id })).rejects.toThrow(SecretProviderNotFoundError);
    expect(await getStored(id, 'owner')).toMatchObject({ name: 'AWS Production' });
  });

  it('counts the providers of a space and refuses one more once it holds the maximum', async () => {
    const spaceId = 'full';
    await getClient(spaceId).create(createAwsSsmProviderRequest());
    await getClient(spaceId).create(createAwsSsmProviderRequest());
    const { storage } = createStorage(spaceId);
    expect(await storage.count()).toBe(2);
    expect(await createStorage('empty').storage.count()).toBe(0);

    // Storing the maximum for real would take too long, so only the count is replaced.
    jest.spyOn(storage, 'count').mockResolvedValueOnce(SECRET_PROVIDERS_MAX_PER_SPACE);
    await expect(
      createSecretProvidersClient({
        storage,
        createHttp: unusedHttp,
        logger: clientLogger,
        profileId: null,
      }).create(createAwsSsmProviderRequest({ id: 'one-too-many' }))
    ).rejects.toThrow(SecretValidationError);
    expect(await getStored('one-too-many', spaceId)).toBeUndefined();
  });

  it('signs the test of the provider with the decrypted credentials', async () => {
    const { storage } = createStorage();
    const { createHttp, requests } = createCannedHttp(
      respondWith({ data: AWS_CALLER_IDENTITY_RESPONSE })
    );
    const client = createSecretProvidersClient({
      storage,
      createHttp,
      logger: clientLogger,
      profileId: null,
    });
    const { id } = await client.create(createAwsSsmProviderRequest({ id: 'tested' }));

    await expect(client.test({ id })).resolves.toEqual({ ok: true });

    expect(requests).toHaveLength(1);
    expect(String(requests[0].headers.Authorization)).toContain(
      `Credential=${AWS_SSM_CREDENTIALS.accessKeyId}/`
    );
  });

  it('sends the requests of a provider with the network settings of connectors', async () => {
    const client = getClient();
    const { id } = await client.create(createAwsSsmProviderRequest({ id: 'not-allowed' }));

    // The connectors plugin allows one host, so the request to AWS is refused before it is sent.
    await expect(client.test({ id })).resolves.toEqual({
      ok: false,
      message: expect.stringContaining('xpack.actions.allowedHosts'),
    });
  });

  describe('update', () => {
    it('keeps the credentials readable when the config they are bound to changes', async () => {
      const client = getClient();
      const { id } = await client.create(createAwsSsmProviderRequest({ id: 'moved' }));

      await client.update({ id, config: { region: 'us-east-1' } });

      expect(await getStored(id)).toMatchObject({
        config: { region: 'us-east-1' },
        credentials: AWS_SSM_CREDENTIALS,
      });
    });

    it('replaces the credentials and keeps the rest', async () => {
      const client = getClient();
      const { id } = await client.create(
        createAwsSsmProviderRequest({ id: 'rotated', description: 'Production' })
      );

      await client.update({ id, credentials: NEW_CREDENTIALS });

      expect(await getStored(id)).toMatchObject({
        name: 'AWS Production',
        description: 'Production',
        config: AWS_SSM_CONFIG,
        credentials: NEW_CREDENTIALS,
      });
    });

    it('cannot read the credentials of a provider whose config was changed in Elasticsearch, until they are replaced', async () => {
      const client = getClient();
      const { id, createdAt } = await client.create(
        createAwsSsmProviderRequest({ id: 'tampered' })
      );
      // Stands for someone who points the stored credentials at another Region.
      await tamper(id, { config: { region: 'us-east-1' } });

      await expect(client.test({ id })).rejects.toThrow(SecretProviderUndecryptableError);
      await expect(client.update({ id, name: 'AWS Prod' })).rejects.toThrow(
        SecretProviderUndecryptableError
      );
      await client.update({ id, credentials: NEW_CREDENTIALS });

      expect(await getStored(id)).toMatchObject({ createdAt, credentials: NEW_CREDENTIALS });
    });

    it('cannot read the credentials of a provider whose auth type was changed in Elasticsearch', async () => {
      const client = getClient();
      const { id } = await client.create(createAwsSsmProviderRequest({ id: 'reinterpreted' }));
      // Stands for someone who makes the stored credentials pass for those of another auth type.
      await tamper(id, { authType: 'aws_iam_role' });

      await expect(client.test({ id })).rejects.toThrow(SecretProviderUndecryptableError);
    });

    it('records the profile id of who created the provider and of who updated it', async () => {
      const id = 'attributed';
      const creatorRequest = httpServerMock.createKibanaRequest({ spaceId: DEFAULT_SPACE_ID });
      const updaterRequest = httpServerMock.createKibanaRequest({ spaceId: DEFAULT_SPACE_ID });
      const users = new Map([
        [creatorRequest, mockAuthenticatedUser({ username: 'alice', profile_uid: 'u_alice_0' })],
        [updaterRequest, mockAuthenticatedUser({ username: 'bob', profile_uid: 'u_bob_0' })],
      ]);
      const getRealUser = pluginCore.security.authc.getCurrentUser.bind(pluginCore.security.authc);
      // Stands for authentication, which these requests do not go through.
      jest
        .spyOn(pluginCore.security.authc, 'getCurrentUser')
        .mockImplementation((request) => users.get(request) ?? getRealUser(request));

      const created = await secrets
        .getProvidersClient({ request: creatorRequest })
        .create(createAwsSsmProviderRequest({ id }));
      await secrets
        .getProvidersClient({ request: updaterRequest })
        .update({ id, name: 'AWS Prod' });

      expect(await getStored(id)).toMatchObject({
        createdBy: 'u_alice_0',
        createdAt: created.createdAt,
        updatedBy: 'u_bob_0',
      });
    });

    it('reports a provider deleted during the update as not found', async () => {
      const id = 'deleted-meanwhile';
      await getClient().create(createAwsSsmProviderRequest({ id }));
      const client = createClientRacedBy(() => getClient().delete({ id }));

      await expect(client.update({ id, name: 'AWS Prod' })).rejects.toThrow(
        SecretProviderNotFoundError
      );
    });

    it('refuses to overwrite a provider changed during the update', async () => {
      const id = 'changed-meanwhile';
      await getClient().create(createAwsSsmProviderRequest({ id }));
      const client = createClientRacedBy(() => getClient().update({ id, name: 'Changed first' }));

      await expect(client.update({ id, name: 'Changed second' })).rejects.toThrow(
        SecretProviderConflictError
      );
      expect(await getStored(id)).toMatchObject({ name: 'Changed first' });
    });
  });

  describe('a provider stored with a type this Kibana does not have', () => {
    it('is left out of the list with a warning, still counts, cannot be read, and can be deleted', async () => {
      const spaceId = DEFAULT_SPACE_ID;
      const before = await createStorage(spaceId).storage.count();
      const client = getClient(spaceId);
      const { id: unknownId } = await client.create(
        createAwsSsmProviderRequest({ id: 'from-the-future' })
      );
      const { id: knownId } = await client.create(
        createAwsSsmProviderRequest({ id: 'from-today' })
      );
      // Stands for a provider that a newer Kibana created.
      await tamper(unknownId, { type: 'gcp_secret_manager' });
      const { storage, logger } = createStorage(spaceId);

      const listed = await storage.list();

      expect(listed.map(({ id }) => id)).toContain(knownId);
      expect(listed.map(({ id }) => id)).not.toContain(unknownId);
      expect(logger.warn).toHaveBeenCalledWith(
        `Secret provider "${unknownId}" of space "${spaceId}" is left out of the list: Unknown secret provider type "gcp_secret_manager"`
      );
      expect(await storage.count()).toBe(before + 2);
      await expect(storage.get({ id: unknownId })).rejects.toThrow(
        `Secret provider "${unknownId}" is not stored as its type requires`
      );
      await expect(client.create(createAwsSsmProviderRequest({ id: unknownId }))).rejects.toThrow(
        SecretProviderAlreadyExistsError
      );

      await client.delete({ id: unknownId });

      expect(await storage.count()).toBe(before + 1);
    });
  });
});
