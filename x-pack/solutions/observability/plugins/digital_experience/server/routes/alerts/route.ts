/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_NAME_LENGTH,
  durationSchema,
  entityIdSchema,
  scheduleEverySchema,
  tagsSchema,
} from '@kbn/alerting-v2-schemas';
import { boundedString, displayName, lazySchema, z } from '@kbn/zod/v4';
import { getAlertTemplateDefaults } from '../../../common/alert_templates';
import {
  ALERTING_V2_API_PRIVILEGES,
  DIGITAL_EXPERIENCE_API_PRIVILEGES,
} from '../../../common/feature';
import { codePointLength, MAX_RELEASE_LENGTH } from '../../../common/filter_lengths';
import { FILTER_VALUE_CAP } from '../../../common/filter_values';
import { LOCAL_INDICES } from '../../../common/indices';
import {
  OVERVIEW_FILTER_MAX_LENGTHS,
  OVERVIEW_FILTER_NAMES,
  type OverviewFilterName,
} from '../../../common/overview_filters';
import { environmentParam, serviceNameParam } from '../../../common/param_schemas';
import {
  ALERT_GROUP_BY_FIELDS,
  ALERT_RULES_ACTIVE_ENDPOINT,
  ALERT_RULES_CREATE_ENDPOINT,
  ALERT_RULES_HISTORY_ENDPOINT,
  ALERT_RULES_LIST_ENDPOINT,
  ALERT_RULES_PREVIEW_ENDPOINT,
  ALERT_RULES_STATUS_ENDPOINT,
  ALERT_RULE_DELETE_ENDPOINT,
  ALERT_RULE_SET_ENABLED_ENDPOINT,
  ALERT_WEB_VITALS,
  MAX_ALERT_GROUPS,
  MAX_ALERT_PREVIEW_LOOKBACK,
  MOBILE_FREEZE_KINDS,
  RELEASE_REGRESSION_METRICS,
  TRAFFIC_DROP_METRICS,
  durationToMs,
  getAlertTemplateComparison,
  type ActiveAlertsResponse,
  type AlertHistoryResponse,
  type AlertRulePreviewResponse,
  type AlertRuleSummary,
  type AlertRulesListResponse,
  type AlertRulesStatusResponse,
  type DeleteAlertRuleResponse,
} from '../../../common/types/alerts';
import {
  createAlertRule,
  deleteAlertRule,
  getAlertHistory,
  getAlertRulesStatus,
  listActiveAlerts,
  listAlertRules,
  previewAlertRule,
  setAlertRuleEnabled,
} from '../../services/alerts/alerts_service';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';
import { getRequestAbortedSignal } from '../get_request_aborted_signal';

export {
  ALERT_RULES_ACTIVE_ENDPOINT,
  ALERT_RULES_CREATE_ENDPOINT,
  ALERT_RULES_HISTORY_ENDPOINT,
  ALERT_RULES_LIST_ENDPOINT,
  ALERT_RULES_PREVIEW_ENDPOINT,
  ALERT_RULES_STATUS_ENDPOINT,
  ALERT_RULE_DELETE_ENDPOINT,
  ALERT_RULE_SET_ENABLED_ENDPOINT,
};

const MAX_ERROR_TYPE_LENGTH = 512;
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

