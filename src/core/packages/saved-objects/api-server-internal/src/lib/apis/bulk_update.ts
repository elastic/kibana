/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Payload } from '@hapi/boom';
import { isNotFoundFromUnsupportedServer } from '@kbn/core-elasticsearch-server-internal';
import type {
  DecoratedError,
  AuthorizeUpdateObject,
  SavedObjectsRawDoc,
  SavedObjectsRawDocSource,
  SavedObjectSanitizedDoc,
  WithAuditName,
} from '@kbn/core-saved-objects-server';
import {
  SavedObjectsErrorHelpers,
  errorContent,
  type SavedObject,
  type SavedObjectErrorResult,
} from '@kbn/core-saved-objects-server';
import { ALL_NAMESPACES_STRING, SavedObjectsUtils } from '@kbn/core-saved-objects-utils-server';
import { encodeVersion } from '@kbn/core-saved-objects-base-server-internal';
import type { AclObjectDecision } from '@kbn/ols';
import {
  isLeft,
  isRight,
  left,
  right,
  type Either,
  type SavedObjectsBulkUpdateObject,
  type SavedObjectsBulkUpdateOptions,
  type SavedObjectsBulkUpdateResponse,
  type SavedObjectsUpdateResponse,
} from '@kbn/core-saved-objects-api-server';
import { DEFAULT_REFRESH_SETTING } from '../constants';
import {
  createStaleWriteConflictError,
  getBulkOperationError,
  getCurrentTime,
  isMgetDoc,
  rawDocExistsInNamespace,
  getSavedObjectFromSource,
  mergeAndEncryptForUpdate,
} from './utils';
import type { OlsHelperObject, RepositoryAuditScope } from './helpers';
import type { ApiExecutionContext } from './types';

export interface PerformUpdateParams<T = unknown> {
  objects: Array<SavedObjectsBulkUpdateObject<T>>;
  options: SavedObjectsBulkUpdateOptions;
  /** The audit scope of the call, which holds the extensions' events. */
  auditScope: RepositoryAuditScope;
}

type DocumentToSave = Record<string, unknown>;
type ExpectedBulkGetResult = Either<
  { type: string; id: string; error: Payload },
  {
    type: string;
    id: string;
    version?: string;
    documentToSave: DocumentToSave;
    objectNamespace?: string;
    esRequestIndex: number;
    migrationVersionCompatibility?: 'raw' | 'compatible';
    mergeAttributes: boolean;
  }
>;

type ExpectedBulkUpdateResult = Either<
  { type: string; id: string; error: Payload },
  {
    type: string;
    id: string;
    namespaces?: string[];
    documentToSave: DocumentToSave;
    esRequestIndex: number;
    rawMigratedUpdatedDoc: SavedObjectsRawDoc;
  }
>;

