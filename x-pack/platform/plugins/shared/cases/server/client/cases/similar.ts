/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { ObservableType } from '../../../common/types/domain/observable/v1';
import type { Similarity } from '../../../common/types/domain';
import {
  MAX_OBSERVABLES_PER_CASE,
  MAX_SIMILAR_OBSERVABLE_CASES,
  MAX_SIMILAR_SOURCE_OBSERVABLES,
} from '../../../common/constants';
import type { CasesSimilarResponse, SimilarCasesSearchRequest } from '../../../common/types/api';
import {
  SimilarCasesSearchRequestSchema,
  CasesSimilarResponseSchema,
} from '../../../common/types/api';
import { decodeWithExcessOrThrowZod, decodeOrThrowZod } from '../../common/runtime_types';

import { createCaseError } from '../../common/error';
import type { CasesClient, CasesClientArgs } from '..';
import { mergeObservablesPreview } from '../../common/utils';
import { convertSortField } from '../utils';
import { Operations } from '../../authorization';
import { getAvailableObservableTypesMap } from '../observable_types';
import type { ObservableKey } from '../../services/observables';
import { observableKey } from '../../services/observables';
import { DEFAULT_PER_PAGE } from '../../routes/api';
import {
  countCasesByObservableKeys,
  searchCasesByObservableKeys,
} from './search_cases_by_observables';

/** The keys, once each, in first-seen order. */
const uniqueKeys = (observables: ObservableKey[]): ObservableKey[] => {
  const unique = new Map<string, ObservableKey>();
  for (const { typeKey, value } of observables) {
    unique.set(observableKey({ typeKey, value }), { typeKey, value });
  }

  return [...unique.values()];
};

/**
 * The shared observables once each, in the source case's order, with their type labels. Types
 * that are no longer configured are left out.
 */
const toSimilarities = (
  observables: ObservableKey[],
  sourceOrder: Map<string, number>,
  availableObservableTypes: Map<string, ObservableType>
): Similarity[] => {
  const position = (key: ObservableKey) => sourceOrder.get(observableKey(key)) ?? sourceOrder.size;

  return uniqueKeys(observables)
    .sort((a, b) => position(a) - position(b))
    .flatMap(({ typeKey, value }) => {
      const type = availableObservableTypes.get(typeKey);
      return type != null ? [{ typeKey, value, typeLabel: type.label }] : [];
    });
};

/**
 * Picks the source observables similar cases matches on, from how many other cases hold each. It
 * drops those no other case holds (they match nothing) and those more than
 * `MAX_SIMILAR_OBSERVABLE_CASES` cases hold (common values that carry no signal), then keeps the
 * ones the fewest cases hold, up to `MAX_SIMILAR_SOURCE_OBSERVABLES`.
 */
export const selectSimilarKeys = (
  keys: ObservableKey[],
  counts: number[]
): { matchKeys: ObservableKey[]; skippedCommon: number } => {
  const held = keys
    .map((key, index) => ({ key, count: counts[index] ?? 0 }))
    .filter(({ count }) => count > 0);
  const rare = held.filter(({ count }) => count <= MAX_SIMILAR_OBSERVABLE_CASES);

  return {
    matchKeys: rare
      .sort((a, b) => a.count - b.count)
      .slice(0, MAX_SIMILAR_SOURCE_OBSERVABLES)
      .map(({ key }) => key),
    skippedCommon: held.length - rare.length,
  };
};

/**
 * Retrieves the cases that share at least one observable with a case, in either store.
 *
 * The source case's observables come from its field and its `cases-observables` objects. Each is
 * counted first, and only the rarer ones are matched (see `selectSimilarKeys`). Other cases match
 * through their field or their objects; one case search pages and sorts both together. Each similar
 * case lists up to 50 of the source observables it shares, common ones included, and how many it
 * shares in all.
 */
