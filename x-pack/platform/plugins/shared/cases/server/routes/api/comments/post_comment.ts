/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import {
  CASE_ATTACHMENTS_URL,
  CASE_COMMENTS_URL,
  LEGACY_ALERT_TYPE,
  LEGACY_EVENT_TYPE,
} from '../../../../common/constants';
import { createCaseError } from '../../../common/error';
import { createCasesRoute } from '../create_cases_route';
import type { caseDomainV1 } from '../../../../common/types/domain';
import type { AttachmentRequestV2 } from '../../../../common/types/api';
import { DEFAULT_CASES_ROUTE_SECURITY } from '../constants';
import { toLegacyCaseResponse, toUnifiedAttachmentRequest } from '../../../common/attachments';
import { getAttachmentRequestType } from '../utils';
import { getCommentsRouteDeprecation } from './deprecation';

const LEGACY_TRIGGER_ATTACHMENT_TYPES: ReadonlySet<string> = new Set([
  LEGACY_ALERT_TYPE,
  LEGACY_EVENT_TYPE,
]);

export const postCommentRoute = createCasesRoute({
  method: 'post',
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
    deprecated: getCommentsRouteDeprecation('POST', CASE_ATTACHMENTS_URL),
    summary: `Add a case comment or alert`,
    tags: ['oas-tag:cases'],
    description: 'Each case can have a maximum of 1,000 alerts.',
    // You must have `all` privileges for the **Cases** feature in the **Management**, **Observability**, or **Security** section of the Kibana feature privileges, depending on the owner of the case you're creating.
  },
  handler: async ({ context, request, response, incrementAttachmentTypeCounters }) => {
    try {
      const caseContext = await context.cases;
      const casesClient = await caseContext.getCasesClient();
      const caseId = request.params.case_id;

      // 1. v1 request body -> unified payload
      const comment = toUnifiedAttachmentRequest(request.body);
      // Workflows saved before 9.6 match `alert` and `event` on cases.attachmentsAdded for
      // attachments added through this route, so keep reporting them instead of the converted
      // unified types.
      const { type: requestType } = request.body as AttachmentRequestV2;
      const triggerAttachmentType = LEGACY_TRIGGER_ATTACHMENT_TYPES.has(requestType)
        ? requestType
        : undefined;
      // 2. add the unified attachment
      const updatedCase = await casesClient.attachments.addAndGetCase({
        caseId,
        comment,
        triggerAttachmentType,
      });
      // 3. case with all attachments -> v1 response
      const res: caseDomainV1.Case = toLegacyCaseResponse(updatedCase);

      incrementAttachmentTypeCounters([
        getAttachmentRequestType(request.body as AttachmentRequestV2),
      ]);
      return response.ok({
        body: res,
      });
    } catch (error) {
      throw createCaseError({
        message: `Failed to post comment in route case id: ${request.params.case_id}: ${error}`,
        error,
      });
    }
  },
});
