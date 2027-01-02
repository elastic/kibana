/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import nodeCrypto from '@elastic/node-crypto';
import { URL } from 'url';

import type {
  ElasticsearchClient,
  SavedObjectsClientContract,
  StartServicesAccessor,
} from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { createOlsTestExtension } from '@kbn/core-saved-objects-api-server-mocks';
import { isSavedObjectErrorResult, MAIN_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';
import {
  createRootWithCorePlugins,
  createTestServers,
  type TestElasticsearchUtils,
} from '@kbn/core-test-helpers-kbn-server';
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-shared';
import type { Principal } from '@kbn/ols';
import { FIXTURE_POLICY } from '@kbn/ols/src/__fixtures__';
import { systemIndicesSuperuser } from '@kbn/test';

import { EncryptedSavedObjectsService } from '../../server/crypto';
import { setupSavedObjects } from '../../server/saved_objects';

const TYPE = 'ols_encrypted';
const OWNER: Principal = { type: 'user', id: 'u_owner' };
/** Nobody without a principal can view the object. */
const PRIVATE_ACL = { version: 1, owner: OWNER, general: { access: 'none' }, entries: [] };
/** Everybody can view and use the object. */
const RUN_ONLY_ACL = { version: 1, owner: OWNER, general: { access: 'use' }, entries: [] };

interface Attributes {
  title: string;
  secret: string;
  exposed: string;
}
const attributesOf = (title: string): Attributes => ({
  title,
  secret: `secret of ${title}`,
  exposed: `exposed of ${title}`,
});

/**
 * Checks that object-level security (OLS) on Saved Objects reads works with a type whose
 * attributes are encrypted. No plugin registers an OLS extension yet, so a scoped client gets
 * Core's fail-closed extension, which applies general access only. The encryption extension and
 * the encrypted saved objects client are the ones the plugin registers.
 */
describe('object-level security on reads of an encrypted type', () => {
  let root: ReturnType<typeof createRootWithCorePlugins>;
  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;
  let service: EncryptedSavedObjectsService;
  let client: SavedObjectsClientContract;
  let esoClient: EncryptedSavedObjectsClient;
  let startServices: Awaited<ReturnType<StartServicesAccessor>>;
  /** Object IDs by title. The plugin enforces random IDs for encrypted types. */
  const ids: Record<'visible' | 'hidden' | 'default', string> = {
    visible: '',
    hidden: '',
    default: '',
  };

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
      hidden: false,
      namespaceType: 'multiple-isolated',
      mappings: { dynamic: false, properties: { title: { type: 'text' } } },
      accessPolicy: FIXTURE_POLICY,
    });

    const logger = loggingSystemMock.createLogger();
    service = new EncryptedSavedObjectsService({
      logger,
      primaryCrypto: nodeCrypto({ encryptionKey: 'a'.repeat(32) }),
    });
    service.registerType({
      type: TYPE,
      attributesToEncrypt: new Set(['secret', { key: 'exposed', dangerouslyExposeValue: true }]),
    });
    const getEsoClient = setupSavedObjects({
      service,
      savedObjects: setup.savedObjects,
      getStartServices: async () => startServices,
      logger,
    });

    const start = await root.start();
    startServices = [start, {}, {}] as unknown as Awaited<ReturnType<StartServicesAccessor>>;
    esClient = start.elasticsearch.client.asInternalUser;
    // A scoped client reads as the request's user, who needs access to the Saved Objects indices.
    const { username, password } = systemIndicesSuperuser;
    const credentials = Buffer.from(`${username}:${password}`).toString('base64');
    client = start.savedObjects.getScopedClient(
      httpServerMock.createKibanaRequest({ headers: { authorization: `Basic ${credentials}` } })
    );
    esoClient = getEsoClient();

    for (const title of Object.keys(ids) as Array<keyof typeof ids>) {
      ids[title] = (await client.create<Attributes>(TYPE, attributesOf(title))).id;
    }
    await setAcl(ids.visible, RUN_ONLY_ACL);
    await setAcl(ids.hidden, PRIVATE_ACL);
  });

  afterAll(async () => {
    await root?.shutdown();
    await esServer?.stop();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('decrypts an object the caller can view, and reports a hidden one as not found without decrypting it', async () => {
    const decrypt = jest.spyOn(service, 'stripOrDecryptAttributes');

    // A failed decryption would strip the exposed attribute.
    const visible = await client.get<Attributes>(TYPE, ids.visible);
    expect(visible.attributes).toEqual({ title: 'visible', exposed: 'exposed of visible' });

    await expect(client.get(TYPE, ids.hidden)).rejects.toMatchObject({
      output: { statusCode: 404 },
    });
    expect(decrypt.mock.calls.map(([descriptor]) => descriptor.id)).toEqual([ids.visible]);
  });

  it('replaces a hidden object with not found in a bulk read, and decrypts the others', async () => {
    const { saved_objects: objects } = await client.bulkGet<Attributes>(
      Object.values(ids).map((id) => ({ type: TYPE, id }))
    );

    expect(
      objects.map((object) =>
        isSavedObjectErrorResult(object)
          ? [object.id, object.error.statusCode]
          : [object.id, object.attributes.exposed]
      )
    ).toEqual([
      [ids.visible, 'exposed of visible'],
      [ids.hidden, 404],
      [ids.default, 'exposed of default'],
    ]);
  });

  it('leaves hidden objects out of find, and decrypts the rest', async () => {
    const { saved_objects: objects } = await client.find<Attributes>({ type: TYPE });

    expect(
      objects
        .map(({ id, attributes }) => [id, attributes.exposed])
        .sort(([, a], [, b]) => (a < b ? -1 : 1))
    ).toEqual([
      [ids.default, 'exposed of default'],
      [ids.visible, 'exposed of visible'],
    ]);
  });

  // The ACL is a root field, so it is not part of the additional authenticated data. Setting it
  // leaves the encrypted attributes readable. Reads as the internal user are a system path, so
  // they apply no OLS.
  it('still decrypts a hidden object for a read as the internal user', async () => {
    const hidden = await esoClient.getDecryptedAsInternalUser<Attributes>(TYPE, ids.hidden);

    expect(hidden.attributes).toEqual(attributesOf('hidden'));
  });

  // An access change rewrites the whole document. It must keep the encrypted attributes and
  // everything they are bound to exactly as stored, so that they still decrypt.
  it('still decrypts an object after its access is changed', async () => {
    const { id } = await client.create<Attributes>(TYPE, attributesOf('changed'));
    await setAcl(id, RUN_ONLY_ACL);
    // A grant in a dotted root key is part of the stored ACL, and the change removes it.
    await esClient.update({
      index: MAIN_SAVED_OBJECT_INDEX,
      id: `${TYPE}:${id}`,
      doc: {
        'acl.entries': [
          { type: 'user', id: 'u_grantee', access: 'use', added_at: '2020-01-01T00:00:00.000Z' },
        ],
      },
      refresh: 'wait_for',
    });
    // Core's fail-closed extension refuses every access change, so the owner changes access
    // through a repository whose test extension decides for the owner.
    const asOwner = startServices[0].savedObjects.createInternalRepository([], {
      olsExtension: createOlsTestExtension({
        typeRegistry: startServices[0].savedObjects.getTypeRegistry(),
        principal: OWNER,
      }),
    });
    const { version } = await asOwner.get(TYPE, id);

    await asOwner.changeAcl(
      TYPE,
      id,
      { kind: 'replace', general: { access: 'none' }, entries: [] },
      { version: version! }
    );

    const { _source: source = {} } = await esClient.get<Record<string, unknown>>({
      index: MAIN_SAVED_OBJECT_INDEX,
      id: `${TYPE}:${id}`,
    });
    expect(source.acl).toEqual({ version: 1, owner: OWNER, general: { access: 'none' } });
    expect(Object.keys(source).filter((key) => key.startsWith('acl.'))).toEqual([]);
    const changed = await esoClient.getDecryptedAsInternalUser<Attributes>(TYPE, id);
    expect(changed.attributes).toEqual(attributesOf('changed'));
  });
});
