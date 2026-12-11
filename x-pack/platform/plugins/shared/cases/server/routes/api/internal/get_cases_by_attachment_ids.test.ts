/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { CHAT_ATTACHMENT_TYPE, SECURITY_SOLUTION_OWNER } from '../../../../common/constants';
import { getCasesByAttachmentIdsRoute } from './get_cases_by_attachment_ids';

describe('getCasesByAttachmentIdsRoute', () => {
  const createHandlerArgs = (body: Record<string, unknown>, getCasesByAttachmentIDs: jest.Mock) => {
    const context = {
      cases: Promise.resolve({
        getCasesClient: jest.fn().mockResolvedValue({
          cases: { getCasesByAttachmentIDs },
        }),
      }),
    };
    const request = httpServerMock.createKibanaRequest({ body });
    const response = httpServerMock.createResponseFactory();
    const logger = loggingSystemMock.createLogger();
    return {
      context: context as never,
      request: request as never,
      response,
      logger,
      kibanaVersion: '9.0.0',
      incrementAttachmentTypeCounters: jest.fn(),
    };
  };

  it('delegates to casesClient.cases.getCasesByAttachmentIDs and returns the matches', async () => {
    const matches = [{ attachmentId: 'conv-1', caseIds: ['case-1', 'case-2'] }];
    const getCasesByAttachmentIDs = jest.fn().mockResolvedValue(matches);
    const body = {
      owner: SECURITY_SOLUTION_OWNER,
      type: CHAT_ATTACHMENT_TYPE,
      attachmentIds: ['conv-1', 'conv-2'],
    };

    const args = createHandlerArgs(body, getCasesByAttachmentIDs);
    const result = await getCasesByAttachmentIdsRoute.handler(args);

    expect(getCasesByAttachmentIDs).toHaveBeenCalledWith(body);
    expect(result).toEqual(args.response.ok({ body: matches }));
  });

  it('wraps client errors via createCaseError', async () => {
    const getCasesByAttachmentIDs = jest.fn().mockRejectedValue(new Error('boom'));
    const body = {
      owner: SECURITY_SOLUTION_OWNER,
      type: CHAT_ATTACHMENT_TYPE,
      attachmentIds: ['conv-1'],
    };

    const args = createHandlerArgs(body, getCasesByAttachmentIDs);
    await expect(getCasesByAttachmentIdsRoute.handler(args)).rejects.toThrow(
      /Failed to get cases by attachment IDs/
    );
  });
});
