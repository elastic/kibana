/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KueryNode } from '@kbn/es-query';
import { fromKueryExpression } from '@kbn/es-query';
import type { Case } from '../../../common/types/domain';
import { mockCases } from '../../mocks';
import { flattenCaseSavedObject } from '../../common/utils';
import type { AuthFilterHelpers } from '../../authorization/types';
import { createCasesClientMockArgs } from '../mocks';
import { constructQueryOptions } from '../utils';
import { searchCasesByObservableKeys } from './search_cases_by_observables';

const IPV4 = 'observable-type-ipv4';
const keys = [
  { typeKey: IPV4, value: '10.0.0.8' },
  { typeKey: IPV4, value: '10.0.0.9' },
];

const ownerFilter = (filter: KueryNode | undefined): KueryNode | undefined =>
  constructQueryOptions({
    owner: 'securitySolution',
    authorizationFilter: filter,
    searchType: 'search',
  }).filter;

describe('cases by observable keys', () => {
  const clientArgs = createCasesClientMockArgs();
  const { caseService, observableService } = clientArgs.services;
  const ensureSavedObjectsAreAuthorized = jest.fn();

  const authorization = (authorizedOwners?: string[], filter?: KueryNode): AuthFilterHelpers => ({
    filter,
    ensureSavedObjectsAreAuthorized,
    authorizedOwners,
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('searchCasesByObservableKeys', () => {
    const theCase: Case = flattenCaseSavedObject({ savedObject: mockCases[0] });
    const caseOptions = {
      page: 1,
      perPage: 10,
      sortField: 'created_at',
      sortOrder: 'desc' as const,
    };

    beforeEach(() => {
      caseService.searchCasesByObservableKeys.mockResolvedValue({ cases: [theCase], total: 1 });
      observableService.getter.findCasesByKeys.mockResolvedValue({ caseIds: [], capped: false });
    });

    it('pages the cases matching through their field or their objects in one case search', async () => {
      observableService.getter.findCasesByKeys.mockResolvedValue({
        caseIds: ['case-2', 'case-3'],
        capped: false,
      });

      await expect(
        searchCasesByObservableKeys(
          {
            keys,
            owner: 'securitySolution',
            excludeCaseId: 'source-case',
            authorizationFilter: authorization(['securitySolution']),
            caseOptions,
          },
          clientArgs
        )
      ).resolves.toEqual({ cases: [theCase], total: 1, totalRelation: 'eq' });

      expect(observableService.getter.findCasesByKeys).toHaveBeenCalledWith({
        keys,
        owners: ['securitySolution'],
        excludeCaseId: 'source-case',
        size: 10_000,
      });
      expect(caseService.searchCasesByObservableKeys).toHaveBeenCalledWith({
        namespaces: ['default'],
        keys,
        candidateCaseIds: ['case-2', 'case-3'],
        excludeCaseId: 'source-case',
        caseOptions: { ...caseOptions, filter: ownerFilter(undefined) },
      });
      expect(ensureSavedObjectsAreAuthorized).toHaveBeenCalledWith([
        { id: theCase.id, owner: theCase.owner },
      ]);
    });

    it('marks the total as a minimum when the cap cut cases off', async () => {
      observableService.getter.findCasesByKeys.mockResolvedValue({
        caseIds: ['case-2'],
        capped: true,
      });

      await expect(
        searchCasesByObservableKeys(
          {
            keys,
            owner: 'securitySolution',
            authorizationFilter: authorization(['securitySolution']),
            caseOptions,
          },
          clientArgs
        )
      ).resolves.toMatchObject({ totalRelation: 'gte' });
    });

    it('reads no cases-observables objects when the user cannot find the owner', async () => {
      await searchCasesByObservableKeys(
        {
          keys,
          owner: 'securitySolution',
          authorizationFilter: authorization(['observability']),
          caseOptions,
        },
        clientArgs
      );

      expect(observableService.getter.findCasesByKeys).toHaveBeenCalledWith(
        expect.objectContaining({ owners: [] })
      );
    });

    it('applies the authorization filter to the case search, search-style', async () => {
      const authorizationFilter = fromKueryExpression('cases.attributes.owner: securitySolution');

      await searchCasesByObservableKeys(
        {
          keys,
          owner: 'securitySolution',
          authorizationFilter: authorization(['securitySolution'], authorizationFilter),
          caseOptions,
        },
        clientArgs
      );

      const [{ caseOptions: searchOptions }] =
        caseService.searchCasesByObservableKeys.mock.calls[0];
      expect(searchOptions.filter).toEqual(ownerFilter(authorizationFilter));
      expect(JSON.stringify(searchOptions.filter)).toContain('"cases.owner"');
      expect(JSON.stringify(searchOptions.filter)).not.toContain('cases.attributes.owner');
    });
  });
});