// Active alerts are read from the alert events, which only Universal Alerting's Alerts privilege reads.
const ACTIVE_ALERTS_SECURITY = {
  authz: {
    requiredPrivileges: [
      DIGITAL_EXPERIENCE_API_PRIVILEGES.read,
      ALERTING_V2_API_PRIVILEGES.rules.read,
      ALERTING_V2_API_PRIVILEGES.alerts.read,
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

const basePreviewShape = () => ({
  serviceName: serviceNameParam(),
  environment: environmentParam().optional(),
  threshold: z.number().finite().nonnegative().optional(),
  minSamples: z.number().int().min(1).max(1_000_000).optional(),
  every: scheduleEverySchema.optional(),
  lookback: durationSchema
    .refine(
      (value) =>
        (durationToMs(value) ?? Infinity) <= (durationToMs(MAX_ALERT_PREVIEW_LOOKBACK) ?? 0),
      { message: `Lookback must be at most ${MAX_ALERT_PREVIEW_LOOKBACK}` }
    )
    .optional(),
  groupBy: z.array(z.enum(ALERT_GROUP_BY_FIELDS)).max(ALERT_GROUP_BY_FIELDS.length).optional(),
  maxGroups: z.number().int().min(1).max(MAX_ALERT_GROUPS).optional(),
});

const webPreviewShape = () => ({
  ...basePreviewShape(),
  filters: overviewFiltersSchema().optional(),
});

// Only the generated release query may scan beyond the user-selectable preview window.
const releaseRegressionShape = () => ({
  templateId: z.literal('release_regression'),
  serviceName: serviceNameParam(),
  environment: environmentParam().optional(),
  metric: z.enum(RELEASE_REGRESSION_METRICS),
  threshold: z.number().finite().positive().optional(),
});

// In code points, as the mobile filters take a release: a code point is one or two UTF-16 units.
const releaseParam = () =>
  boundedString({ maxLength: MAX_RELEASE_LENGTH * 2 })
    .min(1)
    .refine((value) => codePointLength(value) <= MAX_RELEASE_LENGTH, {
      message: `Release must be at most ${MAX_RELEASE_LENGTH} characters`,
    });

const mobilePreviewShape = () => ({
  ...basePreviewShape(),
  osName: boundedString({ maxLength: MAX_OS_NAME_LENGTH }).min(1).optional(),
  release: releaseParam().optional(),
});

const alertRulePreviewBody = () =>
  z.discriminatedUnion('templateId', [
    z.object({
      ...webPreviewShape(),
      templateId: z.literal('web_vital'),
      vital: z.enum(ALERT_WEB_VITALS).optional(),
    }),
    z.object({
      ...webPreviewShape(),
      templateId: z.literal('js_error_rate'),
    }),
    z.object({
      ...webPreviewShape(),
      templateId: z.literal('error_group_spike'),
      errorType: boundedString({ maxLength: MAX_ERROR_TYPE_LENGTH }).optional(),
      errorGroupId: boundedString({ maxLength: 64 })
        .regex(/^[0-9a-f]{64}$/)
        .optional(),
    }),
    z.object({
      ...webPreviewShape(),
      templateId: z.literal('traffic_drop'),
      metric: z.enum(TRAFFIC_DROP_METRICS).optional(),
    }),
    z.strictObject(releaseRegressionShape()),
    z.object({
      ...mobilePreviewShape(),
      templateId: z.literal('mobile_crash_free_sessions'),
      threshold: z.number().finite().min(0).max(1).optional(),
    }),
    z.object({
      ...mobilePreviewShape(),
      templateId: z.literal('mobile_freeze_rate'),
      freezeKind: z.enum(MOBILE_FREEZE_KINDS).optional(),
      threshold: z.number().finite().min(0).max(1).optional(),
    }),
  ]);

const createMetadataShape = () => ({
  name: displayName({ maxLength: MAX_NAME_LENGTH })
    .trim()
    .refine((value) => value.length > 0, { message: 'Name must not be blank' })
    .optional(),
  routingTags: tagsSchema.optional(),
  enabled: z.boolean().optional(),
});

const baseCreateShape = () => ({
  ...basePreviewShape(),
  ...createMetadataShape(),
  recoveryThreshold: z.number().finite().nonnegative().optional(),
});

const webCreateShape = () => ({
  ...baseCreateShape(),
  filters: overviewFiltersSchema().optional(),
});

const mobileCreateShape = () => ({
  ...baseCreateShape(),
  osName: boundedString({ maxLength: MAX_OS_NAME_LENGTH }).min(1).optional(),
  release: releaseParam().optional(),
});

const createAlertRuleBody = () =>
  z
    .discriminatedUnion('templateId', [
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
        errorGroupId: boundedString({ maxLength: 64 })
          .regex(/^[0-9a-f]{64}$/)
          .optional(),
      }),
      z.object({
        ...webCreateShape(),
        templateId: z.literal('traffic_drop'),
        metric: z.enum(TRAFFIC_DROP_METRICS).optional(),
      }),
      z.strictObject({
        ...releaseRegressionShape(),
        ...createMetadataShape(),
      }),
      z.object({
        ...mobileCreateShape(),
        templateId: z.literal('mobile_crash_free_sessions'),
        threshold: z.number().finite().min(0).max(1).optional(),
        recoveryThreshold: z.number().finite().min(0).max(1).optional(),
      }),
      z.object({
        ...mobileCreateShape(),
        templateId: z.literal('mobile_freeze_rate'),
        freezeKind: z.enum(MOBILE_FREEZE_KINDS).optional(),
        threshold: z.number().finite().min(0).max(1).optional(),
        recoveryThreshold: z.number().finite().min(0).max(1).optional(),
      }),
    ])
    .superRefine((data, ctx) => {
      if (data.templateId === 'release_regression' || data.recoveryThreshold === undefined) {
        return;
      }
      const defaults = getAlertTemplateDefaults(data.templateId, {
        vital: data.templateId === 'web_vital' ? data.vital : undefined,
        freezeKind: data.templateId === 'mobile_freeze_rate' ? data.freezeKind : undefined,
      });
      const threshold = data.threshold ?? defaults.threshold;
      const isValid =
        getAlertTemplateComparison(data.templateId) === 'gt'
          ? data.recoveryThreshold <= threshold
          : data.recoveryThreshold >= threshold;
      if (!isValid) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['recoveryThreshold'],
          message: 'Recovery threshold must not be past the alert threshold',
        });
      }
    });

