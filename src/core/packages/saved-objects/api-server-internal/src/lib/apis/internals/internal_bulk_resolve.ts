/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { MgetResponseItem } from '@elastic/elasticsearch/lib/api/types';

import { isNotFoundFromUnsupportedServer } from '@kbn/core-elasticsearch-server-internal';
import type { Right } from '@kbn/core-saved-objects-api-server';
import {
  type SavedObjectsBulkResolveObject,
  type SavedObjectsResolveOptions,
  type SavedObjectsResolveResponse,
  type SavedObjectsIncrementCounterField,
  type SavedObjectsIncrementCounterOptions,
  type Either,
  isLeft,
  left,
  right,
  isRight,
} from '@kbn/core-saved-objects-api-server';
import { SavedObjectsUtils } from '@kbn/core-saved-objects-utils-server';
import {
  type SavedObjectsRawDocSource,
  type SavedObject,
  type BulkResolveError,
  type ISavedObjectsSerializer,
  type SavedObjectsRawDoc,
  type WithAuditName,
  SavedObjectsErrorHelpers,
  getOlsObjectKey,
} from '@kbn/core-saved-objects-server';
import {
  LEGACY_URL_ALIAS_TYPE,
  type LegacyUrlAlias,
} from '@kbn/core-saved-objects-base-server-internal';
import {
  CORE_USAGE_STATS_ID,
  CORE_USAGE_STATS_TYPE,
  REPOSITORY_RESOLVE_OUTCOME_STATS,
} from '@kbn/core-usage-data-base-server-internal';
import pMap from 'p-map';
import {
  getCurrentTime,
  getSavedObjectFromSource,
  isMgetDoc,
  normalizeNamespace,
  rawDocExistsInNamespace,
} from '../utils';
import type { ApiExecutionContext } from '../types';
import type { RepositoryAuditScope } from '../helpers';
import type { RepositoryEsClient } from '../../repository_es_client';

const MAX_CONCURRENT_RESOLVE = 10;

/**
 * Parameters for the internal bulkResolve function.
 *
 * @internal
 */
export interface InternalBulkResolveParams {
  objects: SavedObjectsBulkResolveObject[];
  options?: SavedObjectsResolveOptions;
  incrementCounterInternal: <T = unknown>(
    type: string,
    id: string,
    counterFields: Array<string | SavedObjectsIncrementCounterField>,
    options?: SavedObjectsIncrementCounterOptions<T>
  ) => Promise<SavedObject<T>>;
  /** The audit scope of the call, which holds the extensions' events. */
  auditScope: RepositoryAuditScope;
}

/**
 * The response when objects are resolved.
 *
 * @public
 */
export interface InternalSavedObjectsBulkResolveResponse<T = unknown> {
  resolved_objects: Array<SavedObjectsResolveResponse<T> | BulkResolveError>;
}

type AliasInfo = Pick<LegacyUrlAlias, 'targetId' | 'purpose'>;

