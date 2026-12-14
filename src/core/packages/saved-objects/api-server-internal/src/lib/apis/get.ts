/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isSupportedEsServer } from '@kbn/core-elasticsearch-server-internal';
import type { SavedObjectsRawDocSource } from '@kbn/core-saved-objects-server';
import { SavedObjectsErrorHelpers, type SavedObject } from '@kbn/core-saved-objects-server';
import type { SavedObjectsGetOptions } from '@kbn/core-saved-objects-api-server';
import { SavedObjectsUtils } from '@kbn/core-saved-objects-utils-server';
import { isFoundGetResponse, getSavedObjectFromSource, rawDocExistsInNamespace } from './utils';
import type { ApiExecutionContext } from './types';
import type { SavedObjectsRepositoryGetInternalOptions } from '../internal_options';
import type { RepositoryAuditScope } from './helpers';

export interface PerformGetParams {
  type: string;
  id: string;
  options: SavedObjectsGetOptions;
  internalOptions?: SavedObjectsRepositoryGetInternalOptions;
  /** The audit scope of the call, which holds the extensions' events. */
  auditScope: RepositoryAuditScope;
}

export const performGet = async <T>(
  { type, id, options, internalOptions = {}, auditScope }: PerformGetParams,
  { registry, helpers, allowedTypes, client, serializer, extensions = {} }: ApiExecutionContext
): Promise<SavedObject<T>> => {
  const { common: commonHelper, migration: migrationHelper, ols: olsHelper } = helpers;
  const { securityExtension } = extensions;

  const namespace = commonHelper.getCurrentNamespace(options.namespace);
  const { migrationVersionCompatibility } = options;

  if (!allowedTypes.includes(type)) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
  }
  const { body, statusCode, headers } = await client.get<SavedObjectsRawDocSource>(
    {
      id: serializer.generateRawId(namespace, type, id),
      index: commonHelper.getIndexForType(type),
    },
    { ignore: [404], meta: true }
  );
  const indexNotFound = statusCode === 404;
  // check if we have the elasticsearch header when index is not found and, if we do, ensure it is from Elasticsearch
  if (indexNotFound && !isSupportedEsServer(headers)) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundEsUnavailableError(type, id);
  }

  const objectNotFound =
    !isFoundGetResponse(body) ||
    indexNotFound ||
    !rawDocExistsInNamespace(registry, body, namespace);

  const authorizationResult = await securityExtension?.authorizeGet({
    namespace,
    object: {
      type,
      id,
      existingNamespaces: body?._source?.namespaces ?? [],
      name: SavedObjectsUtils.getName(registry.getNameAttribute(type), {
        attributes: body?._source?.[type],
      }),
    },
    objectNotFound,
    auditScope,
  });

  if (objectNotFound) {
    // see "404s from missing index" above
    throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
  }

  // RBAC decided above. An object the caller cannot view is then reported as missing.
  const olsDecisions = await olsHelper.authorize(
    'view',
    namespace,
    [{ type, id, source: body._source }],
    auditScope
  );
  const olsError = olsHelper.getError(olsDecisions, { type, id });
  if (olsError) {
    throw olsError;
  }

  const document = getSavedObjectFromSource<T>(registry, type, id, body, {
    migrationVersionCompatibility,
    includeAcl: internalOptions.includeAcl,
  });

  return await migrationHelper.migrateAndDecryptStorageDocument({
    document,
    typeMap: authorizationResult?.typeMap,
    includeAcl: internalOptions.includeAcl,
  });
};
