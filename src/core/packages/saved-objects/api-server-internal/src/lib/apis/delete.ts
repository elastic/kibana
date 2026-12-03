/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isNotFoundFromUnsupportedServer } from '@kbn/core-elasticsearch-server-internal';
import type { estypes } from '@elastic/elasticsearch';
import type { SavedObjectsRawDoc, SavedObjectsRawDocSource } from '@kbn/core-saved-objects-server';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import { ALL_NAMESPACES_STRING } from '@kbn/core-saved-objects-utils-server';
import type { SavedObjectsDeleteOptions } from '@kbn/core-saved-objects-api-server';
import { SavedObjectsUtils } from '@kbn/core-saved-objects-utils-server';
import { DEFAULT_REFRESH_SETTING } from '../constants';
import { deleteLegacyUrlAliases } from './internals/delete_legacy_url_aliases';
import { getExpectedVersionProperties, isFoundGetResponse } from './utils';
import { assertWritable, toStoredObject } from '../access_rules/object_checks';
import type { PreflightCheckNamespacesResult } from './helpers';
import type { ApiExecutionContext } from './types';

export interface PerformDeleteParams<T = unknown> {
  type: string;
  id: string;
  options: SavedObjectsDeleteOptions;
}

export const performDelete = async <T>(
  { type, id, options }: PerformDeleteParams<T>,
  {
    registry,
    helpers,
    allowedTypes,
    client,
    serializer,
    extensions = {},
    logger,
    mappings,
  }: ApiExecutionContext
): Promise<{}> => {
  const { common: commonHelper, preflight: preflightHelper } = helpers;
  const { securityExtension, accessRulesExtension } = extensions;
  const namespace = commonHelper.getCurrentNamespace(options.namespace);

  if (!allowedTypes.includes(type)) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
  }

  const { refresh = DEFAULT_REFRESH_SETTING, force } = options;
  const hasWriteRules = accessRulesExtension?.hasWriteRules(type) ?? false;
  let storedDoc: estypes.GetResponse<SavedObjectsRawDocSource> | undefined;

  if (securityExtension) {
    const nameAttribute = registry.getNameAttribute(type);

    const savedObjectResponse = await client.get<SavedObjectsRawDocSource>(
      {
        index: commonHelper.getIndexForType(type),
        id: serializer.generateRawId(namespace, type, id),
        // access rules need the full stored object, so reuse this read for them
        ...(!hasWriteRules && {
          _source_includes: [
            ...SavedObjectsUtils.getIncludedNameFields(type, nameAttribute),
            'accessControl',
          ],
        }),
      },
      { ignore: [404], meta: true }
    );
    storedDoc = savedObjectResponse.body;

    const saveObject = { attributes: savedObjectResponse.body._source?.[type] };
    const name = securityExtension.includeSavedObjectNames()
      ? SavedObjectsUtils.getName(nameAttribute, saveObject)
      : undefined;
    const accessControl = savedObjectResponse.body._source?.accessControl;
    // we don't need to pass existing namespaces in because we're only concerned with authorizing
    // the current space. This saves us from performing the preflight check if we're unauthorized
    await securityExtension?.authorizeDelete({
      namespace,
      object: { type, id, name, accessControl },
    });
  }

  let checkedDoc: SavedObjectsRawDoc | undefined;
  if (hasWriteRules) {
    if (!storedDoc) {
      const { body } = await client.get<SavedObjectsRawDocSource>(
        {
          index: commonHelper.getIndexForType(type),
          id: serializer.generateRawId(namespace, type, id),
        },
        { ignore: [404], meta: true }
      );
      storedDoc = body;
    }
    if (isFoundGetResponse(storedDoc)) {
      checkedDoc = storedDoc as SavedObjectsRawDoc;
      await assertWritable({
        accessRulesExtension,
        operation: 'delete',
        object: toStoredObject({ registry, helpers }, type, id, checkedDoc),
        namespace,
      });
    }
  }

  const rawId = serializer.generateRawId(namespace, type, id);
  let preflightResult: PreflightCheckNamespacesResult | undefined;

  if (registry.isMultiNamespace(type)) {
    // note: this check throws an error if the object is found but does not exist in this namespace
    preflightResult = await preflightHelper.preflightCheckNamespaces({
      type,
      id,
      namespace,
    });
    if (
      preflightResult.checkResult === 'found_outside_namespace' ||
      preflightResult.checkResult === 'not_found'
    ) {
      throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
    }
    const existingNamespaces = preflightResult.savedObjectNamespaces ?? [];
    if (
      !force &&
      (existingNamespaces.length > 1 || existingNamespaces.includes(ALL_NAMESPACES_STRING))
    ) {
      throw SavedObjectsErrorHelpers.createBadRequestError(
        'Unable to delete saved object that exists in multiple namespaces, use the `force` option to delete it anyway'
      );
    }
  }

  const { body, statusCode, headers } = await client.delete(
    {
      id: rawId,
      index: commonHelper.getIndexForType(type),
      // pin the delete to the version checked by access rules, if any
      ...getExpectedVersionProperties(undefined, checkedDoc),
      refresh,
    },
    { ignore: [404], meta: true }
  );

  if (isNotFoundFromUnsupportedServer({ statusCode, headers })) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundEsUnavailableError(type, id);
  }

  const deleted = body.result === 'deleted';
  if (deleted) {
    const namespaces = preflightResult?.savedObjectNamespaces;
    if (namespaces) {
      // This is a multi-namespace object type, and it might have legacy URL aliases that need to be deleted.
      await deleteLegacyUrlAliases({
        mappings,
        registry,
        client,
        getIndexForType: commonHelper.getIndexForType.bind(commonHelper),
        type,
        id,
        ...(namespaces.includes(ALL_NAMESPACES_STRING)
          ? { namespaces: [], deleteBehavior: 'exclusive' } // delete legacy URL aliases for this type/ID for all spaces
          : { namespaces, deleteBehavior: 'inclusive' }), // delete legacy URL aliases for this type/ID for these specific spaces
      }).catch((err) => {
        // The object has already been deleted, but we caught an error when attempting to delete aliases.
        // A consumer cannot attempt to delete the object again, so just log the error and swallow it.
        logger.error(`Unable to delete aliases when deleting an object: ${err.message}`);
      });
    }
    return {};
  }

  const deleteDocNotFound = body.result === 'not_found';
  // @ts-expect-error @elastic/elasticsearch doesn't declare error on DeleteResponse
  const deleteIndexNotFound = body.error && body.error.type === 'index_not_found_exception';
  if (deleteDocNotFound || deleteIndexNotFound) {
    // see "404s from missing index" above
    throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
  }

  throw new Error(
    `Unexpected Elasticsearch DELETE response: ${JSON.stringify({
      type,
      id,
      response: { body, statusCode },
    })}`
  );
};
