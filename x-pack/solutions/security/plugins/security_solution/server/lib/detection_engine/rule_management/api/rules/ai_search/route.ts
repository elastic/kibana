/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IKibanaResponse, KibanaResponseFactory } from '@kbn/core/server';
import { transformError } from '@kbn/securitysolution-es-utils';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { lazySchema, z } from '@kbn/zod/v4';
import {
  RULES_API_READ,
  RULES_MANAGEMENT_SETTINGS_API_PRIVILEGE,
} from '@kbn/security-solution-features/constants';
import {
  RULE_AI_SEARCH_DISABLE_URL,
  RULE_AI_SEARCH_ENABLE_URL,
  RULE_AI_SEARCH_RUN_URL,
  RULE_AI_SEARCH_STATUS_URL,
} from '../../../../../../../common/detection_engine/rule_management/ai_search';
import type { RuleAiSearchStatusResponse } from '../../../../../../../common/detection_engine/rule_management/ai_search';
import type { SecuritySolutionPluginRouter } from '../../../../../../types';
import { buildSiemResponse } from '../../../../routes/utils';
import {
  RuleAiSearchError,
  buildRuleAiSearchErrorResponse,
  type RuleAiSearchService,
} from '../../../logic/search/ai_search';

const RunRequestBody = lazySchema(() =>
  z.object({ rebuild: z.boolean().optional() }).strict().nullish()
);

/** Turning AI search on or off, and starting a sync, are rule settings. */
const MANAGE_PRIVILEGES = [RULES_API_READ, RULES_MANAGEMENT_SETTINGS_API_PRIVILEGE];

const toErrorResponse = (response: KibanaResponseFactory, err: unknown): IKibanaResponse => {
  if (err instanceof RuleAiSearchError) {
    return buildRuleAiSearchErrorResponse(response, err);
  }
  const error = transformError(err as Error);
  return buildSiemResponse(response).error({ statusCode: error.statusCode, body: error.message });
};

/** The routes of the AI search section of Rule settings. */
export const ruleAiSearchRoutes = (
  router: SecuritySolutionPluginRouter,
  ruleAiSearch: RuleAiSearchService
) => {
  router.versioned
    .get({
      access: 'internal',
      path: RULE_AI_SEARCH_STATUS_URL,
      security: { authz: { requiredPrivileges: [RULES_API_READ] } },
    })
    .addVersion(
      { version: '1', validate: false },
      async (context, request, response): Promise<IKibanaResponse<RuleAiSearchStatusResponse>> => {
        try {
          const ctx = await context.resolve(['securitySolution', 'alerting']);
          const body = await ruleAiSearch.getStatus({
            request,
            spaceId: ctx.securitySolution.getSpaceId(),
            rulesClient: await ctx.alerting.getRulesClient(),
          });
          return response.ok({ body });
        } catch (err) {
          return toErrorResponse(response, err);
        }
      }
    );

  router.versioned
    .post({
      access: 'internal',
      path: RULE_AI_SEARCH_ENABLE_URL,
      security: { authz: { requiredPrivileges: MANAGE_PRIVILEGES } },
    })
    .addVersion({ version: '1', validate: false }, async (context, request, response) => {
      try {
        const ctx = await context.resolve(['securitySolution']);
        const body = await ruleAiSearch.enable({
          request,
          spaceId: ctx.securitySolution.getSpaceId(),
        });
        return response.ok({ body });
      } catch (err) {
        return toErrorResponse(response, err);
      }
    });

  router.versioned
    .post({
      access: 'internal',
      path: RULE_AI_SEARCH_DISABLE_URL,
      security: { authz: { requiredPrivileges: MANAGE_PRIVILEGES } },
    })
    .addVersion({ version: '1', validate: false }, async (context, _request, response) => {
      try {
        const ctx = await context.resolve(['securitySolution']);
        await ruleAiSearch.disable(ctx.securitySolution.getSpaceId());
        return response.ok({ body: {} });
      } catch (err) {
        return toErrorResponse(response, err);
      }
    });

  router.versioned
    .post({
      access: 'internal',
      path: RULE_AI_SEARCH_RUN_URL,
      security: { authz: { requiredPrivileges: MANAGE_PRIVILEGES } },
    })
    .addVersion(
      {
        version: '1',
        validate: { request: { body: buildRouteValidationWithZod(RunRequestBody) } },
      },
      async (context, request, response) => {
        try {
          const ctx = await context.resolve(['securitySolution']);
          const body = await ruleAiSearch.run({
            request,
            spaceId: ctx.securitySolution.getSpaceId(),
            rebuild: request.body?.rebuild === true,
          });
          return response.ok({ body });
        } catch (err) {
          return toErrorResponse(response, err);
        }
      }
    );
};
