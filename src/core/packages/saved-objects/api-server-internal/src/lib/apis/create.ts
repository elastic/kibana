/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isNotFoundFromUnsupportedServer } from '@kbn/core-elasticsearch-server-internal';
import {
  SavedObjectsErrorHelpers,
  type SavedObject,
  type SavedObjectSanitizedDoc,
} from '@kbn/core-saved-objects-server';
import { SavedObjectsUtils } from '@kbn/core-saved-objects-utils-server';
import { readAclFromRawSource } from '@kbn/core-saved-objects-base-server-internal';
import type {
  SavedObjectAccessControl,
  SavedObjectsCreateOptions,
} from '@kbn/core-saved-objects-api-server';
import type { CreateRequest } from '@elastic/elasticsearch/lib/api/types';
import { type IndexRequest } from '@elastic/elasticsearch/lib/api/types';
import { DEFAULT_REFRESH_SETTING } from '../constants';
import type { PreflightCheckForCreateResult } from './internals/preflight_check_for_create';
import {
  createStaleWriteConflictError,
  getSavedObjectNamespaces,
  getCurrentTime,
  normalizeNamespace,
  setManaged,
} from './utils';
import { getCreateNamespace, type RepositoryAuditScope } from './helpers';
import type { ApiExecutionContext } from './types';
import { setAccessControl } from './utils/internal_utils';

export interface PerformCreateParams<T = unknown> {
  type: string;
  attributes: T;
  options: SavedObjectsCreateOptions;
  /** The audit scope of the call, which holds the extensions' events. */
  auditScope: RepositoryAuditScope;
}

