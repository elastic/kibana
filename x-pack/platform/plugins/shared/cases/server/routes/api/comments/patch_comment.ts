/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { CASE_ATTACHMENT_DETAILS_URL, CASE_COMMENTS_URL } from '../../../../common/constants';
import { createCaseError } from '../../../common/error';
import { createCasesRoute } from '../create_cases_route';
import type { caseDomainV1 } from '../../../../common/types/domain';
import { DEFAULT_CASES_ROUTE_SECURITY } from '../constants';
import { toLegacyCaseResponse, toUnifiedAttachmentPatchRequest } from '../../../common/attachments';
import { getCommentsRouteDeprecation } from './deprecation';

export const patchCommentRoute = createCasesRoute({
  method: 'patch',
  path: CASE_COMMENTS_URL,
  security: DEFAULT_CASES_ROUTE_SECURITY,
  params: {
    params: schema.object({
      case_id: schema.string(),
    }),
  },
  options: { deprecated: true },
  routerOptions: {
    access: 'public',
    deprecated: getCommentsRouteDeprecation('PUT', CASE_ATTACHMENT_DETAILS_URL),
    summary: `Update a case comment or alert`,
    tags: ['oas-tag:cases'],
    description: 'You cannot change the comment type or the owner of a comment.',
    // You must have `all` privileges for the **Cases** feature in the **Management**, **Observability**, or **Security** section of the Kibana feature privileges, depending on the owner of the case you're updating.
  },
  handler: async ({ context, request, response }) => {
    try {
      const caseContext = await context.cases;
      const client = await caseContext.getCasesClient();

      // 1. v1 request body -> unified patch payload
      const updateRequest = toUnifiedAttachmentPatchRequest(request.body);
      // 2. update the unified attachment
      const updatedCase = await client.attachments.updateAndGetCase({
        caseID: request.params.case_id,
        updateRequest,
      });
      // 3. case with all attachments -> v1 response
      const res: caseDomainV1.Case = toLegacyCaseResponse(updatedCase);

      return response.ok({
        body: res,
      });
    } catch (error) {
      throw createCaseError({
        message: `Failed to patch comment in route case id: ${request.params.case_id}: ${error}`,
        error,
      });
    }
  },
});
