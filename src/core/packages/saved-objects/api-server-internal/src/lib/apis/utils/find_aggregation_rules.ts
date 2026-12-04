/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Boom from '@hapi/boom';
import type {
  ISavedObjectsSpacesExtension,
  SavedObjectsExtensions,
} from '@kbn/core-saved-objects-server';
import type { SavedObjectsFindInternalOptions } from '@kbn/core-saved-objects-api-server';
import {
  ALL_NAMESPACES_STRING,
  DEFAULT_NAMESPACE_STRING,
} from '@kbn/core-saved-objects-utils-server';
import type { FindAggregationRules } from '../../search';

export const isForbiddenError = (err: unknown): boolean =>
  Boom.isBoom(err) && err.output.payload.statusCode === 403;

/**
 * The aggregation rules of a call marked by `GET /api/saved_objects/_find`, or `undefined` for any
 * other call. Namespaces are restricted only when the mark asks for it and the repository has the
 * Spaces or Security extension.
 */
export const getFindAggregationRules = (
  { restrictAggregations }: SavedObjectsFindInternalOptions,
  { spacesExtension, securityExtension, encryptionExtension }: SavedObjectsExtensions,
  allowedTypes: string[]
): FindAggregationRules | undefined =>
  restrictAggregations && {
    namespaces: restrictAggregations.namespaces && Boolean(spacesExtension || securityExtension),
    encryptedAttributes: allowedTypes.flatMap((type) =>
      [...(encryptionExtension?.getEncryptedAttributes(type) ?? [])].map(
        (attribute) => `${type}.${attribute}`
      )
    ),
  };

interface SearchableSpaces {
  /** The spaces that the documents are searched in. */
  namespaces: string[];
  /** Every space the caller may search, when the lookup fetched them all. */
  searchable?: string[];
}

/**
 * Looks up the spaces a `find` call searches. When `terms` on `namespaces` are scoped and the call
 * requests explicit spaces, one lookup of all spaces serves both, so the spaces are fetched and
 * audited once.
 */
export const getSearchableSpaces = async (
  spacesExtension: ISavedObjectsSpacesExtension,
  requested: string[] | undefined,
  scopesNamespacesTerms: boolean
): Promise<SearchableSpaces> => {
  if (!scopesNamespacesTerms || !requested?.length) {
    return { namespaces: await spacesExtension.getSearchableNamespaces(requested) };
  }
  const searchable = await spacesExtension.getSearchableNamespaces([ALL_NAMESPACES_STRING]);
  return {
    namespaces: requested.includes(ALL_NAMESPACES_STRING)
      ? searchable
      : requested.filter((space) => searchable.includes(space)),
    searchable,
  };
};

/**
 * The spaces that root-scope `terms` on `namespaces` may return buckets for, `*` included. The
 * searched spaces are always in it, since the space lookup is stricter than searching a type.
 */
export const getAuthorizedSpaces = async (
  spacesExtension: ISavedObjectsSpacesExtension | undefined,
  { namespaces, searchable }: SearchableSpaces
): Promise<string[]> => {
  if (!spacesExtension) {
    return [DEFAULT_NAMESPACE_STRING, ALL_NAMESPACES_STRING];
  }
  if (searchable) {
    return [...searchable, ALL_NAMESPACES_STRING];
  }
  try {
    const allSearchable = await spacesExtension.getSearchableNamespaces([ALL_NAMESPACES_STRING]);
    return [...allSearchable, ...namespaces, ALL_NAMESPACES_STRING];
  } catch (err) {
    if (isForbiddenError(err)) {
      return [...namespaces, ALL_NAMESPACES_STRING];
    }
    throw err;
  }
};