export const performCreate = async <T>(
  { type, attributes, options, auditScope }: PerformCreateParams<T>,
  {
    registry,
    helpers,
    allowedTypes,
    client,
    serializer,
    migrator,
    extensions = {},
  }: ApiExecutionContext
): Promise<SavedObject<T>> => {
  const {
    common: commonHelper,
    validation: validationHelper,
    encryption: encryptionHelper,
    preflight: preflightHelper,
    serializer: serializerHelper,
    migration: migrationHelper,
    user: userHelper,
    ols: olsHelper,
  } = helpers;
  const { securityExtension } = extensions;

  const namespace = commonHelper.getCurrentNamespace(options.namespace);
  const {
    migrationVersion,
    coreMigrationVersion,
    typeMigrationVersion,
    managed,
    overwrite = false,
    references = [],
    refresh = DEFAULT_REFRESH_SETTING,
    initialNamespaces,
    version,
    initialAcl,
  } = options;
  const { migrationVersionCompatibility } = options;
  if (!allowedTypes.includes(type)) {
    throw SavedObjectsErrorHelpers.createUnsupportedTypeError(type);
  }
  const id = commonHelper.getValidId(type, options.id, options.version, options.overwrite);
  validationHelper.validateInitialNamespaces(type, initialNamespaces);
  validationHelper.validateOriginId(type, options);

  const time = getCurrentTime();
  const createdBy = userHelper.getCurrentUserProfileUid();
  const updatedBy = createdBy;
  let savedObjectNamespace: string | undefined;
  let savedObjectNamespaces: string[] | undefined;
  let existingOriginId: string | undefined;
  const namespaceString = SavedObjectsUtils.namespaceIdToString(namespace);

  let preflightResult: PreflightCheckForCreateResult | undefined;
  if (registry.isSingleNamespace(type)) {
    savedObjectNamespace = initialNamespaces ? normalizeNamespace(initialNamespaces[0]) : namespace;
  } else if (registry.isMultiNamespace(type)) {
    if (options.id) {
      // we will overwrite a multi-namespace saved object if it exists; if that happens, ensure we preserve its included namespaces
      // note: this check throws an error if the object is found but does not exist in this namespace
      preflightResult = (
        await preflightHelper.preflightCheckForCreate([
          {
            type,
            id,
            overwrite,
            namespaces: initialNamespaces ?? [namespaceString],
          },
        ])
      )[0];
    }
    savedObjectNamespaces =
      initialNamespaces || getSavedObjectNamespaces(namespace, preflightResult?.existingDocument);
    existingOriginId = preflightResult?.existingDocument?._source?.originId;
  }

  const accessMode = options.accessControl?.accessMode;
  const typeSupportsAccessControl = registry.supportsAccessControl(type);
  let accessControlToWrite: SavedObjectAccessControl | undefined;
  if (securityExtension) {
    if (!typeSupportsAccessControl && accessMode) {
      throw SavedObjectsErrorHelpers.createBadRequestError(
        `Cannot create a saved object of type ${type} with an access mode because the type does not support access control`
      );
    }

    if (!createdBy && accessMode) {
      throw SavedObjectsErrorHelpers.createBadRequestError(
        `Cannot create a saved object of type ${type} with an access mode because Kibana could not determine the user profile ID for the caller. Access control requires an identifiable user profile`
      );
    }
    accessControlToWrite =
      preflightResult?.existingDocument?._source?.accessControl ??
      setAccessControl({
        typeSupportsAccessControl,
        createdBy,
        accessMode,
      });
  }

  const authorizationResult = await securityExtension?.authorizeCreate({
    namespace,
    object: {
      type,
      id,
      initialNamespaces,
      existingNamespaces: preflightResult?.existingDocument?._source?.namespaces ?? [],
      accessControl: accessControlToWrite,
      name: SavedObjectsUtils.getName(registry.getNameAttribute(type), {
        attributes: {
          ...(preflightResult?.existingDocument?._source?.[type] ?? {}),
          ...attributes,
        },
      }),
    },
    auditScope,
  });

  // RBAC decided above. OLS decides on the object that an overwrite replaces, which needs edit: an
  // object the caller cannot view is reported as missing. Without overwrite, a taken ID is the plain
  // conflict below, whether or not the caller can view the object. A create at a free ID succeeds,
  // so a different answer would only tell the caller whether they can view it.
  const existingDocument = preflightResult?.existingDocument;
  if (existingDocument) {
    const olsDecisions = await olsHelper.authorize(
      'edit',
      getCreateNamespace(namespace, initialNamespaces),
      [{ type, id, source: existingDocument._source }],
      auditScope
    );
    const olsError = olsHelper.getError(olsDecisions, { type, id });
    if (olsError) {
      throw olsError;
    }
  }

  if (preflightResult?.error) {
    // This intentionally occurs _after_ the authZ enforcement (which may throw a 403 error earlier)
    throw SavedObjectsErrorHelpers.createConflictError(type, id);
  }

  // An overwrite always keeps the stored access, and only access changes can replace it.
  if (existingDocument && initialAcl) {
    throw SavedObjectsErrorHelpers.createBadRequestError(
      'Cannot set the initial access of an object that already exists'
    );
  }

  // With OLS, or on a type with an access policy, the overwrite is bound to the document it read,
  // so that it never writes back or erases access that was changed in between. This runs before the
  // initial ACL is created, because a refused write must not log the creation of its ACL.
  const { versionProperties, isBound, createOnly } = overwrite
    ? olsHelper.getWriteVersion({
        type,
        id,
        document: existingDocument,
        version,
        keepsAcl: true,
      })
    : { versionProperties: {}, isBound: false, createOnly: false };

  // 1. If the originId has been *explicitly set* in the options (defined or undefined), respect that.
  // 2. Otherwise, preserve the originId of the existing object that is being overwritten, if any.
  const originId = Object.keys(options).includes('originId') ? options.originId : existingOriginId;
  // An overwrite keeps the stored ACL. The preflight reads only multi-namespace objects, so an
  // overwrite of any other object carries no ACL: a type that stores ACLs has to be multi-namespace
  // until those overwrites read the existing document. A new object gets the ACL that the OLS
  // extension creates for it, from the initial access the caller requested, if any.
  const aclToWrite = existingDocument
    ? readAclFromRawSource(existingDocument._source)
    : await olsHelper.getInitialAcl(
        type,
        id,
        getCreateNamespace(namespace, initialNamespaces),
        initialAcl
      );
  const migrated = migrationHelper.migrateInputDocument({
    id,
    type,
    ...(savedObjectNamespace && { namespace: savedObjectNamespace }),
    ...(savedObjectNamespaces && { namespaces: savedObjectNamespaces }),
    originId,
    attributes: await encryptionHelper.optionallyEncryptAttributes(
      type,
      id,
      savedObjectNamespace, // if single namespace type, this is the first in initialNamespaces. If multi-namespace type this is options.namespace/current namespace.
      attributes
    ),
    migrationVersion,
    coreMigrationVersion,
    typeMigrationVersion,
    managed: setManaged({ optionsManaged: managed }),
    created_at: time,
    updated_at: time,
    ...(createdBy && { created_by: createdBy }),
    ...(updatedBy && { updated_by: updatedBy }),
    ...(Array.isArray(references) && { references }),
    ...(accessControlToWrite && { accessControl: accessControlToWrite }),
    ...(aclToWrite && { acl: aclToWrite }),
  });

  /**
   * If a validation has been registered for this type, we run it against the migrated attributes.
   * This is an imperfect solution because malformed attributes could have already caused the
   * migration to fail, but it's the best we can do without devising a way to run validations
   * inside the migration algorithm itself.
   */
  validationHelper.validateObjectForCreate(type, migrated as SavedObjectSanitizedDoc<T>);

  const raw = serializer.savedObjectToRaw(migrated as SavedObjectSanitizedDoc<T>);

  const requestParams: IndexRequest | CreateRequest = {
    id: raw._id,
    index: commonHelper.getIndexForType(type),
    refresh,
    document: raw._source,
    ...versionProperties,
    require_alias: true,
  };

  // On a type with an access policy, a create that found no object must not replace one that was
  // created in between, with or without OLS: nobody checked access to it, and its ACL would be lost.
  // Elasticsearch then returns a conflict, as for a taken ID.
  const replacesObject = overwrite && !createOnly;

  // Every decision is made, so the held audit events are written before the write runs.
  auditScope.commit();

  const { body, statusCode, headers } = await (
    id && replacesObject
      ? client.index(requestParams as IndexRequest, { meta: true })
      : client.create(requestParams as CreateRequest, { meta: true })
  ).catch((error) => {
    throw isBound && SavedObjectsErrorHelpers.isConflictError(error)
      ? createStaleWriteConflictError(type, id)
      : error;
  });

  // throw if we can't verify a 404 response is from Elasticsearch
  if (isNotFoundFromUnsupportedServer({ statusCode, headers })) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundEsUnavailableError(id, type);
  }

  return encryptionHelper.optionallyDecryptAndRedactSingleResult(
    serializerHelper.rawToSavedObject<T>({ ...raw, ...body }, { migrationVersionCompatibility }),
    authorizationResult?.typeMap,
    attributes
  );
};
