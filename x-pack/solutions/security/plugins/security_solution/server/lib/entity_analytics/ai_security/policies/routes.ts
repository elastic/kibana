/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { buildSiemResponse } from '@kbn/lists-plugin/server/routes/utils';
import { transformError } from '@kbn/securitysolution-es-utils';
import type { ElasticsearchClient } from '@kbn/core/server';
import { APP_ID } from '../../../../../common/constants';
import { API_VERSIONS } from '../../../../../common/entity_analytics/constants';
import {
  AI_POLICIES,
  buildPolicyRuleBody,
  getPolicyRuleId,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import {
  AI_POLICIES_DEFINITIONS_URL,
  AI_POLICIES_FINDINGS_URL,
  AI_POLICIES_PREVIEW_URL,
  AI_POLICIES_RECORD_URL,
  AI_RISK_INPUTS_URL,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import type { EntityAnalyticsRoutesDeps } from '../../types';
import { readPolicyFindings } from './policy_findings';
import { previewPolicy } from './policy_preview';
import { readSourceRecord } from './source_record';
import { readLatestRiskInputs } from './risk_inputs';

interface RouteArgs<Body> {
  readonly body: Body;
  readonly esClient: ElasticsearchClient;
  readonly spaceId: string;
}

/**
 * The reads behind the Policies tab. The rules themselves are alerting v2 rules, created and updated
 * through that plugin's own HTTP API: these routes build their bodies from one definition (so the
 * seed and the page publish the same rule), preview what a rule would do, and read what it found.
 */
export const registerAiPoliciesRoutes = ({
  router,
  logger: rootLogger,
}: Pick<EntityAnalyticsRoutesDeps, 'router' | 'logger'>) => {
  const logger = rootLogger.get('aiPolicies');

  const add = <Body>(
    path: string,
    schema: z.ZodType<Body>,
    run: (args: RouteArgs<Body>) => Promise<object>
  ) =>
    router.versioned
      .post({
        access: 'internal',
        path,
        security: {
          authz: { requiredPrivileges: ['securitySolution', `${APP_ID}-entity-analytics`] },
        },
      })
      .addVersion(
        {
          version: API_VERSIONS.internal.v1,
          validate: { request: { body: buildRouteValidationWithZod(schema) } },
        },
        async (context, request, response) => {
          const siemResponse = buildSiemResponse(response);
          try {
            const spaceId = (await context.securitySolution).getSpaceId();
            const esClient = (await context.core).elasticsearch.client.asCurrentUser;
            return response.ok({
              body: await run({ body: request.body as Body, esClient, spaceId }),
            });
          } catch (err) {
            logger.error(`AI policies route failed: ${err}`);
            const error = transformError(err);
            return siemResponse.error({ statusCode: error.statusCode, body: error.message });
          }
        }
      );

  add(
    AI_POLICIES_DEFINITIONS_URL,
    z.object({ approved: z.record(z.string(), z.array(z.string())).optional() }),
    async ({ body, spaceId }) => ({
      policies: AI_POLICIES.map((policy) => ({
        id: policy.id,
        ruleId: getPolicyRuleId(policy.id, spaceId),
        body: buildPolicyRuleBody({
          id: policy.id,
          space: spaceId,
          approved: body.approved?.[policy.id] ?? policy.defaultApproved,
        }),
      })),
    })
  );

  add(
    AI_POLICIES_PREVIEW_URL,
    z.object({ policyId: z.string(), approved: z.array(z.string()) }),
    ({ body, esClient, spaceId }) =>
      previewPolicy({ esClient, spaceId, policyId: body.policyId, approved: body.approved })
  );

  add(
    AI_POLICIES_FINDINGS_URL,
    z.object({ since: z.record(z.string(), z.string()).optional() }).optional(),
    ({ body, esClient, spaceId }) => readPolicyFindings({ esClient, spaceId, since: body?.since })
  );

  add(
    AI_POLICIES_RECORD_URL,
    z.object({ index: z.string(), id: z.string() }),
    ({ body, esClient, spaceId }) =>
      readSourceRecord({ esClient, spaceId, index: body.index, id: body.id })
  );

  add(AI_RISK_INPUTS_URL, z.object({ entityName: z.string() }), ({ body, esClient, spaceId }) =>
    readLatestRiskInputs({ esClient, spaceId, entityName: body.entityName })
  );
};
