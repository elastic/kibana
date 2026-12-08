/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  entityIdSchema,
  MAX_NAME_LENGTH,
  scheduleEverySchema,
  tagsSchema,
} from '@kbn/alerting-v2-schemas';
import { ALERTING_V2_API_PRIVILEGES } from '@kbn/alerting-v2-plugin/server';
import { boundedString, displayName, lazySchema, z } from '@kbn/zod/v4';
import { DIGITAL_EXPERIENCE_API_PRIVILEGES } from '../../../common/feature';
import { MAX_RELEASE_LENGTH } from '../../../common/filter_lengths';
import { FILTER_VALUE_CAP } from '../../../common/filter_values';
import {
  OVERVIEW_FILTER_MAX_LENGTHS,
  OVERVIEW_FILTER_NAMES,
  type OverviewFilterName,
} from '../../../common/overview_filters';
import { environmentParam, serviceNameParam } from '../../../common/param_schemas';
import {
  ALERT_GROUP_BY_FIELDS,
  ALERT_LOOKBACKS,
  ALERT_RULES_ACTIVE_ENDPOINT,
  ALERT_RULES_CREATE_ENDPOINT,
  ALERT_RULES_LIST_ENDPOINT,
  ALERT_RULES_PREVIEW_ENDPOINT,
  ALERT_RULES_STATUS_ENDPOINT,
  ALERT_RULE_DELETE_ENDPOINT,
  ALERT_RULE_SET_ENABLED_ENDPOINT,
  ALERT_WEB_VITALS,
  MAX_ALERT_GROUPS,
  MOBILE_FREEZE_KINDS,
  TRAFFIC_DROP_METRICS,
  type ActiveAlertsResponse,
  type AlertRulePreviewResponse,
  type AlertRuleSummary,
  type AlertRulesListResponse,
  type AlertRulesStatusResponse,
  type DeleteAlertRuleResponse,
} from '../../../common/types/alerts';
import {
  createAlertRule,
  deleteAlertRule,
  getAlertRulesStatus,
  listActiveAlerts,
  listAlertRules,
  previewAlertRule,
  setAlertRuleEnabled,
} from '../../services/alerts/alerts_service';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';

export {
  ALERT_RULES_ACTIVE_ENDPOINT,
  ALERT_RULES_CREATE_ENDPOINT,
  ALERT_RULES_LIST_ENDPOINT,
  ALERT_RULES_PREVIEW_ENDPOINT,
  ALERT_RULES_STATUS_ENDPOINT,
  ALERT_RULE_DELETE_ENDPOINT,
  ALERT_RULE_SET_ENABLED_ENDPOINT,
};

const MAX_ERROR_TYPE_LENGTH = 512;
const MAX_ERROR_STACKTRACE_LENGTH = 8192;
const MAX_OS_NAME_LENGTH = 64;

const OPTIONS = { access: 'internal' } as const;

const READ_SECURITY = {
  authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read] },
};

// Rules are governed by Universal Alerting's Rules privilege; without it the rules client finds none.
const RULES_READ_SECURITY = {
  authz: {
    requiredPrivileges: [
      DIGITAL_EXPERIENCE_API_PRIVILEGES.read,
      ALERTING_V2_API_PRIVILEGES.rules.read,
    ],
  },
};

const RULES_WRITE_SECURITY = {
  authz: {
    requiredPrivileges: [
      DIGITAL_EXPERIENCE_API_PRIVILEGES.read,
      ALERTING_V2_API_PRIVILEGES.rules.write,
    ],
  },
};

const filterValuesSchema = (name: OverviewFilterName) =>
  z
    .array(
      z.object({
        value: boundedString({ maxLength: OVERVIEW_FILTER_MAX_LENGTHS[name] }).min(1),
        exclude: z.boolean().default(false),
      })
    )
    .max(FILTER_VALUE_CAP)
    .optional();

const overviewFiltersSchema = () =>
  z.object(
    Object.fromEntries(
      OVERVIEW_FILTER_NAMES.map((name) => [name, filterValuesSchema(name)])
    ) as Record<OverviewFilterName, ReturnType<typeof filterValuesSchema>>
  );

const baseCreateShape = () => ({
  serviceName: serviceNameParam(),
  environment: environmentParam().optional(),
  name: displayName({ maxLength: MAX_NAME_LENGTH })
    .trim()
    .refine((value) => value.length > 0, { message: 'Name must not be blank' })
    .optional(),
  threshold: z.number().finite().nonnegative().optional(),
  minSamples: z.number().int().min(1).max(1_000_000).optional(),
  every: scheduleEverySchema.optional(),
  lookback: z.enum(ALERT_LOOKBACKS).optional(),
  groupBy: z.array(z.enum(ALERT_GROUP_BY_FIELDS)).max(ALERT_GROUP_BY_FIELDS.length).optional(),
  maxGroups: z.number().int().min(1).max(MAX_ALERT_GROUPS).optional(),
  routingTags: tagsSchema.optional(),
  enabled: z.boolean().optional(),
});

const webCreateShape = () => ({
  ...baseCreateShape(),
  filters: overviewFiltersSchema().optional(),
});

