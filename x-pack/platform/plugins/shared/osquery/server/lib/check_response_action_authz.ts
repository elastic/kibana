/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import deepEqual from 'fast-deep-equal';
import type { CoreSetup, CoreStart, KibanaRequest } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { ParsedTechnicalFields } from '@kbn/rule-registry-plugin/common';
import type { CheckResponseActionAuthzParams } from '../types';
import { CustomHttpRequestError } from '../common/error';
import { containsDynamicQuery, replaceParamsQuery } from '../../common/utils/replace_params_query';
import type { ResolvedQueryReference } from './resolve_query_reference';
import { resolveQueryReference, toEcsMappingRecord } from './resolve_query_reference';

interface OsqueryCapabilities {
  writeLiveQueries: boolean;
  runSavedQueries: boolean;
  readPacks: boolean;
  readSavedQueries: boolean;
}

// Cache capability resolution per request so bulk operations (e.g., duplicating
// hundreds of rules) only call resolveCapabilities once per request. Evict on
// rejection so a transient failure is not sticky for the rest of the request.
const capabilitiesCache = new WeakMap<KibanaRequest, Promise<OsqueryCapabilities>>();
const referenceCache = new WeakMap<
  KibanaRequest,
  Map<string, Promise<ResolvedQueryReference | undefined>>
>();

const resolveCachedQueryReference = (
  request: KibanaRequest,
  coreStart: CoreStart,
  spaceId: string | undefined,
  reference: { saved_query_id?: string; pack_id?: string }
): Promise<ResolvedQueryReference | undefined> => {
  // Ids are unconstrained strings, so a separator-joined key collides: `saved_query_id: 'q'` with
  // `pack_id: '::'` and `saved_query_id: 'q::'` with no pack id would share one entry and resolve
  // each other's object. Rule import and bulk duplicate check many actions under one request.
  // Resolution trims ids and coalesces a missing space to `default`; key the same way so padded
  // ids and an omitted space share one lookup.
  const cacheKey = JSON.stringify([
    spaceId ?? DEFAULT_SPACE_ID,
    reference.saved_query_id?.trim(),
    reference.pack_id?.trim(),
  ]);
  let perRequest = referenceCache.get(request);

  if (!perRequest) {
    perRequest = new Map();
    referenceCache.set(request, perRequest);
  }

  const cache = perRequest;
  const cached = cache.get(cacheKey);

  if (cached) {
    return cached;
  }

  const pending = resolveQueryReference(coreStart, spaceId, reference).catch((error) => {
    cache.delete(cacheKey);
    throw error;
  });
  cache.set(cacheKey, pending);

  return pending;
};

export const getOsqueryCapabilities = (
  coreStart: CoreStart,
  request: KibanaRequest
): Promise<OsqueryCapabilities> => {
  let promise = capabilitiesCache.get(request);

  if (!promise) {
    promise = (async () => {
      const resolved = await coreStart.capabilities.resolveCapabilities(request, {
        capabilityPath: 'osquery.*',
      });

      return {
        writeLiveQueries: !!resolved.osquery.writeLiveQueries,
        runSavedQueries: !!resolved.osquery.runSavedQueries,
        readPacks: !!resolved.osquery.readPacks,
        readSavedQueries: !!resolved.osquery.readSavedQueries,
      };
    })().catch((error) => {
      capabilitiesCache.delete(request);
      throw error;
    });
    capabilitiesCache.set(request, promise);
  }

  return promise;
};

export interface AuthorizeOsqueryResponseActionResult {
  authorized: boolean;
  resolved?: ResolvedQueryReference;
}

/**
 * `writeLiveQueries` may supply SQL. `runSavedQueries` may only run a resolved saved query or pack.
 * Running a referenced object also requires read access to its type, mirroring the UI: a pack
 * needs `readPacks` for every caller, and a saved query run under `runSavedQueries` needs
 * `readSavedQueries`. Both are denied before the object is loaded.
 */
