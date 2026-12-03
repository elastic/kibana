/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { encodeHitVersion } from '@kbn/core-saved-objects-base-server-internal';
import { typeRegistryMock } from '@kbn/core-saved-objects-base-server-mocks';

import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';

import { loggerMock } from '@kbn/logging-mocks';
import type {
  ISavedObjectsSecurityExtension,
  SavedObject,
  SavedObjectAccessControl,
  SavedObjectsRawDoc,
} from '@kbn/core-saved-objects-server';
import { SavedObjectsSerializer } from '@kbn/core-saved-objects-base-server-internal';
import {
  type ChangeAccessControlParams,
  changeObjectAccessControl,
} from './change_object_access_control';
import { mockGetBulkOperationError } from './update_objects_spaces.test.mock';
import {
  getBulkOperationError,
  getExpectedVersionProperties,
  rawDocExistsInNamespace,
} from '../utils';
import { savedObjectsExtensionsMock } from '../../../mocks/saved_objects_extensions.mock';

jest.mock('../utils', () => ({
  getBulkOperationError: jest.fn(),
  getExpectedVersionProperties: jest.fn(),
  rawDocExistsInNamespace: jest.fn(),
  isLeft: jest.requireActual('../utils').isLeft,
  isRight: jest.requireActual('../utils').isRight,
  left: jest.requireActual('../utils').left,
  right: jest.requireActual('../utils').right,
}));

const mockRawDocExistsInNamespace = rawDocExistsInNamespace as jest.MockedFunction<
  typeof rawDocExistsInNamespace
>;

const mockGetExpectedVersionProperties = getExpectedVersionProperties as jest.MockedFunction<
  typeof getExpectedVersionProperties
>;

const mockGetBulkOperationErrorFromUtils = getBulkOperationError as jest.MockedFunction<
  typeof getBulkOperationError
>;

type SetupParams = Partial<Pick<ChangeAccessControlParams, 'objects'>>;

const ACCESS_CONTROL_TYPE = 'access-control-type';
const NON_ACCESS_CONTROL_TYPE = 'non-access-control-type';

const BULK_ERROR = {
  error: 'Oh no, a bulk error!',
  type: 'error_type',
  message: 'error_message',
  statusCode: 400,
};

const VERSION_PROPS = { _seq_no: 1, _primary_term: 1 };
const UPDATED_VERSION_PROPS = { _seq_no: 2, _primary_term: 1 };
const mockSecurityExt = savedObjectsExtensionsMock.createSecurityExtension();
const mockUserProfileId = 'u_mock_id';