const mobileCreateShape = () => ({
  ...baseCreateShape(),
  osName: boundedString({ maxLength: MAX_OS_NAME_LENGTH }).min(1).optional(),
  release: boundedString({ maxLength: MAX_RELEASE_LENGTH }).min(1).optional(),
});

const createAlertRuleBody = () =>
  z.discriminatedUnion('templateId', [
    z.object({
      ...webCreateShape(),
      templateId: z.literal('web_vital'),
      vital: z.enum(ALERT_WEB_VITALS).optional(),
    }),
    z.object({
      ...webCreateShape(),
      templateId: z.literal('js_error_rate'),
    }),
    z.object({
      ...webCreateShape(),
      templateId: z.literal('error_group_spike'),
      errorType: boundedString({ maxLength: MAX_ERROR_TYPE_LENGTH }).optional(),
      errorStacktrace: boundedString({ maxLength: MAX_ERROR_STACKTRACE_LENGTH }).optional(),
    }),
    z.object({
      ...webCreateShape(),
      templateId: z.literal('traffic_drop'),
      metric: z.enum(TRAFFIC_DROP_METRICS).optional(),
    }),
    z.object({
      ...mobileCreateShape(),
      templateId: z.literal('mobile_crash_free_sessions'),
      threshold: z.number().finite().min(0).max(1).optional(),
    }),
    z.object({
      ...mobileCreateShape(),
      templateId: z.literal('mobile_freeze_rate'),
      freezeKind: z.enum(MOBILE_FREEZE_KINDS).optional(),
      threshold: z.number().finite().min(0).max(1).optional(),
    }),
  ]);

const ruleIdPathParams = () => z.object({ ruleId: entityIdSchema });

/** Routes for creating and managing Digital Experience Universal Alerting rules. */
export const alertsRouteRepository = {
  ...createDigitalExperienceServerRoute({
    endpoint: ALERT_RULES_STATUS_ENDPOINT,
    options: OPTIONS,
    security: READ_SECURITY,
    handler: async ({ getAlertsServices }): Promise<AlertRulesStatusResponse> =>
      getAlertRulesStatus(await getAlertsServices()),
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: ALERT_RULES_LIST_ENDPOINT,
    options: OPTIONS,
    security: RULES_READ_SECURITY,
    params: lazySchema(() =>
      z.object({
        query: z
          .object({
            serviceName: serviceNameParam().optional(),
          })
          .optional(),
      })
    ),
    handler: async ({ params, request, getAlertsServices }): Promise<AlertRulesListResponse> =>
      listAlertRules({
        services: await getAlertsServices(),
        request,
        serviceName: params?.query?.serviceName,
      }),
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: ALERT_RULES_ACTIVE_ENDPOINT,
    options: OPTIONS,
    security: RULES_READ_SECURITY,
    params: lazySchema(() =>
      z.object({
        query: z
          .object({
            serviceName: serviceNameParam().optional(),
          })
          .optional(),
      })
    ),
    handler: async ({
      params,
      request,
      context,
      logger,
      getAlertsServices,
    }): Promise<ActiveAlertsResponse> => {
      const { elasticsearch } = await context.core;
      return listActiveAlerts({
        services: await getAlertsServices(),
        esClient: elasticsearch.client.asCurrentUser,
        request,
        logger,
        serviceName: params?.query?.serviceName,
      });
    },
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: ALERT_RULES_PREVIEW_ENDPOINT,
    options: OPTIONS,
    security: READ_SECURITY,
    params: lazySchema(() => z.object({ body: createAlertRuleBody() })),
    handler: async ({ params, request, context }): Promise<AlertRulePreviewResponse> => {
      const { elasticsearch } = await context.core;
      return previewAlertRule({
        esClient: elasticsearch.client.asCurrentUser,
        request,
        input: params.body,
      });
    },
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: ALERT_RULES_CREATE_ENDPOINT,
    options: OPTIONS,
    security: RULES_WRITE_SECURITY,
    params: lazySchema(() => z.object({ body: createAlertRuleBody() })),
    handler: async ({ params, request, getAlertsServices }): Promise<AlertRuleSummary> =>
      createAlertRule({
        services: await getAlertsServices(),
        request,
        input: params.body,
      }),
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: ALERT_RULE_SET_ENABLED_ENDPOINT,
    options: OPTIONS,
    security: RULES_WRITE_SECURITY,
    params: lazySchema(() =>
      z.object({
        path: ruleIdPathParams(),
        body: z.object({ enabled: z.boolean() }),
      })
    ),
    handler: async ({ params, request, getAlertsServices }): Promise<AlertRuleSummary> =>
      setAlertRuleEnabled({
        services: await getAlertsServices(),
        request,
        id: params.path.ruleId,
        enabled: params.body.enabled,
      }),
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: ALERT_RULE_DELETE_ENDPOINT,
    options: OPTIONS,
    security: RULES_WRITE_SECURITY,
    params: lazySchema(() => z.object({ path: ruleIdPathParams() })),
    handler: async ({ params, request, getAlertsServices }): Promise<DeleteAlertRuleResponse> =>
      deleteAlertRule({
        services: await getAlertsServices(),
        request,
        id: params.path.ruleId,
      }),
  }),
};