export async function internalBulkResolve<T>(
  params: InternalBulkResolveParams,
  apiExecutionContext: ApiExecutionContext
): Promise<InternalSavedObjectsBulkResolveResponse<T>> {
  const { incrementCounterInternal, objects, options = {}, auditScope } = params;

  const { registry, allowedTypes, client, serializer } = apiExecutionContext;
  const {
    common: commonHelper,
    migration: migrationHelper,
    ols: olsHelper,
  } = apiExecutionContext.helpers;
  const { securityExtension } = apiExecutionContext.extensions;

  if (objects.length === 0) {
    return { resolved_objects: [] };
  }

  const allObjects = validateObjectTypes(objects, allowedTypes);
  const validObjects = allObjects.filter(isRight);

  const namespace = normalizeNamespace(options.namespace);
  const { migrationVersionCompatibility } = options;

  const aliasDocs = await fetchAndUpdateAliases(
    validObjects,
    client,
    serializer,
    commonHelper.getIndexForType.bind(commonHelper),
    namespace
  );

  const docsToBulkGet: Array<{ _id: string; _index: string }> = [];
  const aliasInfoArray: Array<AliasInfo | undefined> = [];
  validObjects.forEach(({ value: { type, id } }, i) => {
    const objectIndex = commonHelper.getIndexForType(type);
    docsToBulkGet.push({
      // attempt to find an exact match for the given ID
      _id: serializer.generateRawId(namespace, type, id),
      _index: objectIndex,
    });
    const aliasDoc = aliasDocs[i];
    if (aliasDoc?.found) {
      const legacyUrlAlias: LegacyUrlAlias = aliasDoc._source![LEGACY_URL_ALIAS_TYPE];
      if (!legacyUrlAlias.disabled) {
        docsToBulkGet.push({
          // also attempt to find a match for the legacy URL alias target ID
          _id: serializer.generateRawId(namespace, type, legacyUrlAlias.targetId),
          _index: objectIndex,
        });
        const { targetId, purpose } = legacyUrlAlias;
        aliasInfoArray.push({ targetId, purpose });
        return;
      }
    }
    aliasInfoArray.push(undefined);
  });

  const bulkGetResponse = docsToBulkGet.length
    ? await client.mget<SavedObjectsRawDocSource>(
        { docs: docsToBulkGet },
        { ignore: [404], meta: true }
      )
    : undefined;
  // exit early if a 404 isn't from elasticsearch
  if (
    bulkGetResponse &&
    isNotFoundFromUnsupportedServer({
      statusCode: bulkGetResponse.statusCode,
      headers: bulkGetResponse.headers,
    })
  ) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundEsUnavailableError();
  }

  // The documents found in the namespace for each valid object: the exact match, and the target of
  // its legacy URL alias.
  let getResponseIndex = 0;
  const matches = validObjects.map<ResolveMatch>(({ value: { type, id } }, i) => {
    const exactMatchDoc = bulkGetResponse?.body.docs[getResponseIndex++];
    const aliasInfo = aliasInfoArray[i];
    const aliasMatchDoc =
      aliasInfo !== undefined ? bulkGetResponse?.body.docs[getResponseIndex++] : undefined;
    const isFound = (doc?: MgetResponseItem<SavedObjectsRawDocSource>) =>
      isMgetDoc(doc) &&
      doc.found &&
      rawDocExistsInNamespace(registry, doc as SavedObjectsRawDoc, namespace)
        ? (doc as SavedObjectsRawDoc)
        : undefined;
    return {
      type,
      id,
      aliasInfo,
      exactMatchDoc: isFound(exactMatchDoc),
      aliasMatchDoc: isFound(aliasMatchDoc),
      isOlsEnforced: olsHelper.isEnforced(type),
    };
  });

  const getSavedObject = async (
    objectType: string,
    objectId: string,
    doc: SavedObjectsRawDoc
  ): Promise<SavedObject<T>> => {
    const object = getSavedObjectFromSource<T>(registry, objectType, objectId, doc, {
      migrationVersionCompatibility,
    });
    // migrate and decrypt document
    const migrated = await migrationHelper.migrateAndDecryptStorageDocument({
      document: object,
      typeMap: undefined,
    });
    if (securityExtension) {
      (migrated as WithAuditName<SavedObject<T>>).name = SavedObjectsUtils.getName(
        registry.getNameAttribute(objectType),
        migrated
      );
    }
    return migrated;
  };

  // Migrates the documents that can become the result. Without OLS, that is the exact match, or
  // the alias target when there is no exact match. With OLS, the alias target can also become the
  // result when OLS hides the exact match.
  //
  // This also decrypts them before RBAC and OLS decide, unlike `get`. A document is only returned
  // when both allow it. Deciding first needs RBAC's authorization split from its redaction, as in
  // `get`, before a type that uses `resolve` gets an access policy
  // (https://github.com/elastic/kibana/issues/309732).
  const migrated = await pMap(
    matches,
    async ({ type, id, aliasInfo, exactMatchDoc, aliasMatchDoc, isOlsEnforced }) => {
      const toResult = async (objectId: string, doc: SavedObjectsRawDoc) => {
        try {
          return {
            ok: true as const,
            object: await getSavedObject(type, objectId, doc),
          };
        } catch (error) {
          return {
            ok: false as const,
            error: { type, id, error: decorateMigrationError(error) },
          };
        }
      };
      return {
        exact: exactMatchDoc ? await toResult(id, exactMatchDoc) : undefined,
        alias:
          aliasMatchDoc && (isOlsEnforced || !exactMatchDoc)
            ? await toResult(aliasInfo!.targetId, aliasMatchDoc)
            : undefined,
      };
    },
    { concurrency: MAX_CONCURRENT_RESOLVE }
  );

  const resolveCounter = new ResolveCounter();
  try {
    // The results as they are without OLS. Objects of an enforced type that have both matches add
    // the alias target as an extra result, so that RBAC authorizes, redacts, and audits it in the
    // same privilege request, in case OLS hides the exact match.
    const candidates = matches.map((match, i) =>
      getOutcome(match, migrated[i], {
        exact: !!match.exactMatchDoc,
        alias: !!match.aliasMatchDoc,
      })
    );
    const extraIndexes = new Map<number, number>();
    const extras: Array<SavedObjectsResolveResponse<T>> = [];
    matches.forEach(({ isOlsEnforced, exactMatchDoc, aliasInfo }, i) => {
      const alias = migrated[i].alias;
      if (isOlsEnforced && exactMatchDoc && alias?.ok) {
        extraIndexes.set(i, allObjects.length + extras.length);
        extras.push({
          saved_object: alias.object,
          outcome: 'aliasMatch',
          alias_target_id: aliasInfo!.targetId,
          alias_purpose: aliasInfo!.purpose,
        });
      }
    });

    let validIndex = 0;
    const unauthorizedResults = [
      ...allObjects.map((either) => (isLeft(either) ? either.value : candidates[validIndex++])),
      ...extras,
    ];
    matches.forEach(({ isOlsEnforced }, i) => {
      if (!isOlsEnforced) {
        recordOutcome(resolveCounter, candidates[i]);
      }
    });

    // RBAC decides first, in one privilege request that also primes OLS recovery.
    const authorizedResults = securityExtension
      ? await securityExtension.authorizeAndRedactInternalBulkResolve({
          namespace,
          objects: unauthorizedResults,
          auditScope,
        })
      : unauthorizedResults;

    // OLS then decides for every match of an enforced type, so that neither a conflict nor an alias
    // outcome reveals a match the caller cannot view.
    const olsDecisions = await olsHelper.authorize(
      'view',
      namespace,
      matches.flatMap(({ type, id, aliasInfo, exactMatchDoc, aliasMatchDoc, isOlsEnforced }) =>
        isOlsEnforced
          ? [
              ...(exactMatchDoc ? [{ type, id, source: exactMatchDoc._source }] : []),
              ...(aliasMatchDoc
                ? [
                    {
                      type,
                      id: aliasInfo!.targetId,
                      source: aliasMatchDoc._source,
                    },
                  ]
                : []),
            ]
          : []
      ),
      auditScope
    );
    const isVisible = (type: string, id: string) => !olsHelper.getError(olsDecisions, { type, id });

    validIndex = 0;
    const results = allObjects.map((either, allIndex) => {
      const authorized = authorizedResults[allIndex];
      if (isLeft(either)) {
        return authorized;
      }
      const i = validIndex++;
      const match = matches[i];
      if (!match.isOlsEnforced) {
        return authorized;
      }

      const extraIndex = extraIndexes.get(i);
      const result = getVisibleOutcome(
        match,
        migrated[i],
        authorized,
        extraIndex !== undefined
          ? (authorizedResults[extraIndex] as SavedObjectsResolveResponse<T>)
          : undefined,
        {
          exact: !!match.exactMatchDoc && isVisible(match.type, match.id),
          alias: !!match.aliasMatchDoc && isVisible(match.type, match.aliasInfo!.targetId),
        }
      );
      recordOutcome(resolveCounter, result);
      return result;
    });

    // An extra alias target that is neither returned nor denied was only looked at to decide the
    // outcome, so its held audit event is dropped.
    const returned = new Set(
      results.flatMap((result) =>
        SavedObjectsErrorHelpers.isBulkResolveError(result)
          ? []
          : [getOlsObjectKey(result.saved_object.type, result.saved_object.id)]
      )
    );
    for (const i of extraIndexes.keys()) {
      const { type, aliasInfo } = matches[i];
      const key = getOlsObjectKey(type, aliasInfo!.targetId);
      if (!returned.has(key) && isVisible(type, aliasInfo!.targetId)) {
        auditScope.recordOmitted(key);
      }
    }

    return { resolved_objects: results };
  } finally {
    incrementCounterInternal(
      CORE_USAGE_STATS_TYPE,
      CORE_USAGE_STATS_ID,
      resolveCounter.getCounterFields(),
      { refresh: false }
    ).catch(() => {}); // if the call fails for some reason, intentionally swallow the error
  }
}

