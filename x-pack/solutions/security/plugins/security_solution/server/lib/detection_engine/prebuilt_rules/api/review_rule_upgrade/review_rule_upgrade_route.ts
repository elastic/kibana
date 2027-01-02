/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RULES_API_READ } from '@kbn/security-solution-features/constants';
import { z } from '@kbn/zod/v4';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import type { Logger } from '@kbn/core/server';
import {
  REVIEW_RULE_UPGRADE_URL,
  ReviewRuleUpgradeRequestBody,
} from '../../../../../../common/api/detection_engine/prebuilt_rules';
import { buildSiemResponse } from '../../../routes/utils';
import { routeLimitedConcurrencyTag } from '../../../../../utils/route_limited_concurrency_tag';
import type { SecuritySolutionPluginRouter } from '../../../../../types';
import type { RuleAiSearchService } from '../../../rule_management/logic/search/ai_search';
import {
  PREBUILT_RULES_OPERATION_SOCKET_TIMEOUT_MS,
  PREBUILT_RULES_UPGRADE_REVIEW_CONCURRENCY,
} from '../../constants';
import { reviewRuleUpgradeHandler } from './review_rule_upgrade_handler';
import { validateGranularReviewRequestBody } from '../validate_granular_review_request';

export const reviewRuleUpgradeRoute = (
  router: SecuritySolutionPluginRouter,
  logger: Logger,
  ruleAiSearch?: RuleAiSearchService
) => {
  router.versioned
    .post({
      access: 'internal',
      path: REVIEW_RULE_UPGRADE_URL,
      security: {
        authz: {
          requiredPrivileges: [RULES_API_READ],
        },
      },
      options: {
        tags: [routeLimitedConcurrencyTag(PREBUILT_RULES_UPGRADE_REVIEW_CONCURRENCY)],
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
            body: buildRouteValidationWithZod(
              // If the request body is undefined, pass it as an empty object to the schema
              // to let the schema add default values.
              z.preprocess((data: unknown) => data ?? {}, ReviewRuleUpgradeRequestBody)
            ),
          },
        },
      },
      (context, request, response) => {
        const validationErrors = validateGranularReviewRequestBody(
          request.body,
          Boolean(ruleAiSearch)
        );
        if (validationErrors.length) {
          const siemResponse = buildSiemResponse(response);
          return siemResponse.error({ statusCode: 400, body: validationErrors });
        }
        return reviewRuleUpgradeHandler(context, request, response, logger, ruleAiSearch);
      }
    );
};