export const authorizeOsqueryResponseAction = async (
  coreStart: CoreStart,
  request: KibanaRequest,
  actionParams: CheckResponseActionAuthzParams,
  spaceId?: string,
  alertData?: ParsedTechnicalFields & { _index: string }
): Promise<AuthorizeOsqueryResponseActionResult> => {
  const { writeLiveQueries, runSavedQueries, readPacks, readSavedQueries } =
    await getOsqueryCapabilities(coreStart, request);
  const packId = actionParams.pack_id?.trim();
  const savedQueryId = actionParams.saved_query_id?.trim();

  // Dispatching a pack returns its name and every query's SQL, so even a caller who may write
  // arbitrary SQL must be able to read packs to run one.
  if (packId && !readPacks) {
    return { authorized: false };
  }

  if (writeLiveQueries) {
    return { authorized: true };
  }

  if (!runSavedQueries) {
    return { authorized: false };
  }

  // A pack reference takes precedence over a saved query one, as in `resolveQueryReference`.
  if (!packId && savedQueryId && !readSavedQueries) {
    return { authorized: false };
  }

  const resolved = await resolveCachedQueryReference(request, coreStart, spaceId, {
    saved_query_id: actionParams.saved_query_id,
    pack_id: actionParams.pack_id,
  });

  if (!resolved) {
    return { authorized: false };
  }

  return {
    authorized: callerSuppliedQueryMatches(actionParams, resolved, alertData),
    resolved,
  };
};

export const isOsqueryResponseActionAuthorized = async (
  coreStart: CoreStart,
  request: KibanaRequest,
  actionParams: CheckResponseActionAuthzParams,
  spaceId?: string,
  alertData?: ParsedTechnicalFields & { _index: string }
): Promise<boolean> =>
  (await authorizeOsqueryResponseAction(coreStart, request, actionParams, spaceId, alertData))
    .authorized;

const callerSuppliedQueryMatches = (
  actionParams: CheckResponseActionAuthzParams,
  resolved: ResolvedQueryReference,
  alertData?: ParsedTechnicalFields & { _index: string }
): boolean => {
  // Pack response actions persist a copy of the pack's queries. Ad-hoc queries[]
  // (no pack_id) is writeLiveQueries. saved_query_id + queries[] is not a pack.
  if (actionParams.queries?.length && !actionParams.pack_id?.trim()) {
    return false;
  }

  // A pack action persists a copy of the pack's queries. Dispatch rebuilds the query set from the
  // pack itself, so an unvouched-for copy cannot change what SQL runs — but it is still persisted
  // on the rule and is read to decide whether to dispatch per alert with parameter substitution.
  // Require every persisted entry to match a stored pack query so that decision cannot be steered.
  if (actionParams.queries?.length && actionParams.pack_id?.trim()) {
    const storedQueries = resolved.queries ?? [];

    const everyQueryMatchesPack = actionParams.queries.every(
      (suppliedQuery) =>
        suppliedQuery.query === undefined ||
        storedQueries.some((stored) =>
          queriesMatch(suppliedQuery.query as string, stored, alertData)
        )
    );

    if (!everyQueryMatchesPack) {
      return false;
    }
  }

  if (actionParams.query !== undefined) {
    const storedQueries = resolved.queries ?? (resolved.query ? [resolved.query] : []);

    if (
      !storedQueries.some((stored) => queriesMatch(actionParams.query as string, stored, alertData))
    ) {
      return false;
    }
  }

  const suppliedMapping = toEcsMappingRecord(actionParams.ecs_mapping);

  // An absent or empty mapping asserts nothing. The rule-action form defaults `ecs_mapping` to
  // `{}`, so treating empty as an assertion of emptiness would deny every unrelated edit to an
  // action whose mapping does not match the referenced object, leaving removal as the only
  // possible change. A mapping cannot widen what SQL runs on the host, and dispatch derives the
  // stored mapping for stored content anyway, so there is nothing to vouch for here.
  if (suppliedMapping !== undefined) {
    // Packs carry `ecs_mapping` per query rather than at the top level, so `resolved.ecs_mapping`
    // is always undefined for them and a top-level mapping could never be satisfied. Match
    // against the pack's per-query mappings instead; a mapping matching none of them still fails.
    const storedMappings = resolved.isPack
      ? (resolved.queryEcsMappings ?? [])
      : [toEcsMappingRecord(resolved.ecs_mapping)];

    if (!storedMappings.some((stored) => deepEqual(suppliedMapping, stored))) {
      return false;
    }
  }

  return true;
};