const ruleIdPathParams = () => z.object({ ruleId: entityIdSchema });

/** Routes for creating and managing Digital Experience Universal Alerting rules. */
export const alertsRouteRepository = {
  ...createDigitalExperienceServerRoute({
    endpoint: ALERT_RULES_STATUS_ENDPOINT,
    options: OPTIONS,
    security: READ_SECURITY,
    handler: async ({ context, getAlertsServices }): Promise<AlertRulesStatusResponse> => {
      const { uiSettings } = await context.core;
      return getAlertRulesStatus({
        services: await getAlertsServices(),
        globalUiSettings: uiSettings.globalClient,
      });
    },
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
    handler: async ({
      params,
      request,
      context,
      getAlertsServices,
    }): Promise<AlertRulesListResponse> => {
      const { uiSettings } = await context.core;
      return listAlertRules({
        services: await getAlertsServices(),
        request,
        globalUiSettings: uiSettings.globalClient,
        serviceName: params?.query?.serviceName,
      });
    },
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: ALERT_RULES_ACTIVE_ENDPOINT,
    options: OPTIONS,
    security: ACTIVE_ALERTS_SECURITY,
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
      const { elasticsearch, uiSettings } = await context.core;
      return listActiveAlerts({
        services: await getAlertsServices(),
        esClient: elasticsearch.client.asCurrentUser,
        request,
        globalUiSettings: uiSettings.globalClient,
        logger,
        serviceName: params?.query?.serviceName,
      });
    },
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: ALERT_RULES_HISTORY_ENDPOINT,
    options: OPTIONS,
    security: READ_SECURITY,
    params: lazySchema(() =>
      z.object({
        query: z.object({
          serviceName: serviceNameParam(),
          environment: environmentParam().optional(),
          isMobile: z.union([z.boolean(), z.stringbool()]),
        }),
      })
    ),
    handler: async ({ params, request, context }): Promise<AlertHistoryResponse> => {
      const { elasticsearch } = await context.core;
      return getAlertHistory({
        ...params.query,
        esClient: elasticsearch.client.asCurrentUser,
        signal: getRequestAbortedSignal(request.events.aborted$),
        // Saved alert templates don't include the space's remote clusters.
        indices: LOCAL_INDICES,
      });
    },
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: ALERT_RULES_PREVIEW_ENDPOINT,
    options: OPTIONS,
    security: READ_SECURITY,
    params: lazySchema(() => z.object({ body: alertRulePreviewBody() })),
    handler: async ({
      params,
      request,
      context,
      getAlertsServices,
    }): Promise<AlertRulePreviewResponse> => {
      const { elasticsearch } = await context.core;
      return previewAlertRule({
        esClient: elasticsearch.client.asCurrentUser,
        publicBaseUrl: (await getAlertsServices()).publicBaseUrl,
        request,
        signal: getRequestAbortedSignal(request.events.aborted$),
        input: params.body,
      });
    },
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: ALERT_RULES_CREATE_ENDPOINT,
    options: OPTIONS,
    security: RULES_WRITE_SECURITY,
    params: lazySchema(() => z.object({ body: createAlertRuleBody() })),
    handler: async ({ params, request, context, getAlertsServices }): Promise<AlertRuleSummary> => {
      const { uiSettings } = await context.core;
      return createAlertRule({
        services: await getAlertsServices(),
        request,
        globalUiSettings: uiSettings.globalClient,
        input: params.body,
      });
    },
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
    handler: async ({ params, request, context, getAlertsServices }): Promise<AlertRuleSummary> => {
      const { uiSettings } = await context.core;
      return setAlertRuleEnabled({
        services: await getAlertsServices(),
        request,
        globalUiSettings: uiSettings.globalClient,
        id: params.path.ruleId,
        enabled: params.body.enabled,
      });
    },
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: ALERT_RULE_DELETE_ENDPOINT,
    options: OPTIONS,
    security: RULES_WRITE_SECURITY,
    params: lazySchema(() => z.object({ path: ruleIdPathParams() })),
    handler: async ({
      params,
      request,
      context,
      getAlertsServices,
    }): Promise<DeleteAlertRuleResponse> => {
      const { uiSettings } = await context.core;
      return deleteAlertRule({
        services: await getAlertsServices(),
        request,
        globalUiSettings: uiSettings.globalClient,
        id: params.path.ruleId,
      });
    },
  }),
};
