/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { toElasticsearchQuery } from '@kbn/es-query';
import type { KueryNode } from '@kbn/es-query';
import { spaceIdToNamespace } from '@kbn/spaces-plugin/server/lib/utils/namespace';
import { DEFAULT_NAMESPACE_STRING } from '@kbn/core-saved-objects-utils-server';
import type { Case } from '../../../common/types/domain';
import type { CasesTotalRelation } from '../../../common/types/api';
import {
  CASE_SAVED_OBJECT,
  MAX_CASES_BY_OBSERVABLES_CANDIDATES,
  OWNER_FIELD,
} from '../../../common/constants';
import type { SavedObjectFindOptionsKueryNode } from '../../common/types';
import type { CasesClientArgs } from '../types';
import { buildFilter, getObservableValueOwners, removeAttributesFromFilter } from '../utils';
import { Operations } from '../../authorization';
import type { AuthFilterHelpers } from '../../authorization/types';
import { combineFilterWithAuthorizationFilter } from '../../authorization/utils';
import type { ObservableKey } from '../../services/observables';
import { caseFieldKeysQuery } from '../../services/observables';

interface CasesByObservableKeysScope {
  keys: ObservableKey[];
  owner: string;
  /** A case left out, such as the case the search starts from. */
  excludeCaseId?: string;
  /** The `findCases` authorization, when the caller runs several searches with one. */
  authorizationFilter?: AuthFilterHelpers;
}

export type CountCasesByObservableKeysArgs = CasesByObservableKeysScope;

export interface SearchCasesByObservableKeysArgs extends CasesByObservableKeysScope {
  /** Most cases kept from `cases-observables` objects; defaults to the shared cap. */
  candidateCap?: number;
  caseOptions: Pick<
    SavedObjectFindOptionsKueryNode,
    'sortField' | 'sortOrder' | 'page' | 'perPage'
  >;
}

export interface CasesByObservableKeysPage {
  cases: Case[];
  total: number;
  /** `gte` when the cap cut cases off, so `total` is a minimum. */
  totalRelation: CasesTotalRelation;
}

const requestNamespaces = (spaceId: string): string[] => [
  spaceIdToNamespace(spaceId) ?? DEFAULT_NAMESPACE_STRING,
];

/** The owner, authorization and excluded-case part of a raw query over cases. */
const casesScopeQuery = (
  owner: string,
  authorizationFilter: KueryNode | undefined,
  excludeCaseId: string | undefined
): estypes.QueryDslQueryContainer => {
  const casesFilter = combineFilterWithAuthorizationFilter(
    buildFilter({ filters: owner, field: OWNER_FIELD, operator: 'or' }),
    authorizationFilter
  );

  return {
    bool: {
      // A raw search reads `cases.<field>`, not the find-style `cases.attributes.<field>`.
      filter: casesFilter ? [toElasticsearchQuery(removeAttributesFromFilter(casesFilter))] : [],
      ...(excludeCaseId != null && {
        must_not: [{ term: { _id: `${CASE_SAVED_OBJECT}:${excludeCaseId}` } }],
      }),
    },
  };
};

const getAuthorizationFilter = async (
  givenAuthorizationFilter: AuthFilterHelpers | undefined,
  { authorization }: CasesClientArgs
): Promise<AuthFilterHelpers> =>
  givenAuthorizationFilter ?? authorization.getAuthorizationFilter(Operations.findCases);

/**
 * For each observable key, in key order, how many cases of an owner, in the request's space and
 * readable by the user, hold it in either store. Two searches per 1,000 keys and no cap: each store
 * counts the cases holding each key, with no join between them.
 *
 * Adds skip a key a case already holds in either store, so the two counts add up. They run high
 * only when two adds of one key land at the same moment, or for a deleted case until its objects
 * are removed.
 */
export const countCasesByObservableKeys = async (
  {
    keys,
    owner,
    excludeCaseId,
    authorizationFilter: givenAuthorizationFilter,
  }: CountCasesByObservableKeysArgs,
  clientArgs: CasesClientArgs
): Promise<number[]> => {
  const {
    services: { caseService, observableService },
    spaceId,
  } = clientArgs;

  if (keys.length === 0) {
    return [];
  }

  const authorizationFilter = await getAuthorizationFilter(givenAuthorizationFilter, clientArgs);

  const [fieldCounts, typeCounts] = await Promise.all([
    caseService.countCasesByObservableKeys({
      namespaces: requestNamespaces(spaceId),
      query: casesScopeQuery(owner, authorizationFilter.filter, excludeCaseId),
      keys,
    }),
    observableService.getter.countCasesByKeys({
      keys,
      owners: getObservableValueOwners([owner], authorizationFilter.authorizedOwners),
      excludeCaseId,
    }),
  ]);

  return keys.map((_, index) => (fieldCounts[index] ?? 0) + (typeCounts[index] ?? 0));
};

/**
 * One sorted page of the cases of an owner, in the request's space and readable by the user, that
 * hold any of the observable keys in either store.
 *
 * Cases match through their field, or through their `cases-observables` objects grouped by case:
 * up to the cap, the cases holding the most keys first, then those with the newest match. One case
 * search pages and sorts both together, so a case holding keys in both stores counts once. When the
 * cap cut cases off, `totalRelation` is `gte`.
 */
export const searchCasesByObservableKeys = async (
  {
    keys,
    owner,
    excludeCaseId,
    candidateCap = MAX_CASES_BY_OBSERVABLES_CANDIDATES,
    caseOptions,
    authorizationFilter: givenAuthorizationFilter,
  }: SearchCasesByObservableKeysArgs,
  clientArgs: CasesClientArgs
): Promise<CasesByObservableKeysPage> => {
  const {
    services: { caseService, observableService },
    spaceId,
  } = clientArgs;

  if (keys.length === 0) {
    return { cases: [], total: 0, totalRelation: 'eq' };
  }

  const authorizationFilter = await getAuthorizationFilter(givenAuthorizationFilter, clientArgs);

  const { cases: candidates, capped } = await observableService.getter.findCasesByKeys({
    keys,
    owners: getObservableValueOwners([owner], authorizationFilter.authorizedOwners),
    excludeCaseId,
    size: candidateCap,
  });

  const { cases, total } = await caseService.searchCasesPage({
    namespaces: requestNamespaces(spaceId),
    query: {
      bool: {
        filter: [casesScopeQuery(owner, authorizationFilter.filter, excludeCaseId)],
        should: [
          caseFieldKeysQuery(keys),
          ...(candidates.length > 0
            ? [{ terms: { _id: candidates.map(({ caseId }) => `${CASE_SAVED_OBJECT}:${caseId}`) } }]
            : []),
        ],
        minimum_should_match: 1,
      },
    },
    caseOptions,
  });

  authorizationFilter.ensureSavedObjectsAreAuthorized(
    cases.map(({ id, owner: caseOwner }) => ({ id, owner: caseOwner }))
  );

  return { cases, total, totalRelation: capped ? 'gte' : 'eq' };
};
