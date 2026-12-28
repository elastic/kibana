/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { URL } from 'url';

import type {
  ElasticsearchClient,
  IClusterClient,
  SavedObjectsClientContract,
  SavedObjectsServiceStart,
} from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import {
  isSavedObjectErrorResult,
  MAIN_SAVED_OBJECT_INDEX,
  SECURITY_EXTENSION_ID,
} from '@kbn/core-saved-objects-server';
import {
  createRootWithCorePlugins,
  createTestServers,
  type TestElasticsearchUtils,
} from '@kbn/core-test-helpers-kbn-server';
import { FIXTURE_POLICY } from '@kbn/ols/src/__fixtures__';

import { licenseMock } from '../../common/licensing/index.mock';
import { auditServiceMock } from '../../server/audit/mocks';
import { Actions } from '../../server/authorization';
import { checkPrivilegesFactory } from '../../server/authorization/check_privileges';
import { checkSavedObjectsPrivilegesWithRequestFactory } from '../../server/authorization/check_saved_objects_privileges';
import { OlsService } from '../../server/authorization/ols/ols_service';
import { setupSavedObjects } from '../../server/saved_objects';

const APPLICATION = 'kibana-.kibana';
const TYPE = 'ols_no_credentials_widget';
const OWNER = { type: 'user', id: 'u_owner' };
/** Only the owner can view the object. */
const PRIVATE_ACL = { version: 1, owner: OWNER, general: { access: 'none' }, entries: [] };
/** Everybody can view and use the object. */
const SHARED_ACL = { version: 1, owner: OWNER, general: { access: 'use' }, entries: [] };

/**
 * Checks object-level security (OLS) for a request that carries no credentials, such as the fake
 * request a plugin builds for a public route or for incoming events. Such a request acts as
 * nobody, so only general access can let it view an object.
 *
 * The clients come from the Security plugin's real Saved Objects setup: its client factory and its
 * OLS extension, with OLS enabled. Privilege checks go to Elasticsearch, which has security
 * enabled. Only the principal lookups are stubbed, to answer what they answer for a request
 * without credentials: nobody.
 */
describe('object-level security for a request without credentials', () => {
  let root: ReturnType<typeof createRootWithCorePlugins>;
  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;
  let savedObjects: SavedObjectsServiceStart;

  const setAcl = (id: string, acl: object) =>
    esClient.update({
      index: MAIN_SAVED_OBJECT_INDEX,
      id: `${TYPE}:${id}`,
      doc: { acl },
      refresh: 'wait_for',
    });

  beforeAll(async () => {
    const { startES } = createTestServers({ adjustTimeout: (t: number) => jest.setTimeout(t) });
    esServer = await startES();
    const { hostname, port } = new URL(esServer.hosts[0]);

    root = createRootWithCorePlugins({ elasticsearch: { hosts: [`http://${hostname}:${port}`] } });
    await root.preboot();
    const setup = await root.setup();
    setup.savedObjects.registerType({
      name: TYPE,
      hidden: true,
      namespaceType: 'multiple-isolated',
      mappings: { dynamic: false, properties: { title: { type: 'text' } } },
      accessPolicy: FIXTURE_POLICY,
    });

    const actions = new Actions();
    const license = licenseMock.create();
    license.isLicenseAvailable.mockReturnValue(true);
    const logger = loggingSystemMock.createLogger();

    // The Security plugin creates its OLS service and gets the cluster client when it starts.
    const services: { ols?: OlsService } = {};
    let resolveClusterClient: (client: IClusterClient) => void = () => {};
    const clusterClient = new Promise<IClusterClient>((resolve) => {
      resolveClusterClient = resolve;
    });
    const { checkPrivilegesWithRequest, checkUserProfilesPrivileges } = checkPrivilegesFactory(
      actions,
      () => clusterClient,
      APPLICATION,
      () => services.ols
    );
    setupSavedObjects({
      audit: auditServiceMock.create(),
      authz: {
        mode: { useRbacForRequest: () => true },
        actions,
        checkSavedObjectsPrivilegesWithRequest: checkSavedObjectsPrivilegesWithRequestFactory(
          checkPrivilegesWithRequest,
          () => undefined
        ),
      },
      savedObjects: setup.savedObjects,
      getCurrentUser: () => null,
      olsEnabled: true,
      license,
      getOlsService: () => services.ols!,
      logger,
    });

    const start = await root.start();
    savedObjects = start.savedObjects;
    esClient = start.elasticsearch.client.asInternalUser;
    resolveClusterClient(start.elasticsearch.client);
    const typeRegistry = savedObjects.getTypeRegistry();
    services.ols = new OlsService({
      enabled: true,
      license,
      spacesEnabled: false,
      clusterClient: start.elasticsearch.client,
      authz: { actions, checkPrivilegesWithRequest, checkUserProfilesPrivileges },
      audit: auditServiceMock.create(),
      policies: {
        getAccessPolicy: (type) => typeRegistry.getAccessPolicy(type),
        getAllTypes: () => typeRegistry.getAllTypes(),
      },
      userProfiles: {
        getCurrentProfileId: jest.fn().mockResolvedValue(null),
        bulkGet: jest.fn(),
        getApiKeyProfileId: jest.fn().mockResolvedValue(undefined),
      },
      getAuthenticatedPrincipal: jest.fn().mockReturnValue(null),
      hasSession: jest.fn().mockResolvedValue(false),
      serviceAccountExists: jest.fn().mockResolvedValue(true),
      logger,
    });

    const repository = savedObjects.createInternalRepository([TYPE]);
    for (const id of ['private', 'shared', 'unset']) {
      await repository.create(TYPE, { title: id }, { id, refresh: 'wait_for' });
    }
    await setAcl('private', PRIVATE_ACL);
    await setAcl('shared', SHARED_ACL);
  });

  afterAll(async () => {
    await root?.shutdown();
    await esServer?.stop();
  });

  /** Returns a client without the security extension, on a request without credentials. */
  const createClient = (): SavedObjectsClientContract =>
    savedObjects.getScopedClient(kibanaRequestFactory({ headers: {}, path: '/' }), {
      excludedExtensions: [SECURITY_EXTENSION_ID],
      includedHiddenTypes: [TYPE],
    });

  it('reads an object that anybody can view, and an object without an ACL', async () => {
    const client = createClient();

    await expect(client.get(TYPE, 'shared')).resolves.toMatchObject({ id: 'shared' });
    await expect(client.get(TYPE, 'unset')).resolves.toMatchObject({ id: 'unset' });
  });

  it('reports an object that only its owner can view as not found', async () => {
    await expect(createClient().get(TYPE, 'private')).rejects.toMatchObject({
      output: { statusCode: 404 },
    });
  });

  it('reports an object that only its owner can view as not found in a bulk read', async () => {
    const { saved_objects: objects } = await createClient().bulkGet([
      { type: TYPE, id: 'private' },
      { type: TYPE, id: 'shared' },
    ]);

    const statusCodes = objects.map((object) => ({
      id: object.id,
      statusCode: isSavedObjectErrorResult(object) ? object.error.statusCode : undefined,
    }));
    expect(statusCodes).toEqual([
      { id: 'private', statusCode: 404 },
      { id: 'shared', statusCode: undefined },
    ]);
  });

  it('leaves an object that only its owner can view out of a search', async () => {
    const { saved_objects: objects } = await createClient().find({ type: TYPE });

    expect(objects.map(({ id }) => id).sort()).toEqual(['shared', 'unset']);
  });
});
