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
import type { AclObjectDecision } from '@kbn/ols';
import { DEFAULT_REFRESH_SETTING } from '../constants';
import {
  getBulkOperationError,
  getCurrentTime,
  getExpectedVersionProperties,
  isMgetDoc,
  rawDocExistsInNamespace,
  getSavedObjectFromSource,
  mergeForUpdate,
} from './utils';
import type { OlsHelperObject, RepositoryAuditScope } from './helpers';
import type { ApiExecutionContext } from './types';

export interface PerformUpdateParams<T = unknown> {
  objects: Array<SavedObjectsBulkUpdateObject<T>>;
  options: SavedObjectsBulkUpdateOptions;
  /** The audit scope of the call. */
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
    auditScope,
    objects: authObjects,
  });

  const inaccessibleObjects = authorizationResult?.inaccessibleObjects
    ? Array.from(authorizationResult.inaccessibleObjects)
    : [];

  const expectedAuthorizedResults = await securityExtension?.filterInaccessibleObjectsForBulkAction(
    expectedBulkGetResults,
    inaccessibleObjects,
    'bulk_update'
  );

  // OLS decides each object in the space it is updated in, as `bulkGet` does for reads.
  const olsObjectsBySpace = new Map<string | undefined, OlsHelperObject[]>();
  for (const {
    value: { type, id, esRequestIndex, objectNamespace },
  } of validObjects) {
    const doc = bulkGetResponse?.body.docs[esRequestIndex];
    if (isMgetDoc(doc) && doc.found) {
      const space = getNamespaceId(objectNamespace);
      const olsObjects = olsObjectsBySpace.get(space) ?? [];
      olsObjects.push({ type, id, source: doc._source });
      olsObjectsBySpace.set(space, olsObjects);
    }
  }
  const aclDecisions = new Map<string, AclObjectDecision>();
  for (const [space, olsObjects] of olsObjectsBySpace) {
    const decisions = await olsHelper.authorize('edit', space, olsObjects, auditScope);
    decisions.forEach((decision, key) => aclDecisions.set(key, decision));
  }

  let bulkUpdateRequestIndexCounter = 0;
  const bulkUpdateParams: object[] = [];

  const expectedBulkUpdateResults = await Promise.all(
    (expectedAuthorizedResults ?? expectedBulkGetResults).map<Promise<ExpectedBulkUpdateResult>>(
      async (expectedBulkGetResult) => {
        if (isLeft(expectedBulkGetResult)) {
          return expectedBulkGetResult;
        }

        const {
          esRequestIndex,
          id,
          type,
          version,
          documentToSave,
          objectNamespace,
          mergeAttributes,
        } = expectedBulkGetResult.value;

        const indexFound = bulkGetResponse?.statusCode !== 404;
        const actualResult = indexFound ? bulkGetResponse?.body.docs[esRequestIndex] : undefined;
        const docFound = indexFound && isMgetDoc(actualResult) && actualResult.found;
        // With object-level security, the write is bound to the document that was authorized.
        const versionProperties = getExpectedVersionProperties(
          version,
          docFound && olsHelper.isEnforced(type) ? (actualResult as SavedObjectsRawDoc) : undefined
        );
        const isMultiNS = registry.isMultiNamespace(type);

        if (
          !docFound ||
          (isMultiNS &&
            !rawDocExistsInNamespace(
              registry,
              actualResult as SavedObjectsRawDoc,
              getNamespaceId(objectNamespace)
            ))
        ) {
          return left({
            id,
            type,
            error: errorContent(SavedObjectsErrorHelpers.createGenericNotFoundError(type, id)),
          });
        }

        const aclError = olsHelper.getError(aclDecisions, { type, id });
        if (aclError) {
          return left({ id, type, error: errorContent(aclError) });
        }

        let savedObjectNamespace: string | undefined;
        let savedObjectNamespaces: string[] | undefined;

        if (isMultiNS) {
          // @ts-expect-error MultiGetHit is incorrectly missing _id, _source
          savedObjectNamespaces = actualResult!._source.namespaces ?? [
            // @ts-expect-error MultiGetHit is incorrectly missing _id, _source
            SavedObjectsUtils.namespaceIdToString(actualResult!._source.namespace),
          ];
        } else if (registry.isSingleNamespace(type)) {
          // if `objectNamespace` is undefined, fall back to `options.namespace`
          savedObjectNamespace = getNamespaceId(objectNamespace);
        }

        // The update rewrites the whole document, so it keeps the stored ACL.
        const document = getSavedObjectFromSource<T>(
          registry,
          type,
          id,
          actualResult as SavedObjectsRawDoc,
          { migrationVersionCompatibility, includeAcl: true }
        );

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

        const encryptedUpdatedAttributes = await encryptionHelper.optionallyEncryptAttributes(
          type,
          id,
          objectNamespace || namespace,
          documentToSave[type]
        );

        const updatedAttributes = mergeAttributes
          ? mergeForUpdate({
              targetAttributes: {
                ...(migrated!.attributes as Record<string, unknown>),
              },
              updatedAttributes: encryptedUpdatedAttributes,
              typeMappings: typeDefinition.mappings,
            })
          : encryptedUpdatedAttributes;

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

        const expectedResult = {
          type,
          id,
          namespaces,
          esRequestIndex: bulkUpdateRequestIndexCounter++,
          documentToSave: expectedBulkGetResult.value.documentToSave,
          rawMigratedUpdatedDoc: updatedMigratedDocumentToSave,
          migrationVersionCompatibility,
        };

        bulkUpdateParams.push(
          {
            index: {
              _id: serializer.generateRawId(getNamespaceId(objectNamespace), type, id),
              _index: commonHelper.getIndexForType(type),
              ...versionProperties,
            },
          },
          updatedMigratedDocumentToSave._source
        );

        return right(expectedResult);
      }
    )
  );

  const { refresh = DEFAULT_REFRESH_SETTING } = options;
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

      const error = getBulkOperationError(type, id, rawResponse);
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