export const performBulkUpdate = async <T>(
  { objects, options, auditScope }: PerformUpdateParams<T>,
  { registry, helpers, allowedTypes, client, serializer, extensions = {} }: ApiExecutionContext
): Promise<SavedObjectsBulkUpdateResponse<T>> => {
  const {
    common: commonHelper,
    encryption: encryptionHelper,
    migration: migrationHelper,
    user: userHelper,
    validation: validationHelper,
    ols: olsHelper,
  } = helpers;
  const { securityExtension } = extensions;
  const { migrationVersionCompatibility } = options;
  const namespace = commonHelper.getCurrentNamespace(options.namespace);
  const updatedBy = userHelper.getCurrentUserProfileUid();
  const time = getCurrentTime();

  let bulkGetRequestIndexCounter = 0;
  const expectedBulkGetResults = objects.map<ExpectedBulkGetResult>((object) => {
    const {
      type,
      id,
      attributes,
      references,
      version,
      namespace: objectNamespace,
      mergeAttributes = true,
    } = object;
    let error: DecoratedError | undefined;

    if (!allowedTypes.includes(type)) {
      error = SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
    } else {
      try {
        if (objectNamespace === ALL_NAMESPACES_STRING) {
          error = SavedObjectsErrorHelpers.createBadRequestError('"namespace" cannot be "*"');
        }
      } catch (e) {
        error = e;
      }
    }

    if (error) {
      return left({ id, type, error: errorContent(error) });
    }

    const documentToSave = {
      [type]: attributes,
      updated_at: time,
      updated_by: updatedBy,
      ...(Array.isArray(references) && { references }),
    };

    return right({
      type,
      id,
      version,
      documentToSave,
      objectNamespace,
      esRequestIndex: bulkGetRequestIndexCounter++,
      migrationVersionCompatibility,
      mergeAttributes,
    });
  });

  const validObjects = expectedBulkGetResults.filter(isRight);
  if (validObjects.length === 0) {
    return {
      // Technically the returned array should only contain SavedObject results, but for errors this is not true (we cast to 'any' below)
      saved_objects: expectedBulkGetResults.map<SavedObject<T>>(
        ({ value }) => value as unknown as SavedObject<T>
      ),
    };
  }

  /*
   * Gets the namespace ID for a given object defaulting to the current namespace.
   *
   * If the `objectNamespace` is defined, it will convert it to an ID using
   * `SavedObjectsUtils.namespaceStringToId()`. Otherwise, it will use the current
   * namespace ID.
   */
  const getNamespaceId = (objectNamespace?: string) =>
    objectNamespace !== undefined
      ? SavedObjectsUtils.namespaceStringToId(objectNamespace)
      : namespace;

  const bulkGetDocs = validObjects.map(({ value: { type, id, objectNamespace } }) => ({
    _id: serializer.generateRawId(getNamespaceId(objectNamespace), type, id),
    _index: commonHelper.getIndexForType(type),
    _source: true,
  }));

  const bulkGetResponse = bulkGetDocs.length
    ? await client.mget<SavedObjectsRawDocSource>(
        { docs: bulkGetDocs },
        { ignore: [404], meta: true }
      )
    : undefined;
  // fail fast if we can't verify a 404 response is from Elasticsearch
  if (
    bulkGetResponse &&
    isNotFoundFromUnsupportedServer({
      statusCode: bulkGetResponse.statusCode,
      headers: bulkGetResponse.headers,
    })
  ) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundEsUnavailableError();
  }

  const authObjects: Array<WithAuditName<AuthorizeUpdateObject>> = validObjects.map((element) => {
    const { type, id, objectNamespace, esRequestIndex: index, documentToSave } = element.value;
    const preflightResult = bulkGetResponse!.body.docs[index];
    const name = SavedObjectsUtils.getName(registry.getNameAttribute(type), {
      attributes: documentToSave[type] as SavedObject<T>,
    });

    const accessControl =
      registry.supportsAccessControl(type) && securityExtension
        ? // @ts-expect-error MultiGetHit._source is optional
          preflightResult._source?.accessControl
        : undefined;

    if (registry.isMultiNamespace(type)) {
      return {
        type,
        id,
        objectNamespace,
        name,
        ...(accessControl && { accessControl }),
        // @ts-expect-error MultiGetHit._source is optional
        existingNamespaces: preflightResult._source?.namespaces ?? [],
      };
    } else {
      return {
        type,
        id,
        objectNamespace,
        name,
        ...(accessControl && { accessControl }),
        existingNamespaces: [],
      };
    }
  });

  const authorizationResult = await securityExtension?.authorizeBulkUpdate({
    namespace,
    objects: authObjects,
    auditScope,
  });

  const inaccessibleObjects = authorizationResult?.inaccessibleObjects
    ? Array.from(authorizationResult.inaccessibleObjects)
    : [];

  const expectedAuthorizedResults = await securityExtension?.filterInaccessibleObjectsForBulkAction(
    expectedBulkGetResults,
    inaccessibleObjects,
    'bulk_update'
  );

  const authorizedResults = expectedAuthorizedResults ?? expectedBulkGetResults;

  /**
   * Returns the document read for an object, when it exists in the object's space.
   */
  const getFoundDocument = ({
    type,
    esRequestIndex,
    objectNamespace,
  }: {
    type: string;
    esRequestIndex: number;
    objectNamespace?: string;
  }) => {
    const indexFound = bulkGetResponse?.statusCode !== 404;
    const actualResult = indexFound ? bulkGetResponse?.body.docs[esRequestIndex] : undefined;
    const docFound = indexFound && isMgetDoc(actualResult) && actualResult.found;
    if (
      !docFound ||
      (registry.isMultiNamespace(type) &&
        !rawDocExistsInNamespace(
          registry,
          actualResult as SavedObjectsRawDoc,
          getNamespaceId(objectNamespace)
        ))
    ) {
      return undefined;
    }
    return actualResult as SavedObjectsRawDoc;
  };

  // RBAC decided above. OLS then decides each object found in its space, so that recovery and
  // audit events use that space. An object the caller cannot view is reported as missing.
  const olsObjectsBySpace = new Map<string | undefined, OlsHelperObject[]>();
  for (const { value } of authorizedResults.filter(isRight)) {
    const document = getFoundDocument(value);
    if (document) {
      const space = getNamespaceId(value.objectNamespace);
      const olsObjects = olsObjectsBySpace.get(space) ?? [];
      olsObjects.push({ type: value.type, id: value.id, source: document._source });
      olsObjectsBySpace.set(space, olsObjects);
    }
  }
  const olsDecisions = new Map<string, AclObjectDecision>();
  for (const [space, olsObjects] of olsObjectsBySpace) {
    const decisions = await olsHelper.authorize('edit', space, olsObjects, auditScope);
    for (const [key, decision] of decisions) {
      olsDecisions.set(key, decision);
    }
  }

  let bulkUpdateRequestIndexCounter = 0;
  const bulkUpdateParams: object[] = [];
  /** The request indexes of the updates that are bound to the document they read. */
  const boundRequestIndexes = new Set<number>();

  const expectedBulkUpdateResults = await Promise.all(
    authorizedResults.map<Promise<ExpectedBulkUpdateResult>>(async (expectedBulkGetResult) => {
      if (isLeft(expectedBulkGetResult)) {
        return expectedBulkGetResult;
      }

      const { id, type, version, documentToSave, objectNamespace, mergeAttributes } =
        expectedBulkGetResult.value;

      const actualResult = getFoundDocument(expectedBulkGetResult.value);
      const isMultiNS = registry.isMultiNamespace(type);

      if (!actualResult) {
        return left({
          id,
          type,
          error: errorContent(SavedObjectsErrorHelpers.createGenericNotFoundError(type, id)),
        });
      }

      const olsError = olsHelper.getError(olsDecisions, { type, id });
      if (olsError) {
        return left({ id, type, error: errorContent(olsError) });
      }

      // With OLS, on a type with an access policy, or when the document has an ACL, the update is
      // bound to the document it read, so that it never writes back or erases access that was
      // changed in between.
      let writeVersion;
      try {
        writeVersion = olsHelper.getWriteVersion({
          type,
          id,
          document: actualResult,
          version,
          keepsAcl: true,
        });
      } catch (error) {
        return left({ id, type, error: errorContent(error) });
      }

      let savedObjectNamespace: string | undefined;
      let savedObjectNamespaces: string[] | undefined;

      if (isMultiNS) {
        savedObjectNamespaces = actualResult._source.namespaces ?? [
          SavedObjectsUtils.namespaceIdToString(actualResult._source.namespace),
        ];
      } else if (registry.isSingleNamespace(type)) {
        // if `objectNamespace` is undefined, fall back to `options.namespace`
        savedObjectNamespace = getNamespaceId(objectNamespace);
      }

      // The update rewrites the whole document, so it keeps the stored ACL.
      const document = getSavedObjectFromSource<T>(registry, type, id, actualResult, {
        migrationVersionCompatibility,
        includeAcl: true,
      });

      let migrated: SavedObject<T>;
      try {
        migrated = migrationHelper.migrateStorageDocument(document) as SavedObject<T>;
      } catch (migrateStorageDocError) {
        throw SavedObjectsErrorHelpers.decorateGeneralError(
          migrateStorageDocError,
          'Failed to migrate document to the latest version.'
        );
      }

      const typeDefinition = registry.getType(type)!;

      let updatedAttributes: unknown;
      try {
        updatedAttributes = await mergeAndEncryptForUpdate({
          encryptionHelper,
          type,
          id,
          namespace: objectNamespace || namespace,
          storedAttributes: migrated!.attributes as Record<string, unknown>,
          updatedAttributes: documentToSave[type],
          typeMappings: typeDefinition.mappings,
          mergeAttributes,
        });
      } catch (error) {
        // The update keeps stored encrypted attributes that cannot be decrypted. Only this object
        // fails. Any other error fails the whole call.
        if (SavedObjectsErrorHelpers.isBadRequestError(error)) {
          return left({ id, type, error: errorContent(error) });
        }
        throw error;
      }

      const migratedUpdatedSavedObjectDoc = migrationHelper.migrateInputDocument({
        ...migrated!,
        id,
        type,
        ...(savedObjectNamespace && { namespace: savedObjectNamespace }),
        ...(savedObjectNamespaces && { namespaces: savedObjectNamespaces }),
        attributes: updatedAttributes,
        updated_at: time,
        updated_by: updatedBy,
        ...(migrated.accessControl ? { accessControl: migrated.accessControl } : {}),
        ...(Array.isArray(documentToSave.references) && {
          references: documentToSave.references,
        }),
      });

      try {
        validationHelper.validateObjectForUpdate(
          type,
          migratedUpdatedSavedObjectDoc as SavedObjectSanitizedDoc
        );
      } catch (error) {
        return left({ id, type, error: errorContent(error) });
      }

      const updatedMigratedDocumentToSave = serializer.savedObjectToRaw(
        migratedUpdatedSavedObjectDoc as SavedObjectSanitizedDoc
      );

      const namespaces =
        savedObjectNamespaces ?? (savedObjectNamespace ? [savedObjectNamespace] : []);

      const updateRequestIndex = bulkUpdateRequestIndexCounter++;
      if (writeVersion.isBound) {
        boundRequestIndexes.add(updateRequestIndex);
      }
      const expectedResult = {
        type,
        id,
        namespaces,
        esRequestIndex: updateRequestIndex,
        documentToSave: expectedBulkGetResult.value.documentToSave,
        rawMigratedUpdatedDoc: updatedMigratedDocumentToSave,
        migrationVersionCompatibility,
      };

      bulkUpdateParams.push(
        {
          index: {
            _id: serializer.generateRawId(getNamespaceId(objectNamespace), type, id),
            _index: commonHelper.getIndexForType(type),
            ...writeVersion.versionProperties,
          },
        },
        updatedMigratedDocumentToSave._source
      );

      return right(expectedResult);
    })
  );

  const { refresh = DEFAULT_REFRESH_SETTING } = options;

  // Every decision is made, so the held audit events are written before the updates run.
  auditScope.commit();

  const bulkUpdateResponse = bulkUpdateParams.length
    ? await client.bulk({
        refresh,
        operations: bulkUpdateParams,
        _source_includes: ['originId'],
        require_alias: true,
      })
    : undefined;

  const result = {
    saved_objects: expectedBulkUpdateResults.map<
      SavedObjectsUpdateResponse<T> | SavedObjectErrorResult
    >((expectedResult) => {
      if (isLeft(expectedResult)) {
        return expectedResult.value as SavedObjectErrorResult;
      }

      const { type, id, documentToSave, esRequestIndex, rawMigratedUpdatedDoc } =
        expectedResult.value;
      const response = bulkUpdateResponse?.items[esRequestIndex] ?? {};
      const rawResponse = Object.values(response)[0] as any;

      const error =
        rawResponse?.status === 409 && boundRequestIndexes.has(esRequestIndex)
          ? errorContent(createStaleWriteConflictError(type, id))
          : getBulkOperationError(type, id, rawResponse);
      if (error) {
        return { type, id, error };
      }

      const { _seq_no: seqNo, _primary_term: primaryTerm } = rawResponse;

      const {
        [type]: attributes,
        references,
        updated_at,
        updated_by,
      } = documentToSave as {
        [key: string]: Partial<T>;
      } & Pick<SavedObjectsUpdateResponse<T>, 'references' | 'updated_at' | 'updated_by'>;

      const {
        originId,
        namespaces: docNamespaces,
        namespace: docNamespace,
      } = rawMigratedUpdatedDoc._source;
      return {
        id,
        type,
        ...(registry.isMultiNamespace(type) && { namespaces: docNamespaces }),
        ...(registry.isSingleNamespace(type) && {
          namespaces: [SavedObjectsUtils.namespaceIdToString(docNamespace)],
        }),
        ...(originId && { originId }),
        updated_at,
        updated_by,
        ...(registry.supportsAccessControl(type) && {
          accessControl: rawMigratedUpdatedDoc._source.accessControl,
        }),
        version: encodeVersion(seqNo, primaryTerm),
        attributes,
        references,
      };
    }),
  };

  return encryptionHelper.optionallyDecryptAndRedactBulkResult(
    result,
    authorizationResult?.typeMap,
    objects
  );
};