const queriesMatch = (
  supplied: string,
  stored: string,
  alertData?: ParsedTechnicalFields & { _index: string }
): boolean => {
  if (supplied === stored) {
    return true;
  }

  if (!alertData || !containsDynamicQuery(stored)) {
    return false;
  }

  return replaceParamsQuery(stored, alertData).result === supplied;
};

/** Throws 403 if the request is not authorized for the given osquery response action. */
export const checkResponseActionAuthz = async (
  core: CoreSetup,
  request: KibanaRequest,
  actionParams: CheckResponseActionAuthzParams,
  spaceId?: string
): Promise<void> => {
  const [coreStart] = await core.getStartServices();
  const isAuthorized = await isOsqueryResponseActionAuthorized(
    coreStart,
    request,
    actionParams,
    spaceId
  );

  if (!isAuthorized) {
    throw new CustomHttpRequestError(
      'User is not authorized to create/update osquery response action',
      403
    );
  }
};

/**
 * Capability-only authorization for an osquery response action: mirrors the capability gates of
 * {@link authorizeOsqueryResponseAction} but does NOT resolve the referenced saved query/pack or
 * check the SQL. Used to re-authorize a *retained* (unchanged) action on a rule write, where
 * re-resolving a since-deleted reference would wrongly make the rule uneditable.
 */
export const isOsqueryResponseActionCapabilityAuthorized = async (
  coreStart: CoreStart,
  request: KibanaRequest,
  actionParams: Pick<
    CheckResponseActionAuthzParams,
    'saved_query_id' | 'pack_id' | 'query' | 'queries'
  >
): Promise<boolean> => {
  const { writeLiveQueries, runSavedQueries, readPacks, readSavedQueries } =
    await getOsqueryCapabilities(coreStart, request);
  const packId = actionParams.pack_id?.trim();
  const savedQueryId = actionParams.saved_query_id?.trim();

  // Dispatching a pack returns its name and every query's SQL, so even a caller who may write
  // arbitrary SQL must be able to read packs to run one.
  if (packId && !readPacks) {
    return false;
  }

  if (writeLiveQueries) {
    return true;
  }

  if (!runSavedQueries) {
    return false;
  }

  // `runSavedQueries` only authorizes running a referenced saved query or pack, not inline SQL.
  if (!packId && !savedQueryId) {
    return false;
  }

  // A pack reference takes precedence over a saved query one, as in `resolveQueryReference`.
  if (!packId && savedQueryId && !readSavedQueries) {
    return false;
  }

  return true;
};

/** Throws 403 if the request lacks the osquery capability for a retained response action. */
export const checkResponseActionCapabilities = async (
  core: CoreSetup,
  request: KibanaRequest,
  actionParams: Pick<
    CheckResponseActionAuthzParams,
    'saved_query_id' | 'pack_id' | 'query' | 'queries'
  >
): Promise<void> => {
  const [coreStart] = await core.getStartServices();
  const isAuthorized = await isOsqueryResponseActionCapabilityAuthorized(
    coreStart,
    request,
    actionParams
  );

  if (!isAuthorized) {
    throw new CustomHttpRequestError(
      'User is not authorized to create/update osquery response action',
      403
    );
  }
};
