/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { URL } from 'url';
import type { AccessPolicy, GeneralAccess } from '@kbn/ols';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { ISavedObjectsRepository } from '@kbn/core-saved-objects-api-server';
import { createFailClosedOlsExtension } from '@kbn/core-saved-objects-api-server-internal/src/lib/fail_closed_ols_extension';
import { MAIN_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';
import type { Root } from '@kbn/core-root-server-internal';
import {
  createRootWithCorePlugins,
  createTestServers,
  type TestElasticsearchUtils,
} from '@kbn/core-test-helpers-kbn-server';

const TYPE = 'acl_repository';
const OWNER = { type: 'user', id: 'u_owner' };

/** Anybody can edit an object with general access `edit`, and nobody can see one with `none`. */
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

/** The Elasticsearch write methods that the repository sends its final write with. */
type WriteMethod = 'index' | 'create' | 'delete' | 'bulk';

/**
 * Proves that the repository's writes are bound to the document they read, against a real
 * Elasticsearch. Each race lets the repository read and decide, then runs a competing change just
 * before the repository's own write reaches Elasticsearch. The write must then fail with a
 * conflict, and the competing change must survive.
 *
 * The OLS extension is Core's fail-closed extension. It decides without a principal, so an object
 * with general access `edit` is open to everybody, and one with `none` is hidden from everybody.
 */
describe('races in Saved Objects writes with object-level security', () => {
  let root: Root;
  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;
  /** A repository with the OLS extension. */
  let repository: ISavedObjectsRepository;
  /** A repository without an OLS extension, as `createInternalRepository` builds by default. */
  let repositoryWithoutOls: ISavedObjectsRepository;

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
    esClient = start.elasticsearch.client.asInternalUser;
    repository = start.savedObjects.createInternalRepository([], {
      olsExtension: createFailClosedOlsExtension(start.savedObjects.getTypeRegistry()),
    });
    repositoryWithoutOls = start.savedObjects.createInternalRepository();
  });

  afterAll(async () => {
    await root?.shutdown();
    await esServer?.stop();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /** Sets the general access of a stored object, as a concurrent access change would. */
  const setGeneralAccess = (id: string, access: GeneralAccess) =>
    esClient.update({
      index: MAIN_SAVED_OBJECT_INDEX,
      id: `${TYPE}:${id}`,
      doc: { acl: { version: 1, owner: OWNER, general: { access } } },
      refresh: 'wait_for',
    });

  /** Stores an object with the given general access. */
  const seed = async (id: string, access: GeneralAccess) => {
    await repositoryWithoutOls.create(TYPE, { title: 'Original' }, { id, overwrite: true });
    await setGeneralAccess(id, access);
  };

  /** Returns the stored document, or `undefined` when there is none. */
  const getStored = async (id: string) => {
    const { found, _source: source } = await esClient.get<{
      acl?: { owner: object; general: { access: string } };
      [TYPE]: { title: string };
    }>({ index: MAIN_SAVED_OBJECT_INDEX, id: `${TYPE}:${id}` }, { ignore: [404] });
    return found ? source : undefined;
  };

  /**
   * Runs `competing` once, just before the next call of `method` reaches Elasticsearch. The
   * repository has read and decided by then, so `competing` lands between its read and its write.
   */
  const raceBefore = (method: WriteMethod, competing: () => Promise<unknown>) => {
    const original = esClient[method].bind(esClient) as (...args: unknown[]) => Promise<unknown>;
    jest.spyOn(esClient, method).mockImplementationOnce((async (...args: unknown[]) => {
      await competing();
      return original(...args);
    }) as never);
  };

  const STALE_CONFLICT = { output: { statusCode: 409, payload: { metadata: { isStale: true } } } };

  it('refuses an overwrite when access changed after the read', async () => {
    await seed('overwrite', 'edit');
    raceBefore('index', () => setGeneralAccess('overwrite', 'none'));

    await expect(
      repository.create(TYPE, { title: 'Changed' }, { id: 'overwrite', overwrite: true })
    ).rejects.toMatchObject(STALE_CONFLICT);

    expect(await getStored('overwrite')).toMatchObject({
      acl: { general: { access: 'none' } },
      [TYPE]: { title: 'Original' },
    });
  });

  it('refuses a versioned update when access changed after the read', async () => {
    await seed('versioned-update', 'edit');
    const { version } = await repository.get(TYPE, 'versioned-update');
    raceBefore('index', () => setGeneralAccess('versioned-update', 'none'));

    await expect(
      repository.update(TYPE, 'versioned-update', { title: 'Changed' }, { version })
    ).rejects.toMatchObject(STALE_CONFLICT);

    expect(await getStored('versioned-update')).toMatchObject({
      acl: { general: { access: 'none' } },
      [TYPE]: { title: 'Original' },
    });
  });

  it('decides an update again on retry, so a revoked object is reported as missing', async () => {
    await seed('update', 'edit');
    raceBefore('index', () => setGeneralAccess('update', 'none'));

    // The first attempt conflicts. The retry reads the object again, and OLS now hides it.
    await expect(repository.update(TYPE, 'update', { title: 'Changed' })).rejects.toMatchObject({
      output: { statusCode: 404 },
    });

    expect(await getStored('update')).toMatchObject({ [TYPE]: { title: 'Original' } });
  });

  it('never replaces an object created after a create found none', async () => {
    raceBefore('create', () =>
      repositoryWithoutOls
        .create(TYPE, { title: 'Theirs' }, { id: 'created' })
        .then(() => setGeneralAccess('created', 'none'))
    );

    await expect(
      repository.create(TYPE, { title: 'Mine' }, { id: 'created', overwrite: true })
    ).rejects.toMatchObject({ output: { statusCode: 409 } });

    expect(await getStored('created')).toMatchObject({ [TYPE]: { title: 'Theirs' } });
  });

  it('refuses a delete when access changed after the read', async () => {
    await seed('delete', 'edit');
    raceBefore('delete', () => setGeneralAccess('delete', 'none'));

    await expect(repository.delete(TYPE, 'delete')).rejects.toMatchObject(STALE_CONFLICT);

    expect(await getStored('delete')).toMatchObject({ acl: { general: { access: 'none' } } });
  });

  it('reports a race in a bulk update for that object only', async () => {
    await seed('bulk-raced', 'edit');
    await seed('bulk-other', 'edit');
    raceBefore('bulk', () => setGeneralAccess('bulk-raced', 'none'));

    const { saved_objects: savedObjects } = await repository.bulkUpdate([
      { type: TYPE, id: 'bulk-raced', attributes: { title: 'Changed' } },
      { type: TYPE, id: 'bulk-other', attributes: { title: 'Changed' } },
    ]);

    expect(savedObjects[0]).toMatchObject({
      id: 'bulk-raced',
      error: { statusCode: 409, metadata: { isStale: true } },
    });
    expect(savedObjects[1]).not.toHaveProperty('error');
    expect(await getStored('bulk-raced')).toMatchObject({ [TYPE]: { title: 'Original' } });
    expect(await getStored('bulk-other')).toMatchObject({ [TYPE]: { title: 'Changed' } });
  });

  it('reports a race in a bulk create overwrite for that object only', async () => {
    await seed('bulk-create-raced', 'edit');
    await seed('bulk-create-other', 'edit');
    raceBefore('bulk', () => setGeneralAccess('bulk-create-raced', 'none'));

    const { saved_objects: savedObjects } = await repository.bulkCreate(
      [
        { type: TYPE, id: 'bulk-create-raced', attributes: { title: 'Changed' } },
        { type: TYPE, id: 'bulk-create-other', attributes: { title: 'Changed' } },
      ],
      { overwrite: true }
    );

    expect(savedObjects[0]).toMatchObject({
      id: 'bulk-create-raced',
      error: { statusCode: 409, metadata: { isStale: true } },
    });
    expect(savedObjects[1]).not.toHaveProperty('error');
    expect(await getStored('bulk-create-raced')).toMatchObject({
      acl: { general: { access: 'none' } },
      [TYPE]: { title: 'Original' },
    });
    expect(await getStored('bulk-create-other')).toMatchObject({ [TYPE]: { title: 'Changed' } });
  });

  it('reports a race in a bulk delete for that object only', async () => {
    await seed('bulk-delete-raced', 'edit');
    await seed('bulk-delete-other', 'edit');
    raceBefore('bulk', () => setGeneralAccess('bulk-delete-raced', 'none'));

    const { statuses } = await repository.bulkDelete([
      { type: TYPE, id: 'bulk-delete-raced' },
      { type: TYPE, id: 'bulk-delete-other' },
    ]);

    expect(statuses[0]).toMatchObject({
      id: 'bulk-delete-raced',
      success: false,
      error: { statusCode: 409, metadata: { isStale: true } },
    });
    expect(statuses[1]).toMatchObject({ id: 'bulk-delete-other', success: true });
    expect(await getStored('bulk-delete-raced')).toMatchObject({
      acl: { general: { access: 'none' } },
    });
    expect(await getStored('bulk-delete-other')).toBeUndefined();
  });

  it('never replaces an object created after an upsert found none', async () => {
    raceBefore('create', () =>
      repositoryWithoutOls
        .create(TYPE, { title: 'Theirs' }, { id: 'upserted' })
        .then(() => setGeneralAccess('upserted', 'none'))
    );

    // The upsert conflicts. The retry reads the new object, and OLS hides it.
    await expect(
      repository.update(TYPE, 'upserted', { title: 'Mine' }, { upsert: { title: 'Mine' } })
    ).rejects.toMatchObject({ output: { statusCode: 404 } });

    expect(await getStored('upserted')).toMatchObject({
      acl: { general: { access: 'none' } },
      [TYPE]: { title: 'Theirs' },
    });
  });

  it('never writes back revoked access, without the OLS extension', async () => {
    await seed('without-ols', 'edit');
    raceBefore('index', () => setGeneralAccess('without-ols', 'none'));

    // The overwrite keeps the stored ACL it read, which still grants edit.
    await expect(
      repositoryWithoutOls.create(
        TYPE,
        { title: 'Changed' },
        { id: 'without-ols', overwrite: true }
      )
    ).rejects.toMatchObject(STALE_CONFLICT);

    expect(await getStored('without-ols')).toMatchObject({
      acl: { general: { access: 'none' } },
      [TYPE]: { title: 'Original' },
    });
  });

  describe('an object without an ACL, without the OLS extension', () => {
    /** Stores an object without an ACL, as a repository without the OLS extension creates it. */
    const seedWithoutAcl = (id: string) =>
      repositoryWithoutOls.create(TYPE, { title: 'Original' }, { id });

    it('never erases the first ACL when it was set after the read', async () => {
      await seedWithoutAcl('first-acl');
      raceBefore('index', () => setGeneralAccess('first-acl', 'none'));

      // The overwrite read no ACL. Unbound, it would rewrite the document without the new one.
      await expect(
        repositoryWithoutOls.create(
          TYPE,
          { title: 'Changed' },
          { id: 'first-acl', overwrite: true }
        )
      ).rejects.toMatchObject(STALE_CONFLICT);

      expect(await getStored('first-acl')).toMatchObject({
        acl: { owner: OWNER, general: { access: 'none' } },
        [TYPE]: { title: 'Original' },
      });
    });

    it('never erases the first ACL in a bulk update', async () => {
      await seedWithoutAcl('first-acl-bulk');
      raceBefore('bulk', () => setGeneralAccess('first-acl-bulk', 'none'));

      const { saved_objects: savedObjects } = await repositoryWithoutOls.bulkUpdate([
        { type: TYPE, id: 'first-acl-bulk', attributes: { title: 'Changed' } },
      ]);

      expect(savedObjects[0]).toMatchObject({
        id: 'first-acl-bulk',
        error: { statusCode: 409, metadata: { isStale: true } },
      });
      expect(await getStored('first-acl-bulk')).toMatchObject({
        acl: { owner: OWNER, general: { access: 'none' } },
        [TYPE]: { title: 'Original' },
      });
    });

    it('never replaces an object created after an overwrite found none', async () => {
      raceBefore('create', () =>
        repositoryWithoutOls
          .create(TYPE, { title: 'Theirs' }, { id: 'created-without-ols' })
          .then(() => setGeneralAccess('created-without-ols', 'none'))
      );

      await expect(
        repositoryWithoutOls.create(
          TYPE,
          { title: 'Mine' },
          { id: 'created-without-ols', overwrite: true }
        )
      ).rejects.toMatchObject({ output: { statusCode: 409 } });

      expect(await getStored('created-without-ols')).toMatchObject({
        acl: { general: { access: 'none' } },
        [TYPE]: { title: 'Theirs' },
      });
    });
  });
});
