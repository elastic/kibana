/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { AttachmentType } from '../../../../common';
import type { alertApiV1 } from '../../../../common/types/api';

import { CASE_ATTACHMENTS_URL, CASE_DETAILS_ALERTS_URL } from '../../../../common/constants';
import { createCaseError } from '../../../common/error';
import { createCasesRoute } from '../create_cases_route';
import { DEFAULT_CASES_ROUTE_SECURITY } from '../constants';
import { getCommentsRouteDeprecation } from './deprecation';

export const getAllAlertsAttachedToCaseRoute = createCasesRoute({
  method: 'get',
  path: CASE_DETAILS_ALERTS_URL,
  security: DEFAULT_CASES_ROUTE_SECURITY,
  params: {
    params: schema.object({
      case_id: schema.string({ minLength: 1 }),
    }),
  },
  options: { deprecated: true },
  routerOptions: {
    access: 'public',
    deprecated: getCommentsRouteDeprecation('GET', CASE_ATTACHMENTS_URL),
    summary: `Get all alerts for a case`,
    tags: ['oas-tag:cases'],
    // description: 'You must have `read` privileges for the **Cases** feature in the **Management**, **Observability**, or **Security** section of the Kibana feature privileges, depending on the owner of the cases you\'re seeking.',
  },
  handler: async ({ context, request, response }) => {
    try {
      const caseId = request.params.case_id;

      const caseContext = await context.cases;
      const casesClient = await caseContext.getCasesClient();

      const res: alertApiV1.DocumentResponse =
        await casesClient.attachments.getAllDocumentsAttachedToCase({
          caseId,
          attachmentTypes: [AttachmentType.alert],
        });

      return response.ok({
        body: res,
      });
    } catch (error) {
      throw createCaseError({
        message: `Failed to retrieve alert ids for this case id: ${request.params.case_id}: ${error}`,
        error,
      });
    }
  },
});
