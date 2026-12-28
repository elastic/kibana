/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { URL } from 'url';
import {
  AclChangeError,
  evaluateAcl,
  prepareAclChange,
  toObjectDecision,
  type AccessPolicy,
  type AclObjectDecision,
  type GeneralAccess,
  type Principal,
} from '@kbn/ols';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { ISavedObjectsRepository } from '@kbn/core-saved-objects-api-server';
import { createFailClosedOlsExtension } from '@kbn/core-saved-objects-api-server-internal/src/lib/fail_closed_ols_extension';
import {
  MAIN_SAVED_OBJECT_INDEX,
  SavedObjectsErrorHelpers,
  getOlsObjectKey,
  type ISavedObjectsOlsExtension,
  type ISavedObjectTypeRegistry,
} from '@kbn/core-saved-objects-server';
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

/** The caller that the test OLS extension decides for. */
interface TestCaller {
  /** The caller's principal. Without one, only general access applies. */
  principal?: Principal;
  /** Whether the caller has recovery authority. */
  recovery?: boolean;
}

const asUser = (id: string): Principal => ({ type: 'user', id });

/**
 * An OLS extension that decides with the rules of `@kbn/ols` for one caller, whom the test sets.
 * Unlike Core's fail-closed extension, it authorizes access changes. It records a change in
 * `changeEvents` when the repository calls `commitAudit`.
 */
