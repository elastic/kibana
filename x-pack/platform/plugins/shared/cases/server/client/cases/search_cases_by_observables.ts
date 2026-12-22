/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceIdToNamespace } from '@kbn/spaces-plugin/server/lib/utils/namespace';
import { DEFAULT_NAMESPACE_STRING } from '@kbn/core-saved-objects-utils-server';
import type { Case } from '../../../common/types/domain';
import type { CasesTotalRelation } from '../../../common/types/api';
import { MAX_CASES_BY_OBSERVABLES_CANDIDATES } from '../../../common/constants';
import type { SavedObjectFindOptionsKueryNode } from '../../common/types';
import type { CasesClientArgs } from '../types';
import { constructQueryOptions, getObservableValueOwners } from '../utils';
import type { AuthFilterHelpers } from '../../authorization/types';
import type { ObservableKey } from '../../services/observables';

export interface SearchCasesByObservableKeysArgs {
  keys: ObservableKey[];
  owner: string;
  /** A case left out, such as the case the search starts from. */
  excludeCaseId?: string;
  /** The `findCases` authorization, checked by the caller before any search. */
  authorizationFilter: AuthFilterHelpers;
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
  { keys, owner, excludeCaseId, authorizationFilter, caseOptions }: SearchCasesByObservableKeysArgs,
  clientArgs: CasesClientArgs
): Promise<CasesByObservableKeysPage> => {
  const {
    services: { caseService, observableService },
    spaceId,
  } = clientArgs;

  const { caseIds: candidateCaseIds, capped } = await observableService.getter.findCasesByKeys({
    keys,
    owners: getObservableValueOwners([owner], authorizationFilter.authorizedOwners),
    excludeCaseId,
    size: MAX_CASES_BY_OBSERVABLES_CANDIDATES,
  });

  const { filter } = constructQueryOptions({
    owner,
    authorizationFilter: authorizationFilter.filter,
    searchType: 'search',
  });

  const { cases, total } = await caseService.searchCasesByObservableKeys({
    namespaces: requestNamespaces(spaceId),
    keys,
    candidateCaseIds,
    excludeCaseId,
    caseOptions: { ...caseOptions, filter },
  });

  authorizationFilter.ensureSavedObjectsAreAuthorized(
    cases.map(({ id, owner: caseOwner }) => ({ id, owner: caseOwner }))
  );

  return { cases, total, totalRelation: capped ? 'gte' : 'eq' };
};
