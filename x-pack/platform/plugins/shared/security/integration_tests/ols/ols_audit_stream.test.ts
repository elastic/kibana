/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { URL } from 'url';

import type {
  ElasticsearchClient,
  KibanaRequest,
  SavedObjectsServiceStart,
} from '@kbn/core/server';
import { SavedObjectsClient } from '@kbn/core/server';
import {
  coreMock,
  elasticsearchServiceMock,
  httpServerMock,
  httpServiceMock,
  loggingSystemMock,
  statusServiceMock,
} from '@kbn/core/server/mocks';
import { MAIN_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';
import {
  createRootWithCorePlugins,
  createTestServers,
  type TestElasticsearchUtils,
} from '@kbn/core-test-helpers-kbn-server';
import type { AccessPolicy } from '@kbn/ols';
import type { AuditEvent } from '@kbn/security-plugin-types-server';
import { systemIndicesSuperuser } from '@kbn/test';

import { licenseMock } from '../../common/licensing/index.mock';
import { AuditService } from '../../server/audit/audit_service';
import { Actions } from '../../server/authorization';
import { checkPrivilegesFactory } from '../../server/authorization/check_privileges';
import { checkSavedObjectsPrivilegesWithRequestFactory } from '../../server/authorization/check_saved_objects_privileges';
import { OlsService } from '../../server/authorization/ols/ols_service';
import { ConfigSchema, createConfig } from '../../server/config';
import { SavedObjectsOlsExtension } from '../../server/saved_objects/saved_objects_ols_extension';
import { SavedObjectsSecurityExtension } from '../../server/saved_objects/saved_objects_security_extension';

const APPLICATION = 'kibana-.kibana';
const TYPE = 'ols_audit_widget';
const actions = new Actions();

const POLICY: AccessPolicy = {
  generalAccess: ['none', 'edit'],
  defaultGeneralAccess: 'edit',
  entryAccess: ['use'],
  operations: {
    view: { access: 'view', privileges: { savedObject: [{ type: TYPE, operation: 'get' }] } },
    edit: { access: 'edit', privileges: { savedObject: [{ type: TYPE, operation: 'update' }] } },
    delete: { access: 'edit', privileges: { savedObject: [{ type: TYPE, operation: 'delete' }] } },
  },
};

/**
 * Runs reads and writes through the real Saved Objects repository, with the Security plugin's real
 * security extension and OLS extension on the same request, and checks the audit stream that
 * the real audit service writes. Elasticsearch stores the objects. Only the privilege check is
 * mocked: it grants the request every privilege except recovery.
 */
describe('the audit stream of Saved Objects calls with object-level security', () => {
  let root: ReturnType<typeof createRootWithCorePlugins>;
  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;
  let savedObjects: SavedObjectsServiceStart;

  beforeAll(async () => {
    const { startES } = createTestServers({ adjustTimeout: (t: number) => jest.setTimeout(t) });
    esServer = await startES();
    const { hostname, port } = new URL(esServer.hosts[0]);

    root = createRootWithCorePlugins({ elasticsearch: { hosts: [`http://${hostname}:${port}`] } });
    await root.preboot();
    const setup = await root.setup();
    setup.savedObjects.registerType({
      name: TYPE,
      hidden: false,
      namespaceType: 'multiple-isolated',
      mappings: { dynamic: false, properties: { title: { type: 'text' } } },
      accessPolicy: POLICY,
    });
    const start = await root.start();
    savedObjects = start.savedObjects;
    esClient = start.elasticsearch.client.asInternalUser;

    // Only another user can view these objects.
    for (const id of ['hidden', 'hidden-2']) {
      await savedObjects.createInternalRepository().create(TYPE, { title: 'Hidden' }, { id });
      await esClient.update({
        index: MAIN_SAVED_OBJECT_INDEX,
        id: `${TYPE}:${id}`,
        doc: {
          acl: { version: 1, owner: { type: 'user', id: 'u_other' }, general: { access: 'none' } },
        },
        refresh: 'wait_for',
      });
    }
  });

  afterAll(async () => {
    await root?.shutdown();
    await esServer?.stop();
  });

  /** Builds the extensions that the Security plugin registers, for one request. */
  const createRepository = (request: KibanaRequest) => {
    // The audit service writes each event to its logger.
    const auditServiceLogger = loggingSystemMock.createLogger();
    auditServiceLogger.isLevelEnabled.mockReturnValue(true);
    const audit = new AuditService(auditServiceLogger).setup({
      license: licenseMock.create(),
      config: createConfig(
        ConfigSchema.validate({ audit: { enabled: true } }),
        loggingSystemMock.createLogger(),
        { isTLSEnabled: false }
      ).audit,
      logging: coreMock.createSetup().logging,
      status: statusServiceMock.createSetupContract(),
      http: httpServiceMock.createSetupContract(),
      getCurrentUser: jest
        .fn()
        .mockReturnValue({ username: 'user', roles: [], profile_uid: 'u_user' }),
      getSpaceId: jest.fn().mockReturnValue('default'),
      getSID: jest.fn().mockResolvedValue(undefined),
      recordAuditLoggingUsage: jest.fn(),
    });

    const clusterClient = elasticsearchServiceMock.createClusterClient();
    const scopedClusterClient = elasticsearchServiceMock.createScopedClusterClient();
    clusterClient.asScoped.mockReturnValue(scopedClusterClient);
    scopedClusterClient.asCurrentUser.security.hasPrivileges.mockResponseImplementation(
      (params) => {
        const [{ resources = [], privileges = [] }] = params?.application ?? [{}];
        const answers = Object.fromEntries(
          privileges.map((privilege) => [privilege, !privilege.endsWith('/manage_access_control')])
        );
        return {
          body: {
            has_all_requested: false,
            username: 'user',
            cluster: {},
            index: {},
            application: {
              [APPLICATION]: Object.fromEntries(resources.map((resource) => [resource, answers])),
            },
          },
        };
      }
    );

    const typeRegistry = savedObjects.getTypeRegistry();
    const services: { ols?: OlsService } = {};
    const { checkPrivilegesWithRequest, checkUserProfilesPrivileges } = checkPrivilegesFactory(
      actions,
      async () => clusterClient,
      APPLICATION,
      () => services.ols
    );
    services.ols = new OlsService({
      enabled: true,
      license: licenseMock.create(),
      spacesEnabled: false,
      clusterClient,
      authz: { actions, checkPrivilegesWithRequest, checkUserProfilesPrivileges },
      audit,
      policies: {
        getAccessPolicy: (type) => typeRegistry.getAccessPolicy(type),
        getAllTypes: () => typeRegistry.getAllTypes(),
      },
      userProfiles: {
        getCurrentProfileId: jest.fn().mockResolvedValue('u_user'),
        bulkGet: jest.fn(),
        getApiKeyProfileId: jest.fn(),
      },
      getAuthenticatedPrincipal: jest.fn().mockReturnValue({ type: 'user', username: 'user' }),
      hasSession: jest.fn().mockResolvedValue(false),
      serviceAccountExists: jest.fn().mockResolvedValue(true),
      logger: loggingSystemMock.createLogger(),
    });

    const auditLogger = audit.asScoped(request);
    const repository = savedObjects.createScopedRepository(request, [], {
      securityExtension: new SavedObjectsSecurityExtension({
        actions,
        auditLogger,
        errors: SavedObjectsClient.errors,
        checkPrivileges: checkSavedObjectsPrivilegesWithRequestFactory(
          checkPrivilegesWithRequest,
          () => undefined
        )(request),
        getCurrentUser: jest.fn(),
        typeRegistry,
      }),
      olsExtension: new SavedObjectsOlsExtension(
        services.ols.asScoped(request),
        auditLogger,
        loggingSystemMock.createLogger()
      ),
    });

    /** Returns the meta of each written event. */
    const getWrittenMeta = async () => {
      // The scoped audit logger writes after an await that nobody awaits.
      for (let i = 0; i < 10; i++) {
        await Promise.resolve();
      }
      return auditServiceLogger.info.mock.calls.map(([, meta]) => meta as AuditEvent | undefined);
    };

    /** Returns the action, outcome, error code, and trace ID of each written event. */
    const getWrittenEvents = async () =>
      (await getWrittenMeta()).map((meta) => ({
        action: meta?.event?.action,
        outcome: meta?.event?.outcome,
        errorCode: meta?.error?.code,
        traceId: meta?.trace?.id,
      }));

    /** Returns `action:outcome:objectId` for each written event, sorted. */
    const getWrittenObjectEvents = async () =>
      (await getWrittenMeta())
        .map(
          (meta) =>
            `${meta?.event?.action}:${meta?.event?.outcome}:${meta?.kibana?.saved_object?.id}`
        )
        .sort();

    return { repository, getWrittenEvents, getWrittenObjectEvents };
  };

  /**
   * Returns a request whose user can read and write the Saved Objects indices, because the
   * repository calls Elasticsearch as the request's user.
   */
  const createRequest = () => {
    const { username, password } = systemIndicesSuperuser;
    return httpServerMock.createKibanaRequest({
      headers: {
        authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
      },
    });
  };

  it('logs a hidden object as a failure with an OLS reason, then as an OLS denial', async () => {
    const request = createRequest();
    const { repository, getWrittenEvents } = createRepository(request);

    await expect(repository.get(TYPE, 'hidden')).rejects.toMatchObject({
      output: { statusCode: 404 },
    });

    // Both streams carry the request ID, so a reader can join them.
    expect(request.id).toEqual(expect.stringMatching(/.+/));
    expect(await getWrittenEvents()).toEqual([
      {
        action: 'saved_object_get',
        outcome: 'failure',
        errorCode: 'OlsDeniedError',
        traceId: request.id,
      },
      { action: 'ols_denied', outcome: 'failure', errorCode: undefined, traceId: request.id },
    ]);
  });

  it('logs a refused write of a hidden object like a read, and writes nothing', async () => {
    const request = createRequest();
    const { repository, getWrittenEvents } = createRepository(request);

    await expect(repository.update(TYPE, 'hidden', { title: 'Changed' })).rejects.toMatchObject({
      output: { statusCode: 404 },
    });

    expect(await getWrittenEvents()).toEqual([
      {
        action: 'saved_object_update',
        outcome: 'failure',
        errorCode: 'OlsDeniedError',
        traceId: request.id,
      },
      { action: 'ols_denied', outcome: 'failure', errorCode: undefined, traceId: request.id },
    ]);
    const { _source: source } = await esClient.get<{ [TYPE]: { title: string } }>({
      index: MAIN_SAVED_OBJECT_INDEX,
      id: `${TYPE}:hidden`,
    });
    expect(source?.[TYPE].title).toBe('Hidden');
  });

  it('logs the initial ACL of a new object, then the create, and stores the caller as owner', async () => {
    const request = createRequest();
    const { repository, getWrittenEvents } = createRepository(request);

    await repository.create(TYPE, { title: 'New' }, { id: 'created' });

    // `ols_create` is logged when the ACL is created. The create's own event is held in the audit
    // scope, and the repository writes it before Elasticsearch stores the object.
    expect(await getWrittenEvents()).toEqual([
      { action: 'ols_create', outcome: 'unknown', errorCode: undefined, traceId: request.id },
      {
        action: 'saved_object_create',
        outcome: 'unknown',
        errorCode: undefined,
        traceId: request.id,
      },
    ]);
    const { _source: source } = await esClient.get<{ acl: { owner: object } }>({
      index: MAIN_SAVED_OBJECT_INDEX,
      id: `${TYPE}:created`,
    });
    expect(source?.acl.owner).toEqual({ type: 'user', id: 'u_user' });
  });

  it('logs a refused delete of a hidden object like a read, and deletes nothing', async () => {
    const request = createRequest();
    const { repository, getWrittenEvents } = createRepository(request);

    await expect(repository.delete(TYPE, 'hidden')).rejects.toMatchObject({
      output: { statusCode: 404 },
    });

    expect(await getWrittenEvents()).toEqual([
      {
        action: 'saved_object_delete',
        outcome: 'failure',
        errorCode: 'OlsDeniedError',
        traceId: request.id,
      },
      { action: 'ols_denied', outcome: 'failure', errorCode: undefined, traceId: request.id },
    ]);
    const { found } = await esClient.get({ index: MAIN_SAVED_OBJECT_INDEX, id: `${TYPE}:hidden` });
    expect(found).toBe(true);
  });

  it('logs one failure and one OLS denial for each hidden object of a bulk write', async () => {
    const request = createRequest();
    const { repository, getWrittenObjectEvents } = createRepository(request);

    const { saved_objects: results } = await repository.bulkUpdate([
      { type: TYPE, id: 'hidden', attributes: { title: 'Changed' } },
      { type: TYPE, id: 'hidden-2', attributes: { title: 'Changed' } },
    ]);

    expect(
      results.map((result) => ('error' in result ? result.error?.statusCode : undefined))
    ).toEqual([404, 404]);
    expect(await getWrittenObjectEvents()).toEqual([
      'ols_denied:failure:hidden',
      'ols_denied:failure:hidden-2',
      'saved_object_update:failure:hidden',
      'saved_object_update:failure:hidden-2',
    ]);
  });

  it('logs a create at a hidden, taken ID as attempted, with no OLS event', async () => {
    const request = createRequest();
    const { repository, getWrittenEvents } = createRepository(request);

    // Without overwrite, a taken ID is a plain conflict. OLS makes no decision, so it logs nothing.
    await expect(
      repository.create(TYPE, { title: 'Mine' }, { id: 'hidden' })
    ).rejects.toMatchObject({ output: { statusCode: 409 } });

    expect(await getWrittenEvents()).toEqual([
      {
        action: 'saved_object_create',
        outcome: 'unknown',
        errorCode: undefined,
        traceId: request.id,
      },
    ]);
  });
});