const createTestOlsExtension = (
  typeRegistry: ISavedObjectTypeRegistry,
  { principal, recovery }: TestCaller,
  changeEvents: string[]
): ISavedObjectsOlsExtension => {
  const failClosedExtension = createFailClosedOlsExtension(typeRegistry);
  return {
    ...failClosedExtension,

    async authorizeObjects({ operation, objects }) {
      const decisions = new Map<string, AclObjectDecision>();
      for (const { type, id, acl } of objects) {
        const policy = typeRegistry.getAccessPolicy(type);
        if (policy) {
          const decision = evaluateAcl({ policy, acl, principal, recovery });
          decisions.set(getOlsObjectKey(type, id), toObjectDecision(decision, operation));
        }
      }
      return decisions;
    },

    async authorizeAclChange({ type, id, current, change }) {
      const policy = typeRegistry.getAccessPolicy(type);
      if (!policy) {
        throw SavedObjectsErrorHelpers.createBadRequestError(`No access policy for ${type}`);
      }
      try {
        const { next } = prepareAclChange({
          policy,
          current,
          decision: evaluateAcl({ policy, acl: current, principal, recovery }),
          principal,
          change,
          enabled: true,
          now: new Date().toISOString(),
        });
        return {
          next,
          warnings: [],
          commitAudit: () => void changeEvents.push(`${change.kind}:${id}:${principal?.id}`),
        };
      } catch (error) {
        if (!(error instanceof AclChangeError)) {
          throw error;
        }
        switch (error.code) {
          case 'not_found':
            throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
          case 'forbidden':
            throw SavedObjectsErrorHelpers.decorateForbiddenError(error);
          case 'conflict':
            throw SavedObjectsErrorHelpers.decorateConflictError(error);
          default:
            throw SavedObjectsErrorHelpers.createBadRequestError(error.message);
        }
      }
    },
  };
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
  /** Returns a repository whose OLS extension decides for the given caller. */
  let createRepositoryAs: (caller: TestCaller) => ISavedObjectsRepository;
  /** The audit events of stored access changes, in the order the extension wrote them. */
  let changeEvents: string[];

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
    createRepositoryAs = (caller) =>
      start.savedObjects.createInternalRepository([], {
        olsExtension: createTestOlsExtension(
          start.savedObjects.getTypeRegistry(),
          caller,
          changeEvents
        ),
      });
  });

  beforeEach(() => {
    changeEvents = [];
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

  describe('access changes', () => {
    const NOT_FOUND = { output: { statusCode: 404 } };
    const OTHER = asUser('u_other');

    /** Returns the stored document source, with every root key. */
    const getSource = async (id: string) => {
      const { _source: source } = await esClient.get<Record<string, unknown>>({
        index: MAIN_SAVED_OBJECT_INDEX,
        id: `${TYPE}:${id}`,
      });
      return source ?? {};
    };

    /** Returns the source without the ACL: the `acl` object and dotted `acl.*` root keys. */
    const withoutAcl = (source: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(source).filter(([key]) => key !== 'acl' && !key.startsWith('acl.'))
      );

    /** Returns the version of an object that the caller of `repo` can view. */
    const getVersion = async (repo: ISavedObjectsRepository, id: string) => {
      const { version } = await repo.get(TYPE, id);
      if (!version) {
        throw new Error(`No version for ${id}`);
      }
      return version;
    };

    it('replaces the ACL with its dotted root keys, and leaves the rest of the document as stored', async () => {
      await seed('replace', 'edit');
      // A grant in a dotted root key is part of the stored ACL.
      await esClient.update({
        index: MAIN_SAVED_OBJECT_INDEX,
        id: `${TYPE}:replace`,
        doc: {
          'acl.entries': [
            { type: 'user', id: OTHER.id, access: 'use', added_at: '2020-01-01T00:00:00.000Z' },
          ],
        },
        refresh: 'wait_for',
      });
      const before = await getSource('replace');
      expect(Object.keys(before)).toContain('acl.entries');
      const asOwner = createRepositoryAs({ principal: asUser(OWNER.id) });

      const result = await asOwner.changeAcl(
        TYPE,
        'replace',
        { kind: 'replace', general: { access: 'none' }, entries: [] },
        { version: await getVersion(asOwner, 'replace') }
      );

      const after = await getSource('replace');
      // The revoked grant is gone, in the object and in the dotted root key.
      expect(Object.keys(after).filter((key) => key.startsWith('acl.'))).toEqual([]);
      expect(after.acl).toEqual({ version: 1, owner: OWNER, general: { access: 'none' } });
      // An access change is not a content edit: attributes and `updated_at` are untouched.
      expect(withoutAcl(after)).toEqual(withoutAcl(before));
      expect(result).toMatchObject({
        type: TYPE,
        id: 'replace',
        version: await getVersion(asOwner, 'replace'),
        warnings: [],
      });
      expect(changeEvents).toEqual([`replace:replace:${OWNER.id}`]);
      await expect(
        createRepositoryAs({ principal: OTHER }).get(TYPE, 'replace')
      ).rejects.toMatchObject(NOT_FOUND);
    });

    it('lets one of two concurrent claims win, and audits only that one', async () => {
      await repositoryWithoutOls.create(TYPE, { title: 'Original' }, { id: 'claim' });
      const asOwner = createRepositoryAs({ principal: asUser(OWNER.id) });
      const asOther = createRepositoryAs({ principal: OTHER });
      // Both callers prepared their claim against the same version.
      const version = await getVersion(asOwner, 'claim');
      raceBefore('index', () => asOther.changeAcl(TYPE, 'claim', { kind: 'claim' }, { version }));

      await expect(
        asOwner.changeAcl(TYPE, 'claim', { kind: 'claim' }, { version })
      ).rejects.toMatchObject(STALE_CONFLICT);

      expect(await getStored('claim')).toMatchObject({ acl: { owner: OTHER } });
      expect(changeEvents).toEqual([`claim:claim:${OTHER.id}`]);
    });

    it('removes the rights of the former owner with a transfer', async () => {
      await seed('transfer', 'none');
      const asOwner = createRepositoryAs({ principal: asUser(OWNER.id) });
      const asOther = createRepositoryAs({ principal: OTHER });
      await expect(asOther.get(TYPE, 'transfer')).rejects.toMatchObject(NOT_FOUND);

      const { version } = await asOwner.changeAcl(
        TYPE,
        'transfer',
        { kind: 'transfer', owner: OTHER },
        { version: await getVersion(asOwner, 'transfer') }
      );

      expect(await getStored('transfer')).toMatchObject({
        acl: { owner: OTHER, general: { access: 'none' } },
      });
      // The former owner keeps nothing: the object is hidden, and its access cannot be changed.
      await expect(asOwner.get(TYPE, 'transfer')).rejects.toMatchObject(NOT_FOUND);
      await expect(
        asOwner.changeAcl(
          TYPE,
          'transfer',
          { kind: 'transfer', owner: asUser(OWNER.id) },
          { version }
        )
      ).rejects.toMatchObject(NOT_FOUND);
      await expect(asOther.get(TYPE, 'transfer')).resolves.toMatchObject({ id: 'transfer' });
      expect(changeEvents).toEqual([`transfer:transfer:${OWNER.id}`]);
    });

    it('keeps an ACL of an unsupported version invalid until recovery replaces it', async () => {
      await seed('unsupported', 'edit');
      await esClient.update({
        index: MAIN_SAVED_OBJECT_INDEX,
        id: `${TYPE}:unsupported`,
        doc: { acl: { version: 2 } },
        refresh: 'wait_for',
      });
      const asOwner = createRepositoryAs({ principal: asUser(OWNER.id) });
      const asRecovery = createRepositoryAs({ principal: OTHER, recovery: true });
      // An invalid ACL grants nothing, not even to its owner or through general access.
      await expect(asOwner.get(TYPE, 'unsupported')).rejects.toMatchObject(NOT_FOUND);
      const version = await getVersion(asRecovery, 'unsupported');
      await expect(
        asOwner.changeAcl(
          TYPE,
          'unsupported',
          { kind: 'replace', general: { access: 'edit' }, entries: [] },
          { version }
        )
      ).rejects.toMatchObject(NOT_FOUND);
      expect(await getStored('unsupported')).toMatchObject({ acl: { version: 2 } });

      await asRecovery.changeAcl(
        TYPE,
        'unsupported',
        { kind: 'replace', general: { access: 'none' }, entries: [] },
        { version }
      );

      expect(await getStored('unsupported')).toMatchObject({
        acl: { version: 1, owner: OWNER, general: { access: 'none' } },
      });
      await expect(asOwner.get(TYPE, 'unsupported')).resolves.toMatchObject({ id: 'unsupported' });
      expect(changeEvents).toEqual([`replace:unsupported:${OTHER.id}`]);
    });
  });
});
