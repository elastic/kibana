/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import {
  INTERNAL_CASES_BY_ATTACHMENT_IDS_URL,
  MAX_ATTACHMENT_ID_LENGTH,
  MAX_ATTACHMENT_IDS_PER_CASES_LOOKUP,
  MAX_ATTACHMENT_TYPE_LENGTH,
  MAX_OWNER_LENGTH,
} from '../../../../common/constants';
import type { CasesByAttachmentIDsRequest } from '../../../../common/types/api';
import { CaseStatuses } from '../../../../common/types/domain';
import { createCaseError } from '../../../common/error';
import { DEFAULT_CASES_ROUTE_SECURITY } from '../constants';
import { createCasesRoute } from '../create_cases_route';

const caseStatusSchema = schema.oneOf([
  schema.literal(CaseStatuses.open),
  schema.literal(CaseStatuses['in-progress']),
  schema.literal(CaseStatuses.closed),
]);

export const getCasesByAttachmentIdsRoute = createCasesRoute({
  method: 'post',
  path: INTERNAL_CASES_BY_ATTACHMENT_IDS_URL,
  security: DEFAULT_CASES_ROUTE_SECURITY,
  params: {
    body: schema.object({
      owner: schema.string({ minLength: 1, maxLength: MAX_OWNER_LENGTH }),
      type: schema.string({ minLength: 1, maxLength: MAX_ATTACHMENT_TYPE_LENGTH }),
      attachmentIds: schema.arrayOf(
        schema.string({ minLength: 1, maxLength: MAX_ATTACHMENT_ID_LENGTH }),
        { minSize: 1, maxSize: MAX_ATTACHMENT_IDS_PER_CASES_LOOKUP }
      ),
      status: schema.maybe(
        schema.oneOf([
          caseStatusSchema,
          schema.arrayOf(caseStatusSchema, { minSize: 1, maxSize: 3 }),
        ])
      ),
    }),
  },
  routerOptions: {
    access: 'internal',
  },
  handler: async ({ context, request, response }) => {
    const params = request.body as CasesByAttachmentIDsRequest;
    try {
      const casesContext = await context.cases;
      const casesClient = await casesContext.getCasesClient();

      const res = await casesClient.cases.getCasesByAttachmentIDs(params);

      return response.ok({
        body: res,
      });
    } catch (error) {
      throw createCaseError({
        message: `Failed to get cases by attachment IDs: ${error}`,
        error,
      });
    }
  },
});