export const similar = async (
  caseId: string,
  params: SimilarCasesSearchRequest,
  clientArgs: CasesClientArgs,
  casesClient: CasesClient
): Promise<CasesSimilarResponse> => {
  const {
    services: { caseService, licensingService, attachmentService, observableService },
    logger,
    authorization,
  } = clientArgs;

  const hasPlatinumLicenseOrGreater = await licensingService.isAtLeastPlatinum();

  if (!hasPlatinumLicenseOrGreater) {
    throw Boom.forbidden(
      'In order to use the similar cases feature, you must be subscribed to an Elastic Platinum license'
    );
  }

  try {
    const paramArgs = decodeWithExcessOrThrowZod(SimilarCasesSearchRequestSchema)(params);
    const retrievedCase = await caseService.getCase({ id: caseId });
    const { owner } = retrievedCase.attributes;
    // Before any search, so a user who cannot find cases is refused even without matches.
    const authorizationFilter = await authorization.getAuthorizationFilter(Operations.findCases);

    const [availableObservableTypesMap, typeKeys] = await Promise.all([
      getAvailableObservableTypesMap(casesClient, owner),
      observableService.getter.getKeysForCase(caseId),
    ]);

    // NOTE: skip non-existent observable types
    const sourceKeys = uniqueKeys([
      ...(retrievedCase.attributes.observables ?? []),
      ...typeKeys,
    ]).filter(({ typeKey }) => availableObservableTypesMap.has(typeKey));

    const noSimilarCases = (skippedCommon: number): CasesSimilarResponse => ({
      cases: [],
      page: 1,
      per_page: paramArgs.perPage ?? 0,
      total: 0,
      total_relation: 'eq',
      skipped_common_observables: skippedCommon,
    });

    // NOTE: a case without observables has no similar cases.
    if (sourceKeys.length === 0) {
      return noSimilarCases(0);
    }

    const counts = await countCasesByObservableKeys(
      { keys: sourceKeys, owner, excludeCaseId: caseId, authorizationFilter },
      clientArgs
    );
    const { matchKeys, skippedCommon } = selectSimilarKeys(sourceKeys, counts);

    if (matchKeys.length === 0) {
      return noSimilarCases(skippedCommon);
    }

    const { cases, total, totalRelation } = await searchCasesByObservableKeys(
      {
        keys: matchKeys,
        owner,
        excludeCaseId: caseId,
        authorizationFilter,
        caseOptions: {
          sortField: convertSortField(paramArgs.sortField),
          // A find sorts ascending when no order is given, as similar cases always did.
          sortOrder: paramArgs.sortOrder ?? 'asc',
          page: paramArgs.page,
          perPage: paramArgs.perPage,
        },
      },
      clientArgs
    );

    const caseIds = cases.map(({ id }) => id);
    const sourceOrder = new Map(sourceKeys.map((key, index) => [observableKey(key), index]));

    const [commentTotals, typeMatches, observablesPreviews] = await Promise.all([
      attachmentService.getter.getCaseAttatchmentStats({ caseIds }),
      // Every source observable a similar case shares is listed, common ones included.
      observableService.getter.getMatchesForCases({
        caseIds,
        keys: sourceKeys,
        size: MAX_OBSERVABLES_PER_CASE,
      }),
      observableService.getter.getPreviews(cases),
    ]);

    const res = {
      cases: cases.map((theCase) => {
        const { userComments, alerts, events } = commentTotals.get(theCase.id) ?? {
          alerts: 0,
          userComments: 0,
          events: 0,
        };
        const fieldMatches = uniqueKeys(theCase.observables).filter((observable) =>
          sourceOrder.has(observableKey(observable))
        );
        const typeMatch = typeMatches.get(theCase.id);
        const similarities = toSimilarities(
          [...fieldMatches, ...(typeMatch?.observables ?? [])],
          sourceOrder,
          availableObservableTypesMap
        );

        return {
          ...mergeObservablesPreview(theCase, observablesPreviews.get(theCase.id)),
          totalComment: userComments,
          totalAlerts: alerts,
          totalEvents: events,
          similarities: {
            observables: similarities.slice(0, MAX_OBSERVABLES_PER_CASE),
            // A key is in one store of a case, so the two add up; only the type's count goes
            // past the matches it returned.
            total_observables: fieldMatches.length + (typeMatch?.total ?? 0),
          },
        };
      }),
      page: paramArgs.page ?? 1,
      per_page: paramArgs.perPage ?? DEFAULT_PER_PAGE,
      total,
      total_relation: totalRelation,
      skipped_common_observables: skippedCommon,
    };

    return decodeOrThrowZod(CasesSimilarResponseSchema)(res);
  } catch (error) {
    throw createCaseError({
      message: `Failed to find cases: ${JSON.stringify(params)}: ${error}`,
      error,
      logger,
    });
  }
};
