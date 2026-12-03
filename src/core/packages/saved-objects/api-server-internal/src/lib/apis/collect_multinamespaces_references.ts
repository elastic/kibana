/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  SavedObjectsCollectMultiNamespaceReferencesObject,
  SavedObjectsCollectMultiNamespaceReferencesOptions,
  SavedObjectsCollectMultiNamespaceReferencesResponse,
} from '@kbn/core-saved-objects-api-server';
import type { ApiExecutionContext } from './types';
import { collectMultiNamespaceReferences } from './internals/collect_multi_namespace_references';
import { checkReadableObjects, loadStoredObjectsForReadRules } from '../access_rules/object_checks';

export interface PerformCreateParams<T = unknown> {
  objects: SavedObjectsCollectMultiNamespaceReferencesObject[];
  options: SavedObjectsCollectMultiNamespaceReferencesOptions;
}

export const performCollectMultiNamespaceReferences = async <T>(
  { objects, options }: PerformCreateParams<T>,
  { registry, helpers, allowedTypes, client, serializer, extensions = {} }: ApiExecutionContext
): Promise<SavedObjectsCollectMultiNamespaceReferencesResponse> => {
  const { common: commonHelper } = helpers;
  const { securityExtension, accessRulesExtension } = extensions;

  const namespace = commonHelper.getCurrentNamespace(options.namespace);
  const response = await collectMultiNamespaceReferences({
    registry,
    allowedTypes,
    client,
    serializer,
    getIndexForType: commonHelper.getIndexForType.bind(commonHelper),
    createPointInTimeFinder: commonHelper.createPointInTimeFinder.bind(commonHelper),
    securityExtension,
    objects,
    options: { ...options, namespace },
  });
  if (!accessRulesExtension) {
    return response;
  }

  // Objects the read rules deny are reported as missing, and are removed from the inbound
  // references of other objects, so neither their spaces nor their references are disclosed.
  const loaded = await loadStoredObjectsForReadRules(
    { registry, helpers, client, serializer, extensions },
    response.objects.map(({ type, id, isMissing }) =>
      isMissing ? undefined : { type, id, namespace }
    )
  );
  const readable = await checkReadableObjects({ accessRulesExtension, objects: loaded, namespace });
  const deniedKeys = new Set(
    response.objects.filter((_, index) => !readable[index]).map(({ type, id }) => `${type}:${id}`)
  );
  if (deniedKeys.size === 0) {
    return response;
  }
  return {
    objects: response.objects.map((object) => {
      if (deniedKeys.has(`${object.type}:${object.id}`)) {
        const { type, id } = object;
        return { type, id, spaces: [], inboundReferences: [], isMissing: true };
      }
      return {
        ...object,
        inboundReferences: object.inboundReferences.filter(
          ({ type, id }) => !deniedKeys.has(`${type}:${id}`)
        ),
      };
    }),
  };
};