describe('changeObjectAccessControl', () => {
  let client: ReturnType<typeof elasticsearchClientMock.createElasticsearchClient>;

  function setup(
    { objects = [] }: SetupParams,
    securityExtension?: ISavedObjectsSecurityExtension
  ) {
    const registry = typeRegistryMock.create();
    registry.supportsAccessControl.mockImplementation((type) => type === ACCESS_CONTROL_TYPE);
    client = elasticsearchClientMock.createElasticsearchClient();
    const serializer = new SavedObjectsSerializer(registry);

    return {
      mappings: { properties: {} }, // doesn't matter, only used as an argument to deleteLegacyUrlAliases which is mocked
      registry,
      allowedTypes: [ACCESS_CONTROL_TYPE, NON_ACCESS_CONTROL_TYPE],
      client,
      serializer,
      logger: loggerMock.create(),
      getIndexForType: (type: string) => `index-for-${type}`,
      securityExtension: mockSecurityExt,
      objects,
    };
  }

  function mockMgetResults(
    results: Array<
      | { found: false }
      | {
          found: true;
          namespaces: string[];
          type?: string;
          id?: string;
          accessControl?: SavedObjectAccessControl;
        }
    >
  ) {
    const result = results.map((x) =>
      x.found
        ? {
            _id: `${x.type ?? ACCESS_CONTROL_TYPE}:${x.id ?? 'id-unknown'}`,
            _index: `index-for-${x.type ?? ACCESS_CONTROL_TYPE}`,
            _source: { namespaces: x.namespaces, accessControl: x.accessControl },
            _seq_no: VERSION_PROPS._seq_no,
            _primary_term: VERSION_PROPS._primary_term,

            found: true,
          }
        : {
            _id: `unknown-type:${'id-unknown'}`,
            _index: `index-for-unknown-type`,
            found: false,
          }
    );

    client.mget.mockResponseOnce({ docs: result });
  }

  function mockBulkResults(...results: Array<{ error: boolean }>) {
    results.forEach(({ error }) => {
      if (error) {
        mockGetBulkOperationError.mockReturnValueOnce(BULK_ERROR);
      } else {
        mockGetBulkOperationError.mockReturnValueOnce(undefined);
      }
    });
    client.bulk.mockResponseOnce({
      // as long as the result does not contain an error field, it is treated as a success
      items: results.map(() => ({
        update: { _index: 'index', status: 200, ...UPDATED_VERSION_PROPS },
      })),
      errors: false,
      took: 0,
    });
  }

  beforeEach(() => {
    mockRawDocExistsInNamespace.mockReset();
    mockGetExpectedVersionProperties.mockReset();
    mockGetBulkOperationError.mockReset(); // reset calls and return undefined by default
  });
  describe('ownership changes', () => {
    describe('validation', () => {
      it('throws if owner is not specified', async () => {
        const params = setup({
          objects: [{ type: ACCESS_CONTROL_TYPE, id: 'id-1' }],
        });

        await expect(() =>
          changeObjectAccessControl({
            ...params,
            options: {
              newOwnerProfileUid: undefined,
            },
            actionType: 'changeOwnership',
            currentUserProfileUid: '',
          })
        ).rejects.toThrow(
          'The "newOwnerProfileUid" field is required to change ownership of a saved object.: Bad Request'
        );
      });

      it('throws if owner has invalid user profile id', async () => {
        const params = setup({
          objects: [{ type: ACCESS_CONTROL_TYPE, id: 'id-1' }],
        });

        await expect(() =>
          changeObjectAccessControl({
            ...params,
            options: {
              newOwnerProfileUid: 'invalid_user_profile_id',
            },
            actionType: 'changeOwnership',
            currentUserProfileUid: mockUserProfileId,
          })
        ).rejects.toThrow(
          'User profile ID is invalid: expected "u_<principal>_<version>": Bad Request'
        );
      });

      it('returns error if no access control objects are specified', async () => {
        const params = setup({
          objects: [
            { type: NON_ACCESS_CONTROL_TYPE, id: 'id-1' },
            { type: NON_ACCESS_CONTROL_TYPE, id: 'id-2' },
          ],
        });

        const result = await changeObjectAccessControl({
          ...params,
          options: {
            newOwnerProfileUid: 'u_unittestuser_version',
          },
          actionType: 'changeOwnership',
          currentUserProfileUid: mockUserProfileId,
        });
        expect(result.objects[0]).toHaveProperty('error');
        const error = result.objects[0].error;
        expect(error).toBeTruthy();
        expect(error!.message).toBe(
          `The type ${NON_ACCESS_CONTROL_TYPE} does not support access control: Bad Request`
        );
      });
    });

    describe('bulk and mget behavior', () => {
      it('does not call bulk if no objects need to be updated', async () => {
        const params = setup({
          objects: [{ type: NON_ACCESS_CONTROL_TYPE, id: 'id-1' }],
        });
        mockMgetResults([{ found: true, namespaces: ['default'] }]);
        const result = await changeObjectAccessControl({
          ...params,
          options: { newOwnerProfileUid: 'u_unittestuser_version' },
          actionType: 'changeOwnership',
          currentUserProfileUid: mockUserProfileId,
        });
        expect(client.mget).not.toHaveBeenCalled();
        expect(client.bulk).not.toHaveBeenCalled();
        expect(result.objects[0]).toHaveProperty('error');
      });
    });

    describe('authorization of operations', () => {
      it('successfully delegates to security extension for change ownership', async () => {
        const params = setup({
          objects: [{ type: ACCESS_CONTROL_TYPE, id: 'id-1' }],
        });
        mockMgetResults([
          {
            found: true,
            namespaces: ['default'],
            type: ACCESS_CONTROL_TYPE,
            id: 'id-1',
            accessControl: {
              owner: 'new-owner',
              accessMode: 'default',
            },
          },
        ]);
        mockBulkResults({ error: false });
        await changeObjectAccessControl({
          ...params,
          securityExtension: params.securityExtension,
          options: { newOwnerProfileUid: 'u_unittestuser_version', namespace: 'default' },
          actionType: 'changeOwnership',
          currentUserProfileUid: mockUserProfileId,
        });
        expect(mockSecurityExt.authorizeChangeAccessControl).toHaveBeenCalledWith(
          {
            namespace: 'default',
            objects: [
              {
                type: ACCESS_CONTROL_TYPE,
                id: 'id-1',
                accessControl: {
                  owner: 'new-owner',
                  accessMode: 'default',
                },
                existingNamespaces: ['default'],
              },
            ],
          },
          'changeOwnership'
        );
      });
    });
  });

  describe('change access mode', () => {
    describe('validation', () => {
      it('throws if access mode is not specified', async () => {
        const params = setup({
          objects: [{ type: ACCESS_CONTROL_TYPE, id: 'id-1' }],
        });

        await expect(() =>
          changeObjectAccessControl({
            ...params,
            options: {
              accessMode: undefined,
            },
            actionType: 'changeAccessMode',
            currentUserProfileUid: '',
          })
        ).rejects.toThrow(
          'The "accessMode" field is required to change access mode of a saved object.: Bad Request'
        );
      });

      it('returns error if no access control objects are specified', async () => {
        const params = setup({
          objects: [{ type: NON_ACCESS_CONTROL_TYPE, id: 'id-1' }],
        });

        const result = await changeObjectAccessControl({
          ...params,
          options: {
            accessMode: 'write_restricted',
          },
          actionType: 'changeAccessMode',
          currentUserProfileUid: mockUserProfileId,
        });
        expect(result.objects[0]).toHaveProperty('error');
        const error = result.objects[0].error;
        expect(error).toBeTruthy();
        expect(error!.message).toBe(
          `The type ${NON_ACCESS_CONTROL_TYPE} does not support access control: Bad Request`
        );
      });
    });
    describe('authorization of operations', () => {
      it('successfully delegates to security extension for change access mode', async () => {
        const params = setup({
          objects: [{ type: ACCESS_CONTROL_TYPE, id: 'id-1' }],
        });
        mockMgetResults([
          {
            found: true,
            namespaces: ['default'],
            type: ACCESS_CONTROL_TYPE,
            id: 'id-1',
            accessControl: {
              owner: 'new-owner',
              accessMode: 'default',
            },
          },
        ]);
        mockBulkResults({ error: false });
        await changeObjectAccessControl({
          ...params,
          securityExtension: params.securityExtension,
          options: { accessMode: 'write_restricted', namespace: 'default' },
          actionType: 'changeAccessMode',
          currentUserProfileUid: mockUserProfileId,
        });
        expect(mockSecurityExt.authorizeChangeAccessControl).toHaveBeenCalledWith(
          {
            namespace: 'default',
            objects: [
              {
                type: ACCESS_CONTROL_TYPE,
                id: 'id-1',
                accessControl: {
                  owner: 'new-owner',
                  accessMode: 'default',
                },
                existingNamespaces: ['default'],
              },
            ],
          },
          'changeAccessMode'
        );
      });
    });

    describe('results', () => {
      beforeEach(() => {
        mockRawDocExistsInNamespace.mockReturnValue(true);
        mockSecurityExt.authorizeChangeAccessControl.mockResolvedValueOnce({
          status: 'fully_authorized',
          typeMap: new Map(),
        });
      });

      it('returns the updated version for successful objects', async () => {
        const params = setup({
          objects: [{ type: ACCESS_CONTROL_TYPE, id: 'id-1' }],
        });
        mockMgetResults([
          {
            found: true,
            namespaces: ['default'],
            type: ACCESS_CONTROL_TYPE,
            id: 'id-1',
            accessControl: { owner: 'new-owner', accessMode: 'default' },
          },
        ]);
        mockBulkResults({ error: false });
        const result = await changeObjectAccessControl({
          ...params,
          options: { accessMode: 'write_restricted', namespace: 'default' },
          actionType: 'changeAccessMode',
          currentUserProfileUid: mockUserProfileId,
        });
        expect(result.objects).toEqual([
          {
            type: ACCESS_CONTROL_TYPE,
            id: 'id-1',
            version: encodeHitVersion(UPDATED_VERSION_PROPS),
          },
        ]);
      });

      it('passes the caller-provided version for optimistic concurrency control', async () => {
        const callerVersion = encodeHitVersion({ _seq_no: 7, _primary_term: 3 });
        const params = setup({
          objects: [{ type: ACCESS_CONTROL_TYPE, id: 'id-1', version: callerVersion }],
        });
        mockMgetResults([
          {
            found: true,
            namespaces: ['default'],
            type: ACCESS_CONTROL_TYPE,
            id: 'id-1',
            accessControl: { owner: 'new-owner', accessMode: 'default' },
          },
        ]);
        mockBulkResults({ error: false });
        await changeObjectAccessControl({
          ...params,
          options: { accessMode: 'write_restricted', namespace: 'default' },
          actionType: 'changeAccessMode',
          currentUserProfileUid: mockUserProfileId,
        });
        expect(mockGetExpectedVersionProperties).toHaveBeenCalledWith(
          callerVersion,
          expect.objectContaining({ _seq_no: VERSION_PROPS._seq_no })
        );
      });

      it('falls back to the version read at the start of the operation when none is provided', async () => {
        const params = setup({
          objects: [{ type: ACCESS_CONTROL_TYPE, id: 'id-1' }],
        });
        mockMgetResults([
          {
            found: true,
            namespaces: ['default'],
            type: ACCESS_CONTROL_TYPE,
            id: 'id-1',
            accessControl: { owner: 'new-owner', accessMode: 'default' },
          },
        ]);
        mockBulkResults({ error: false });
        await changeObjectAccessControl({
          ...params,
          options: { accessMode: 'write_restricted', namespace: 'default' },
          actionType: 'changeAccessMode',
          currentUserProfileUid: mockUserProfileId,
        });
        expect(mockGetExpectedVersionProperties).toHaveBeenCalledWith(
          undefined,
          expect.objectContaining({ _seq_no: VERSION_PROPS._seq_no })
        );
      });

      it('does not return a version for objects that failed to update', async () => {
        const params = setup({
          objects: [{ type: ACCESS_CONTROL_TYPE, id: 'id-1' }],
        });
        mockMgetResults([
          {
            found: true,
            namespaces: ['default'],
            type: ACCESS_CONTROL_TYPE,
            id: 'id-1',
            accessControl: { owner: 'new-owner', accessMode: 'default' },
          },
        ]);
        mockBulkResults({ error: false });
        mockGetBulkOperationErrorFromUtils.mockReturnValueOnce(BULK_ERROR);
        const result = await changeObjectAccessControl({
          ...params,
          options: { accessMode: 'write_restricted', namespace: 'default' },
          actionType: 'changeAccessMode',
          currentUserProfileUid: mockUserProfileId,
        });
        expect(result.objects).toEqual([
          { type: ACCESS_CONTROL_TYPE, id: 'id-1', error: BULK_ERROR },
        ]);
      });
    });
  });

  describe('access rules', () => {
    const DENIED_ID = 'id-denied';
    const ALLOWED_ID = 'id-allowed';

    const createAccessRules = () => {
      const accessRulesExtension = savedObjectsExtensionsMock.createAccessRulesExtension();
      accessRulesExtension.hasWriteRules.mockImplementation((type) => type === ACCESS_CONTROL_TYPE);
      accessRulesExtension.canWrite.mockImplementation(async ({ objects }) =>
        objects.map(({ id }) => id !== DENIED_ID)
      );
      const toStoredObject = jest.fn(
        (type: string, id: string, doc: SavedObjectsRawDoc): SavedObject => ({
          type,
          id,
          attributes: { stored: true },
          references: [],
          namespaces: doc._source.namespaces,
        })
      );
      return { accessRulesExtension, toStoredObject };
    };

    const foundDoc = (id: string) => ({
      found: true as const,
      namespaces: ['default'],
      type: ACCESS_CONTROL_TYPE,
      id,
      accessControl: { owner: 'u_owner_version', accessMode: 'default' as const },
    });

    beforeEach(() => {
      mockRawDocExistsInNamespace.mockReturnValue(true);
      mockSecurityExt.authorizeChangeAccessControl.mockResolvedValueOnce({
        status: 'fully_authorized',
        typeMap: new Map(),
      });
    });

    it.each([
      ['changeOwnership' as const, { newOwnerProfileUid: 'u_unittestuser_version' }],
      ['changeAccessMode' as const, { accessMode: 'write_restricted' as const }],
    ])(
      '%s checks stored objects in one batch and reports denied ones as not found',
      async (actionType, actionOptions) => {
        const params = setup({
          objects: [
            { type: ACCESS_CONTROL_TYPE, id: DENIED_ID },
            { type: ACCESS_CONTROL_TYPE, id: ALLOWED_ID },
          ],
        });
        const { accessRulesExtension, toStoredObject } = createAccessRules();
        mockMgetResults([foundDoc(DENIED_ID), foundDoc(ALLOWED_ID)]);
        mockBulkResults({ error: false });

        const result = await changeObjectAccessControl({
          ...params,
          accessRulesExtension,
          toStoredObject,
          options: { ...actionOptions, namespace: 'default' },
          actionType,
          currentUserProfileUid: mockUserProfileId,
        });

        // the full stored document is loaded for ruled types
        const [[{ docs }]] = client.mget.mock.calls as unknown as Array<
          [{ docs: Array<{ _source: unknown }> }]
        >;
        expect(docs.map(({ _source }) => _source)).toEqual([true, true]);

        expect(accessRulesExtension.canWrite).toHaveBeenCalledTimes(1);
        expect(accessRulesExtension.canWrite).toHaveBeenCalledWith({
          operation: 'change_access_control',
          objects: [
            expect.objectContaining({ id: DENIED_ID, attributes: { stored: true } }),
            expect.objectContaining({ id: ALLOWED_ID, attributes: { stored: true } }),
          ],
          namespace: 'default',
        });

        expect(result.objects[0]).toEqual({
          type: ACCESS_CONTROL_TYPE,
          id: DENIED_ID,
          error: expect.objectContaining({
            output: expect.objectContaining({ statusCode: 404 }),
          }),
        });
        expect(result.objects[1]).toEqual({
          type: ACCESS_CONTROL_TYPE,
          id: ALLOWED_ID,
          version: encodeHitVersion(UPDATED_VERSION_PROPS),
        });

        // only the allowed object is written
        const [[{ operations }]] = client.bulk.mock.calls as unknown as Array<
          [{ operations: Array<{ update?: { _id: string } }> }]
        >;
        expect(operations.flatMap(({ update }) => (update ? [update._id] : []))).toEqual([
          `${ACCESS_CONTROL_TYPE}:${ALLOWED_ID}`,
        ]);
      }
    );

    it('does not write anything when every object is denied', async () => {
      const params = setup({ objects: [{ type: ACCESS_CONTROL_TYPE, id: DENIED_ID }] });
      const { accessRulesExtension, toStoredObject } = createAccessRules();
      mockMgetResults([foundDoc(DENIED_ID)]);

      const result = await changeObjectAccessControl({
        ...params,
        accessRulesExtension,
        toStoredObject,
        options: { accessMode: 'write_restricted', namespace: 'default' },
        actionType: 'changeAccessMode',
        currentUserProfileUid: mockUserProfileId,
      });

      expect(client.bulk).not.toHaveBeenCalled();
      expect(result.objects[0].error).toEqual(
        expect.objectContaining({ output: expect.objectContaining({ statusCode: 404 }) })
      );
    });

    it('does not hand missing objects to the rule and reports them as not found', async () => {
      const params = setup({ objects: [{ type: ACCESS_CONTROL_TYPE, id: ALLOWED_ID }] });
      const { accessRulesExtension, toStoredObject } = createAccessRules();
      mockMgetResults([{ found: false }]);

      const result = await changeObjectAccessControl({
        ...params,
        accessRulesExtension,
        toStoredObject,
        options: { accessMode: 'write_restricted', namespace: 'default' },
        actionType: 'changeAccessMode',
        currentUserProfileUid: mockUserProfileId,
      });

      expect(toStoredObject).not.toHaveBeenCalled();
      expect(accessRulesExtension.canWrite).not.toHaveBeenCalled();
      expect(client.bulk).not.toHaveBeenCalled();
      expect(result.objects[0].error).toEqual(
        expect.objectContaining({ output: expect.objectContaining({ statusCode: 404 }) })
      );
    });

    it('keeps the narrow source and skips the rule for types without write rules', async () => {
      const params = setup({ objects: [{ type: ACCESS_CONTROL_TYPE, id: ALLOWED_ID }] });
      const { accessRulesExtension, toStoredObject } = createAccessRules();
      accessRulesExtension.hasWriteRules.mockReturnValue(false);
      mockMgetResults([foundDoc(ALLOWED_ID)]);
      mockBulkResults({ error: false });

      const result = await changeObjectAccessControl({
        ...params,
        accessRulesExtension,
        toStoredObject,
        options: { accessMode: 'write_restricted', namespace: 'default' },
        actionType: 'changeAccessMode',
        currentUserProfileUid: mockUserProfileId,
      });

      const [[{ docs }]] = client.mget.mock.calls as unknown as Array<
        [{ docs: Array<{ _source: unknown }> }]
      >;
      expect(docs[0]._source).toEqual(['type', 'namespaces', 'accessControl']);
      expect(accessRulesExtension.canWrite).not.toHaveBeenCalled();
      expect(result.objects[0]).not.toHaveProperty('error');
    });
  });
});