/** The documents found in the namespace for one object. */
interface ResolveMatch {
  type: string;
  id: string;
  aliasInfo?: AliasInfo;
  exactMatchDoc?: SavedObjectsRawDoc;
  aliasMatchDoc?: SavedObjectsRawDoc;
  isOlsEnforced: boolean;
}

/** A migrated document, or the error that its migration threw. */
type MigratedResult<T> =
  | { ok: true; object: SavedObject<T> }
  | { ok: false; error: BulkResolveError };

/** The migrated documents of one object. */
interface MigratedMatch<T> {
  exact?: MigratedResult<T>;
  alias?: MigratedResult<T>;
}

/**
 * Returns the outcome of one object from the matches that count, without redaction.
 *
 * @param match The object's matches.
 * @param migrated The object's migrated documents.
 * @param found Which matches count.
 * @returns The outcome, a migration error, or a not found error.
 */
function getOutcome<T>(
  { type, id, aliasInfo }: ResolveMatch,
  { exact, alias }: MigratedMatch<T>,
  found: { exact: boolean; alias: boolean }
): SavedObjectsResolveResponse<T> | BulkResolveError {
  if (found.exact) {
    if (!exact!.ok) {
      return exact!.error;
    }
    return found.alias
      ? {
          saved_object: exact!.object,
          outcome: 'conflict',
          alias_target_id: aliasInfo!.targetId,
          alias_purpose: aliasInfo!.purpose,
        }
      : { saved_object: exact!.object, outcome: 'exactMatch' };
  }
  if (found.alias) {
    if (!alias!.ok) {
      return alias!.error;
    }
    return {
      saved_object: alias!.object,
      outcome: 'aliasMatch',
      alias_target_id: aliasInfo!.targetId,
      alias_purpose: aliasInfo!.purpose,
    };
  }
  return {
    type,
    id,
    error: SavedObjectsErrorHelpers.createGenericNotFoundError(type, id),
  };
}

