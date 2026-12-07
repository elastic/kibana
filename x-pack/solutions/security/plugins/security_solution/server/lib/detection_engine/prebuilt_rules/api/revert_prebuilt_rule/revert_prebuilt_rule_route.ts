/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { RULES_API_ALL } from '@kbn/security-solution-features/constants';

import {
  REVERT_PREBUILT_RULES_URL,
  api_detection_engine_prebuilt_rules_RevertPrebuiltRulesRequest as RevertPrebuiltRulesRequest,
} from '@kbn/security-solution-detection-common';
import type { SecuritySolutionPluginRouter } from '../../../../../types';
import { PREBUILT_RULES_OPERATION_SOCKET_TIMEOUT_MS } from '../../constants';
import { revertPrebuiltRuleHandler } from './revert_prebuilt_rule_handler';

export const revertPrebuiltRule = (router: SecuritySolutionPluginRouter) => {
  router.versioned
    .post({
      access: 'internal',
      path: REVERT_PREBUILT_RULES_URL,
      security: {
        authz: {
          requiredPrivileges: [RULES_API_ALL],
        },
      },
      options: {
        timeout: {
          idleSocket: PREBUILT_RULES_OPERATION_SOCKET_TIMEOUT_MS,
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            body: buildRouteValidationWithZod(RevertPrebuiltRulesRequest),
          },
        },
      },
      revertPrebuiltRuleHandler
    );
};
