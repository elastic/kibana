/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Readable } from 'stream';
import { URL } from 'url';
import { createConcatStream, createPromiseFromStreams } from '@kbn/utils';
import { FIXTURE_POLICY } from '@kbn/ols/src/__fixtures__';
import { systemIndicesSuperuser } from '@kbn/test';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { SavedObject, SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import {
  MAIN_SAVED_OBJECT_INDEX,
  type ISavedObjectsExporter,
  type ISavedObjectsImporter,
} from '@kbn/core-saved-objects-server';
import type { Root } from '@kbn/core-root-server-internal';
import {
  createRootWithCorePlugins,
  createTestServers,
  type TestElasticsearchUtils,
} from '@kbn/core-test-helpers-kbn-server';

const TYPE = 'acl_import_export';
const OWNER = { type: 'user', id: 'u_owner' };
/** Nobody without a principal can view the object. */
const PRIVATE_ACL = { version: 1, owner: OWNER, general: { access: 'none' }, entries: [] };
/** Everybody can view and use the object. */
const RUN_ONLY_ACL = { version: 1, owner: OWNER, general: { access: 'use' }, entries: [] };
/** Everybody can edit the object, and one grantee is named. */
const EDITABLE_ACL = {
  version: 1,
  owner: OWNER,
  general: { access: 'edit' },
  entries: [{ type: 'user', id: 'u_grantee', access: 'use', added_at: '2026-10-21T00:00:00Z' }],
};

/**
 * Checks that an access control list (ACL) never leaves Kibana in an export file and never enters
 * it from an import file. The test runs Core without the Security plugin, so a scoped client gets
 * Core's fail-closed object-level security (OLS) extension, which applies general access only.
 *
 * Which access a new object gets is not covered here.
 */
describe('ACLs in Saved Objects import and export', () => {
  let root: Root;
  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;
  let client: SavedObjectsClientContract;
  let exporter: ISavedObjectsExporter;
  let importer: ISavedObjectsImporter;
  // The exporter and the scoped client read as this request's user, who needs access to the
  // Saved Objects indices.
  const { username, password } = systemIndicesSuperuser;
  const request = httpServerMock.createKibanaRequest({
    headers: {
      authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
    },
  });

  const setAcl = (id: string, acl: object) =>
    esClient.update({
      index: MAIN_SAVED_OBJECT_INDEX,
      id: `${TYPE}:${id}`,
      doc: { acl },
      refresh: 'wait_for',
    });

  const getRawSource = async (id: string) =>
    (await esClient.get({ index: MAIN_SAVED_OBJECT_INDEX, id: `${TYPE}:${id}` }))._source as Record<
      string,
      unknown
    >;

  const exportByTypes = async () =>
    createPromiseFromStreams<Array<SavedObject<unknown>>>([
      await exporter.exportByTypes({ request, types: [TYPE], excludeExportDetails: true }),
      createConcatStream([]),
    ]);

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
      management: { importableAndExportable: true },
      accessPolicy: FIXTURE_POLICY,
    });

    const start = await root.start();
    esClient = start.elasticsearch.client.asInternalUser;
    client = start.savedObjects.getScopedClient(request);
    exporter = start.savedObjects.createExporter(client);
    importer = start.savedObjects.createImporter(client);

    await client.create(
      TYPE,
      { title: 'visible' },
      { id: 'visible', references: [{ type: TYPE, id: 'hidden', name: 'hidden' }] }
    );
    await client.create(TYPE, { title: 'hidden' }, { id: 'hidden' });
    await setAcl('visible', RUN_ONLY_ACL);
    await setAcl('hidden', PRIVATE_ACL);
  });

  afterAll(async () => {
    await root?.shutdown();
    await esServer?.stop();
  });

  it('exports the objects the caller can view, without their ACLs', async () => {
    const exported = await exportByTypes();

    expect(exported.map(({ id }) => id)).toEqual(['visible']);
    expect(exported[0]).not.toHaveProperty('acl');
    // The ACL is still stored. Only the file leaves it out.
    expect(await getRawSource('visible')).toHaveProperty('acl');
  });

  it('fails an export that names an object the caller cannot view, as for a missing object', async () => {
    await expect(
      exporter.exportByObjects({ request, objects: [{ type: TYPE, id: 'hidden' }] })
    ).rejects.toMatchObject({ type: 'object-fetch-error' });
  });

  it('lists a reference to an object the caller cannot view only as a missing reference', async () => {
    const exported = await createPromiseFromStreams<unknown[]>([
      await exporter.exportByObjects({
        request,
        objects: [{ type: TYPE, id: 'visible' }],
        includeReferencesDeep: true,
      }),
      createConcatStream([]),
    ]);
    const details = exported.pop();

    expect((exported as SavedObject[]).map(({ id }) => id)).toEqual(['visible']);
    expect(details).toMatchObject({
      missingRefCount: 1,
      missingReferences: [{ type: TYPE, id: 'hidden' }],
    });
  });

  it('never stores the ACL that an import file carries', async () => {
    const result = await importer.import({
      readStream: Readable.from([
        {
          type: TYPE,
          id: 'imported',
          attributes: { title: 'imported' },
          references: [],
          acl: PRIVATE_ACL,
        },
      ]),
      overwrite: false,
      createNewCopies: false,
    });

    expect(result).toMatchObject({ success: true, successCount: 1 });
    expect(await getRawSource('imported')).not.toHaveProperty('acl');
    // Without an ACL, general access applies, so the importer can view the object.
    expect((await exportByTypes()).map(({ id }) => id)).toEqual(
      expect.arrayContaining(['imported', 'visible'])
    );
  });

  it('keeps the stored ACL when an import overwrites an object, whatever ACL the file carries', async () => {
    await client.create(TYPE, { title: 'stored' }, { id: 'overwritten' });
    await setAcl('overwritten', EDITABLE_ACL);

    const result = await importer.import({
      readStream: Readable.from([
        {
          type: TYPE,
          id: 'overwritten',
          attributes: { title: 'from the file' },
          references: [],
          acl: PRIVATE_ACL,
        },
      ]),
      overwrite: true,
      createNewCopies: false,
    });

    expect(result).toMatchObject({ success: true, successCount: 1 });
    const source = await getRawSource('overwritten');
    expect(source[TYPE]).toEqual({ title: 'from the file' });
    expect(source.acl).toEqual(EDITABLE_ACL);
  });

  it('ignores the initial access that an import file requests', async () => {
    await client.create(TYPE, { title: 'stored' }, { id: 'requested-overwrite' });
    await setAcl('requested-overwrite', EDITABLE_ACL);
    const initialAcl = {
      general: { access: 'none' },
      entries: [{ type: 'user', id: 'u_grantee', access: 'use' }],
    };

    const result = await importer.import({
      readStream: Readable.from([
        {
          type: TYPE,
          id: 'requested-new',
          attributes: { title: 'imported' },
          references: [],
          initialAcl,
        },
        {
          type: TYPE,
          id: 'requested-overwrite',
          attributes: { title: 'from the file' },
          references: [],
          initialAcl,
        },
      ]),
      overwrite: true,
      createNewCopies: false,
    });

    // A file never sets who can use an imported object. A new object gets the access that any
    // other create gets, and an overwrite keeps the stored ACL.
    expect(result).toMatchObject({ success: true, successCount: 2 });
    expect(await getRawSource('requested-new')).not.toHaveProperty('acl');
    const overwritten = await getRawSource('requested-overwrite');
    expect(overwritten[TYPE]).toEqual({ title: 'from the file' });
    expect(overwritten.acl).toEqual(EDITABLE_ACL);
  });
});