/**
 * Returns the outcome of one object of an enforced type from the matches the caller can view,
 * using the documents that RBAC redacted.
 *
 * @param match The object's matches.
 * @param migrated The object's migrated documents.
 * @param authorized The redacted result as it is without OLS.
 * @param authorizedAlias The redacted alias target, when the object has both matches.
 * @param visible Which matches the caller can view.
 * @returns The outcome, a migration error of a visible match, or a not found error.
 */
function getVisibleOutcome<T>(
  match: ResolveMatch,
  migrated: MigratedMatch<T>,
  authorized: SavedObjectsResolveResponse<T> | BulkResolveError,
  authorizedAlias: SavedObjectsResolveResponse<T> | undefined,
  visible: { exact: boolean; alias: boolean }
): SavedObjectsResolveResponse<T> | BulkResolveError {
  if (SavedObjectsErrorHelpers.isBulkResolveError(authorized)) {
    // The result without OLS is an error: no match, or a match that failed to migrate. A match the
    // caller cannot view is reported as missing, whatever its migration did.
    if (visible.exact || (visible.alias && !match.exactMatchDoc)) {
      return authorized;
    }
    if (visible.alias) {
      return authorizedAlias ?? getMigrationError(migrated.alias) ?? notFound(match);
    }
    return notFound(match);
  }

  const { saved_object: savedObject, outcome } = authorized;
  if (visible.exact) {
    return visible.alias || outcome !== 'conflict'
      ? authorized
      : { saved_object: savedObject, outcome: 'exactMatch' };
  }
  if (visible.alias) {
    return outcome === 'aliasMatch'
      ? authorized
      : (authorizedAlias ?? getMigrationError(migrated.alias) ?? notFound(match));
  }
  return notFound(match);
}

/**
 * Returns the error of a document that failed to migrate.
 *
 * @param result The migrated document, if any.
 * @returns The error, or `undefined` when the document migrated or is missing.
 */
const getMigrationError = <T>(result?: MigratedResult<T>) =>
  result && !result.ok ? result.error : undefined;

/**
 * Returns the not found error of an object.
 *
 * @param match The object.
 * @returns The error.
 */
