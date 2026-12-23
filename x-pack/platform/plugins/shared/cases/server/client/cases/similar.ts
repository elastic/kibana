/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { ObservableType } from '../../../common/types/domain/observable/v1';
import type { Similarity } from '../../../common/types/domain';
import { MAX_OBSERVABLES_PER_CASE } from '../../../common/constants';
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
import { getObservableDedupeKey } from '../../../common/observables/get_observable_dedupe_key';
import type { ObservableKey } from '../../services/observables';
import { DEFAULT_PER_PAGE } from '../../routes/api';
import { searchCasesByObservableKeys } from './search_cases_by_observables';

const toKey = ({ typeKey, value }: ObservableKey): string => getObservableDedupeKey(typeKey, value);

/** The keys, once each, in first-seen order. */
const uniqueKeys = (observables: ObservableKey[]): ObservableKey[] => {
  const unique = new Map<string, ObservableKey>();
  for (const { typeKey, value } of observables) {
    unique.set(toKey({ typeKey, value }), { typeKey, value });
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
  const position = (key: ObservableKey) => sourceOrder.get(toKey(key)) ?? sourceOrder.size;

  return uniqueKeys(observables)
    .sort((a, b) => position(a) - position(b))
    .flatMap(({ typeKey, value }) => {
      const type = availableObservableTypes.get(typeKey);
      return type != null ? [{ typeKey, value, typeLabel: type.label }] : [];
    });
};

/**
 * Retrieves the cases that share at least one observable with a case, in either store.
 *
 * The source case's observables come from its field and its `cases-observables` objects, and every
 * one of them is matched. Other cases match through their field or their objects; one case search
 * pages and sorts both together. Each similar case lists up to 50 of the source observables it
 * shares and how many it shares in all.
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
    const sourceKeys = uniqueKeys([...retrievedCase.attributes.observables, ...typeKeys]).filter(
      ({ typeKey }) => availableObservableTypesMap.has(typeKey)
    );

    if (sourceKeys.length === 0) {
      return {
        cases: [],
        page: 1,
        per_page: paramArgs.perPage ?? 0,
        total: 0,
        total_relation: 'eq',
      };
    }

    const { cases, total, totalRelation } = await searchCasesByObservableKeys(
      {
        keys: sourceKeys,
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
    const sourceOrder = new Map(sourceKeys.map((key, index) => [toKey(key), index]));

    const [commentTotals, typeMatches, observablesPreviews] = await Promise.all([
      attachmentService.getter.getCaseAttatchmentStats({ caseIds }),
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
          sourceOrder.has(toKey(observable))
        );
        const typeMatch = typeMatches.get(theCase.id);
        const typeMatchesRead = typeMatch?.oldest ?? [];
        const typeMatchCount = typeMatch?.count ?? 0;
        const matches = [...fieldMatches, ...typeMatchesRead];
        const similarities = toSimilarities(matches, sourceOrder, availableObservableTypesMap);

        return {
          ...mergeObservablesPreview(theCase, observablesPreviews.get(theCase.id)),
          totalComment: userComments,
          totalAlerts: alerts,
          totalEvents: events,
          similarities: {
            observables: similarities.slice(0, MAX_OBSERVABLES_PER_CASE),
            // A key can repeat within the type or across both stores, so when every match was read
            // the keys are counted once each. Past the matches read, the type's count is of
            // objects, so it can count a repeated key more than once.
            total_observables:
              typeMatchesRead.length >= typeMatchCount
                ? uniqueKeys(matches).length
                : fieldMatches.length + typeMatchCount,
          },
        };
      }),
      page: paramArgs.page ?? 1,
      per_page: paramArgs.perPage ?? DEFAULT_PER_PAGE,
      total,
      total_relation: totalRelation,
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
