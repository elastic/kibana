/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { nodeBuilder } from '@kbn/es-query';
import { SECURITY_TIMELINE_ATTACHMENT_TYPE } from '../../../common';
import { createCasesClientMock, createCasesClientMockArgs } from '../mocks';
import { find as findComment, getAttachedUnifiedOnlyIds } from './get';
import type { GetAttachedUnifiedOnlyIdsArgs } from './types';

const mode = 'legacy';

describe('get', () => {
  describe('findComment', () => {
    const clientArgs = createCasesClientMockArgs();

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('Invalid total items results in error', async () => {
      await expect(() =>
        findComment(
          { caseID: 'mock-id', findQueryParams: { page: 209, perPage: 100 }, mode },
          clientArgs
        )
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Failed to find comments case id: mock-id: Error: The number of documents is too high. Paginating through more than 10000 documents is not possible."`
      );
    });

    it('Invalid perPage items results in error', async () => {
      await expect(() =>
        findComment(
          { caseID: 'mock-id', findQueryParams: { page: 2, perPage: 9001 }, mode },
          clientArgs
        )
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Failed to find comments case id: mock-id: Error: The provided perPage value is too high. The maximum allowed perPage value is 100."`
      );
    });

    it('throws with excess fields', async () => {
      await expect(
        findComment(
          // @ts-expect-error: excess attribute
          { caseID: 'mock-id', findQueryParams: { page: 2, perPage: 9, foo: 'bar' }, mode },
          clientArgs
        )
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Failed to find comments case id: mock-id: Error: invalid keys \\"foo\\""`
      );
    });
  });

  describe('getAttachedUnifiedOnlyIds', () => {
    const clientArgs = createCasesClientMockArgs();
    const casesClient = createCasesClientMock();
    const args: GetAttachedUnifiedOnlyIdsArgs = {
      caseId: 'case-id',
      type: SECURITY_TIMELINE_ATTACHMENT_TYPE,
      attachmentIds: ['timeline-1', 'timeline-2'],
    };

    beforeEach(() => {
      jest.clearAllMocks();
      casesClient.cases.get.mockResolvedValue({ id: 'case-id' } as never);
      clientArgs.services.attachmentService.getter.getAttachedUnifiedOnlyIds.mockResolvedValue(
        new Set(['timeline-1'])
      );
    });

    it('checks access to the case and returns the attached ids', async () => {
      const res = await getAttachedUnifiedOnlyIds(args, clientArgs, casesClient);

      expect(casesClient.cases.get).toHaveBeenCalledWith({ id: 'case-id', includeComments: false });
      expect(res).toEqual(new Set(['timeline-1']));
    });

    it('limits the lookup to cases-attachments the user owns', async () => {
      clientArgs.authorization.getAuthorizationFilter.mockResolvedValue({
        filter: nodeBuilder.is('cases-comments.attributes.owner', 'securitySolution'),
        ensureSavedObjectsAreAuthorized: () => {},
        authorizedOwners: ['securitySolution'],
      });

      await getAttachedUnifiedOnlyIds(args, clientArgs, casesClient);

      const [[{ filter }]] =
        clientArgs.services.attachmentService.getter.getAttachedUnifiedOnlyIds.mock.calls;
      expect(JSON.stringify(filter)).toContain('cases-attachments.attributes.owner');
      expect(JSON.stringify(filter)).not.toContain('cases-comments');
    });

    it('throws when the user cannot access the case', async () => {
      casesClient.cases.get.mockRejectedValue(new Error('Unauthorized'));

      await expect(getAttachedUnifiedOnlyIds(args, clientArgs, casesClient)).rejects.toThrow(
        'Failed to get attached security.timeline ids for case id: case-id'
      );
      expect(
        clientArgs.services.attachmentService.getter.getAttachedUnifiedOnlyIds
      ).not.toHaveBeenCalled();
    });
  });
});