const notFound = ({ type, id }: ResolveMatch): BulkResolveError => ({
  type,
  id,
  error: SavedObjectsErrorHelpers.createGenericNotFoundError(type, id),
});

/**
 * Wraps the error that a migration threw.
 *
 * @param error The error.
 * @returns The decorated error.
 */
const decorateMigrationError = (error: Error) =>
  SavedObjectsErrorHelpers.decorateGeneralError(
    error,
    'Failed to migrate document to the latest version.'
  );

/**
 * Records the outcome of one result in the usage counter. A migration error is not counted.
 *
 * @param counter The counter.
 * @param result The result.
 */
function recordOutcome<T>(
  counter: ResolveCounter,
  result: SavedObjectsResolveResponse<T> | BulkResolveError
) {
  if (!SavedObjectsErrorHelpers.isBulkResolveError(result)) {
    counter.recordOutcome(OUTCOME_STATS[result.outcome]);
  } else if (SavedObjectsErrorHelpers.isNotFoundError(result.error)) {
    counter.recordOutcome(REPOSITORY_RESOLVE_OUTCOME_STATS.NOT_FOUND);
  }
}

const OUTCOME_STATS: Record<SavedObjectsResolveResponse['outcome'], string> = {
  exactMatch: REPOSITORY_RESOLVE_OUTCOME_STATS.EXACT_MATCH,
  aliasMatch: REPOSITORY_RESOLVE_OUTCOME_STATS.ALIAS_MATCH,
  conflict: REPOSITORY_RESOLVE_OUTCOME_STATS.CONFLICT,
};

/** Separates valid and invalid object types */
function validateObjectTypes(objects: SavedObjectsBulkResolveObject[], allowedTypes: string[]) {
  return objects.map<Either<BulkResolveError, SavedObjectsBulkResolveObject>>((object) => {
    const { type, id } = object;
    if (!allowedTypes.includes(type)) {
      return left({
        type,
        id,
        error: SavedObjectsErrorHelpers.createUnsupportedTypeError(type),
      });
    }
    return right(object);
  });
}

async function fetchAndUpdateAliases(
  validObjects: Array<Right<SavedObjectsBulkResolveObject>>,
  client: RepositoryEsClient,
  serializer: ISavedObjectsSerializer,
  getIndexForType: (type: string) => string,
  namespace: string | undefined
) {
  if (validObjects.length === 0) {
    return [];
  }

  const time = getCurrentTime();
  const bulkUpdateDocs = validObjects
    .map(({ value: { type, id } }) => [
      {
        update: {
          _id: serializer.generateRawLegacyUrlAliasId(namespace, type, id),
          _index: getIndexForType(LEGACY_URL_ALIAS_TYPE),
          _source: true,
        },
      },
      {
        script: {
          source: `
            if (ctx._source[params.type].disabled != true) {
              if (ctx._source[params.type].resolveCounter == null) {
                ctx._source[params.type].resolveCounter = 1;
              }
              else {
                ctx._source[params.type].resolveCounter += 1;
              }
              ctx._source[params.type].lastResolved = params.time;
              ctx._source.updated_at = params.time;
            }
          `,
          lang: 'painless',
          params: {
            type: LEGACY_URL_ALIAS_TYPE,
            time,
          },
        },
      },
    ])
    .flat();

  const bulkUpdateResponse = await client.bulk({
    refresh: false,
    require_alias: true,
    operations: bulkUpdateDocs,
  });
  return bulkUpdateResponse.items.map((item) => {
    // Map the bulk update response to the `_source` fields that were returned for each document
    return item.update?.get;
  });
}

class ResolveCounter {
  private record = new Map<string, number>();

  public recordOutcome(outcome: string) {
    const val = this.record.get(outcome) ?? 0;
    this.record.set(outcome, val + 1);
  }

  public getCounterFields() {
    const counterFields: SavedObjectsIncrementCounterField[] = [];
    let total = 0;
    for (const [fieldName, incrementBy] of this.record.entries()) {
      total += incrementBy;
      counterFields.push({ fieldName, incrementBy });
    }
    if (total > 0) {
      counterFields.push({ fieldName: REPOSITORY_RESOLVE_OUTCOME_STATS.TOTAL, incrementBy: total });
    }
    return counterFields;
  }
}
