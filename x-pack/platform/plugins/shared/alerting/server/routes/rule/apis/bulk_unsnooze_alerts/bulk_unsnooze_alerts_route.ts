/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter } from '@kbn/core/server';
import type { BulkUnsnoozeAlertsRequestBodyV1 } from '../../../../../common/routes/rule/apis/bulk_snooze_unsnooze';
import { bulkUnsnoozeAlertsBodySchemaV1 } from '../../../../../common/routes/rule/apis/bulk_snooze_unsnooze';
import type { ILicenseState } from '../../../../lib';
import { RuleTypeDisabledError } from '../../../../lib';
import type { AlertingRequestHandlerContext } from '../../../../types';
import { INTERNAL_BASE_ALERTING_API_PATH } from '../../../../types';
import { DEFAULT_ALERTING_ROUTE_SECURITY } from '../../../constants';
import { verifyAccessAndContext } from '../../../lib';
import {
  transformBulkSnoozeUnsnoozeResponseV1,
  transformBulkSnoozeUnsnoozeRulesRequestV1,
} from '../../transforms';

export const bulkUnsnoozeAlertsRoute = (
  router: IRouter<AlertingRequestHandlerContext>,
  licenseState: ILicenseState
) => {
  router.post(
    {
      path: `${INTERNAL_BASE_ALERTING_API_PATH}/alerts/_bulk_unsnooze`,
      security: DEFAULT_ALERTING_ROUTE_SECURITY,
      options: {
        access: 'internal',
        summary: 'Bulk unsnooze alerts',
      },
      validate: {
        body: bulkUnsnoozeAlertsBodySchemaV1,
      },
    },
    router.handleLegacyErrors(
      verifyAccessAndContext(licenseState, async function (context, req, res) {
        const alertingContext = await context.alerting;
        const rulesClient = await alertingContext.getRulesClient();
        const body: BulkUnsnoozeAlertsRequestBodyV1 = req.body;

        try {
          const result = await rulesClient.bulkUnsnoozeAlertInstances({
            rules: transformBulkSnoozeUnsnoozeRulesRequestV1(body.rules),
          });

          return res.ok({ body: transformBulkSnoozeUnsnoozeResponseV1(result) });
        } catch (e) {
          if (e instanceof RuleTypeDisabledError) {
            return e.sendResponse(res);
          }
          throw e;
        }
      })
    )
  );
};
