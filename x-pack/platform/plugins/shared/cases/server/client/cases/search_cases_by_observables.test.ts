/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fromKueryExpression } from '@kbn/es-query';
import type { Case } from '../../../common/types/domain';
import { mockCases } from '../../mocks';
import { flattenCaseSavedObject } from '../../common/utils';
import { createCasesClientMockArgs } from '../mocks';
import {
  countCasesByObservableKeys,
  searchCasesByObservableKeys,
} from './search_cases_by_observables';

const IPV4 = 'observable-type-ipv4';
const keys = [
  { typeKey: IPV4, value: '10.0.0.8' },
  { typeKey: IPV4, value: '10.0.0.9' },
];

const ownerScope = {
  bool: {
    filter: [
      {
        bool: {
          should: [{ match: { 'cases.owner': 'securitySolution' } }],
          minimum_should_match: 1,
        },
      },
    ],
    must_not: [{ term: { _id: 'cases:source-case' } }],
  },
};

describe('cases by observable keys', () => {
  const clientArgs = createCasesClientMockArgs();
  const { caseService, observableService } = clientArgs.services;
  const ensureSavedObjectsAreAuthorized = jest.fn();

  const authorize = (authorizedOwners?: string[]) =>
    clientArgs.authorization.getAuthorizationFilter.mockResolvedValue({
      filter: undefined,
      ensureSavedObjectsAreAuthorized,
      authorizedOwners,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    authorize(['securitySolution']);
  });

  describe('countCasesByObservableKeys', () => {
    it('adds the counts of both stores in key order', async () => {
      caseService.countCasesByObservableKeys.mockResolvedValue([2, 0]);
      observableService.getter.countCasesByKeys.mockResolvedValue([1, 3]);

      await expect(
        countCasesByObservableKeys(
          { keys, owner: 'securitySolution', excludeCaseId: 'source-case' },
          clientArgs
        )
      ).resolves.toEqual([3, 3]);

      expect(caseService.countCasesByObservableKeys).toHaveBeenCalledWith({
        namespaces: ['default'],
        query: ownerScope,
        keys,
      });
      expect(observableService.getter.countCasesByKeys).toHaveBeenCalledWith({
        keys,
        owners: ['securitySolution'],
        excludeCaseId: 'source-case',
      });
    });

    it('reads no cases-observables objects when the user cannot find the owner', async () => {
      authorize(['observability']);

      await countCasesByObservableKeys({ keys, owner: 'securitySolution' }, clientArgs);

      expect(observableService.getter.countCasesByKeys).toHaveBeenCalledWith(
        expect.objectContaining({ owners: [] })
      );
    });

    it('applies the authorization filter to the case field count, as a raw query', async () => {
      authorize(['securitySolution']);
      clientArgs.authorization.getAuthorizationFilter.mockResolvedValueOnce({
        filter: fromKueryExpression('cases.attributes.owner: securitySolution'),
        ensureSavedObjectsAreAuthorized,
        authorizedOwners: ['securitySolution'],
      });

      await countCasesByObservableKeys({ keys, owner: 'securitySolution' }, clientArgs);

      const [{ query }] = caseService.countCasesByObservableKeys.mock.calls[0];
      expect(JSON.stringify(query)).toContain('"cases.owner"');
      expect(JSON.stringify(query)).not.toContain('cases.attributes.owner');
    });

    it('uses the authorization the caller passes', async () => {
      await countCasesByObservableKeys(
        {
          keys,
          owner: 'securitySolution',
          authorizationFilter: {
            filter: undefined,
            ensureSavedObjectsAreAuthorized,
            authorizedOwners: ['securitySolution'],
          },
        },
        clientArgs
      );

      expect(clientArgs.authorization.getAuthorizationFilter).not.toHaveBeenCalled();
    });

    it('returns nothing without keys', async () => {
      await expect(
        countCasesByObservableKeys({ keys: [], owner: 'securitySolution' }, clientArgs)
      ).resolves.toEqual([]);
      expect(caseService.countCasesByObservableKeys).not.toHaveBeenCalled();
    });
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
      caseService.searchCasesPage.mockResolvedValue({ cases: [theCase], total: 1 });
      observableService.getter.findCasesByKeys.mockResolvedValue({ cases: [], capped: false });
    });

    it('pages the cases matching through their field or their objects in one case search', async () => {
      observableService.getter.findCasesByKeys.mockResolvedValue({
        cases: [
          { caseId: 'case-2', sharedCount: 2 },
          { caseId: 'case-3', sharedCount: 1 },
        ],
        capped: false,
      });

      await expect(
        searchCasesByObservableKeys(
          { keys, owner: 'securitySolution', excludeCaseId: 'source-case', caseOptions },
          clientArgs
        )
      ).resolves.toEqual({ cases: [theCase], total: 1, totalRelation: 'eq' });

      expect(observableService.getter.findCasesByKeys).toHaveBeenCalledWith({
        keys,
        owners: ['securitySolution'],
        excludeCaseId: 'source-case',
        size: 10_000,
      });
      expect(caseService.searchCasesPage).toHaveBeenCalledWith({
        namespaces: ['default'],
        query: {
          bool: {
            filter: [ownerScope],
            should: [
              {
                nested: {
                  path: 'cases.observables',
                  query: {
                    bool: {
                      should: [
                        {
                          bool: {
                            filter: [
                              { term: { 'cases.observables.typeKey': IPV4 } },
                              { terms: { 'cases.observables.value': ['10.0.0.8', '10.0.0.9'] } },
                            ],
                          },
                        },
                      ],
                      minimum_should_match: 1,
                    },
                  },
                },
              },
              { terms: { _id: ['cases:case-2', 'cases:case-3'] } },
            ],
            minimum_should_match: 1,
          },
        },
        caseOptions,
      });
      expect(ensureSavedObjectsAreAuthorized).toHaveBeenCalledWith([
        { id: theCase.id, owner: theCase.owner },
      ]);
    });

    it('matches only through the field when no object holds a key', async () => {
      await searchCasesByObservableKeys(
        { keys, owner: 'securitySolution', caseOptions },
        clientArgs
      );

      expect(caseService.searchCasesPage).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: expect.objectContaining({
              should: [expect.objectContaining({ nested: expect.anything() })],
            }),
          },
        })
      );
    });

    it('marks the total as a minimum when the cap cut cases off', async () => {
      observableService.getter.findCasesByKeys.mockResolvedValue({
        cases: [{ caseId: 'case-2', sharedCount: 1 }],
        capped: true,
      });

      await expect(
        searchCasesByObservableKeys(
          { keys, owner: 'securitySolution', candidateCap: 1, caseOptions },
          clientArgs
        )
      ).resolves.toMatchObject({ totalRelation: 'gte' });
      expect(observableService.getter.findCasesByKeys).toHaveBeenCalledWith(
        expect.objectContaining({ size: 1 })
      );
    });

    it('returns nothing without keys', async () => {
      await expect(
        searchCasesByObservableKeys(
          { keys: [], owner: 'securitySolution', caseOptions },
          clientArgs
        )
      ).resolves.toEqual({ cases: [], total: 0, totalRelation: 'eq' });
      expect(caseService.searchCasesPage).not.toHaveBeenCalled();
    });
  });
});
