/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ScheduledTriggerSchema } from '@kbn/workflows';
import { displayName, lazySchema, savedObjectId, z } from '@kbn/zod/v4';
import { APM_API_PRIVILEGE, DIGITAL_EXPERIENCE_API_PRIVILEGES } from '../../../common/feature';
import { translateKuery } from '../../../common/kuery';
import { OVERVIEW_KUERY_MAX_LENGTH } from '../../../common/overview_filters';
import {
  OVERVIEW_FILTERS_PARAM_MAX_LENGTH,
  overviewFiltersParamIssue,
} from '../../../common/overview_filters_param';
import { environmentParam, serviceNameParam } from '../../../common/param_schemas';
import {
  MAX_RECIPIENT_LENGTH,
  MAX_REPORT_LOOKBACK_DAYS,
  MAX_REPORT_RECIPIENTS,
  MAX_SCHEDULED_REPORT_NAME_LENGTH,
  MAX_SCHEDULE_ID_LENGTH,
  MAX_SLACK_CHANNEL_LENGTH,
  MAX_TIME_ZONE_LENGTH,
  MIN_REPORT_LOOKBACK_DAYS,
  REPORT_DELIVERY_CONNECTORS_ENDPOINT,
  REPORT_FREQUENCIES,
  REPORT_TYPES,
  REPORT_WEEKDAYS,
  SCHEDULED_REPORTS_CREATE_ENDPOINT,
  SCHEDULED_REPORTS_LIST_ENDPOINT,
  SCHEDULED_REPORT_DELETE_ENDPOINT,
  SCHEDULED_REPORT_RUN_ENDPOINT,
  SCHEDULED_REPORT_SET_ENABLED_ENDPOINT,
  SCHEDULED_REPORT_UPDATE_ENDPOINT,
  type DeleteScheduledReportResponse,
  type DeliveryConnectorsResponse,
  type RunScheduledReportResponse,
  type ScheduledReport,
  type ScheduledReportsListResponse,
  type SetScheduledReportEnabledResponse,
} from '../../../common/types/scheduled_reports';
import {
  createScheduledReport,
  deleteScheduledReport,
  listDeliveryConnectors,
  listScheduledReports,
  runScheduledReport,
  setScheduledReportEnabled,
  updateScheduledReport,
} from '../../lib/report/scheduled_reports_service';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';

export {
  REPORT_DELIVERY_CONNECTORS_ENDPOINT,
  SCHEDULED_REPORTS_CREATE_ENDPOINT,
  SCHEDULED_REPORTS_LIST_ENDPOINT,
  SCHEDULED_REPORT_DELETE_ENDPOINT,
  SCHEDULED_REPORT_RUN_ENDPOINT,
  SCHEDULED_REPORT_SET_ENABLED_ENDPOINT,
  SCHEDULED_REPORT_UPDATE_ENDPOINT,
};

const OPTIONS = { access: 'internal' } as const;

const READ_SECURITY = {
  authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read, APM_API_PRIVILEGE] },
};

const MANAGE_SECURITY = {
  authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.manage, APM_API_PRIVILEGE] },
};

// Validates against Workflows' exact `ScheduledTriggerSchema` `tzid` enum so aliases like
// `Europe/Kiev` fail here with a clear field error instead of failing during workflow validation.
const isValidWorkflowTimeZone = (tzid: string): boolean =>
  ScheduledTriggerSchema.safeParse({
    type: 'scheduled',
    with: { rrule: { freq: 'DAILY', interval: 1, tzid } },
  }).success;

// Workflow YAML validation parses any scalar containing `{{` or `{%`, including `name` and
// `consts`; unbalanced delimiters would install an invalid workflow that never schedules.
const LIQUID_DELIMITER = /\{\{|\{%/;
const LIQUID_DELIMITER_MESSAGE = "Must not contain Liquid template delimiters ('{{' or '{%')";

const hasNoLiquidDelimiters = (value: string): boolean => !LIQUID_DELIMITER.test(value);

const writableServiceNameParam = () =>
  serviceNameParam().refine(hasNoLiquidDelimiters, { message: LIQUID_DELIMITER_MESSAGE });

const servicePathParams = () =>
  z.object({
    serviceName: serviceNameParam(),
  });

const createServicePathParams = () =>
  z.object({
    serviceName: writableServiceNameParam(),
  });

const schedulePathParams = () =>
  z.object({
    serviceName: serviceNameParam(),
    scheduleId: z.string().min(1).max(MAX_SCHEDULE_ID_LENGTH),
  });

const updateSchedulePathParams = () =>
  z.object({
    serviceName: writableServiceNameParam(),
    scheduleId: z.string().min(1).max(MAX_SCHEDULE_ID_LENGTH),
  });

const deliveryConnectorId = () =>
  savedObjectId()
    .trim()
    .refine((value) => value.length > 0, { message: 'Connector ID must not be blank' })
    .refine(hasNoLiquidDelimiters, { message: LIQUID_DELIMITER_MESSAGE });

const scheduledReportBody = () =>
  z.object({
    reportType: z.enum(REPORT_TYPES),
    name: displayName({ maxLength: MAX_SCHEDULED_REPORT_NAME_LENGTH })
      .trim()
      .refine((value) => value.length > 0, { message: 'Name must not be blank' })
      .refine(hasNoLiquidDelimiters, { message: LIQUID_DELIMITER_MESSAGE }),
    environment: environmentParam()
      .refine((value) => value.trim().length > 0, { message: 'Environment must not be blank' })
      .refine(hasNoLiquidDelimiters, { message: LIQUID_DELIMITER_MESSAGE })
      .optional(),
    filters: z
      .string()
      .min(1)
      .max(OVERVIEW_FILTERS_PARAM_MAX_LENGTH)
      .refine((raw) => overviewFiltersParamIssue(raw) === undefined, {
        error: ({ input }) => overviewFiltersParamIssue(String(input)),
      })
      .refine(hasNoLiquidDelimiters, { message: LIQUID_DELIMITER_MESSAGE })
      .optional(),
    kuery: z
      .string()
      .trim()
      .min(1)
      .max(OVERVIEW_KUERY_MAX_LENGTH)
      .refine(hasNoLiquidDelimiters, { message: LIQUID_DELIMITER_MESSAGE })
      .refine((raw) => !('issue' in translateKuery(raw)), {
        error: ({ input }) => {
          const result = translateKuery(String(input));
          return 'issue' in result ? result.issue : 'Invalid KQL query';
        },
      })
      .optional(),
    lookbackDays: z.number().int().min(MIN_REPORT_LOOKBACK_DAYS).max(MAX_REPORT_LOOKBACK_DAYS),
    schedule: z
      .object({
        frequency: z.enum(REPORT_FREQUENCIES),
        weekday: z.enum(REPORT_WEEKDAYS).optional(),
        monthday: z.number().int().min(1).max(28).optional(),
        hour: z.number().int().min(0).max(23),
        minute: z.number().int().min(0).max(59),
        timeZone: z
          .string()
          .trim()
          .min(1)
          .max(MAX_TIME_ZONE_LENGTH)
          .refine(isValidWorkflowTimeZone, { message: 'Invalid time zone' }),
      })
      .superRefine((schedule, ctx) => {
        if (schedule.frequency === 'WEEKLY' && !schedule.weekday) {
          ctx.addIssue({
            code: 'custom',
            path: ['weekday'],
            message: 'Weekday is required for weekly schedules',
          });
        }
        if (schedule.frequency === 'MONTHLY' && schedule.monthday === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['monthday'],
            message: 'Day of month is required for monthly schedules',
          });
        }
      }),
    // The email connector and the recipients go together; the service checks that and that a report
    // is delivered somewhere, so each channel stays optional here.
    connectorId: deliveryConnectorId().optional(),
    recipients: z
      .array(
        z
          .string()
          .trim()
          .email()
          .max(MAX_RECIPIENT_LENGTH)
          .refine(hasNoLiquidDelimiters, { message: LIQUID_DELIMITER_MESSAGE })
      )
      .max(MAX_REPORT_RECIPIENTS)
      .optional(),
    slack: z
      .object({
        connectorId: deliveryConnectorId(),
        channel: z
          .string()
          .trim()
          .min(1)
          .max(MAX_SLACK_CHANNEL_LENGTH)
          .refine(hasNoLiquidDelimiters, { message: LIQUID_DELIMITER_MESSAGE })
          .optional(),
      })
      .optional(),
    teams: z.object({ connectorId: deliveryConnectorId() }).optional(),
    onlyOnRegression: z.boolean().optional(),
    enabled: z.boolean(),
  });

const scheduledReportUpdateBody = () =>
  scheduledReportBody().extend({
    expectedVersion: z.number().int().nonnegative().optional(),
  });

/** Routes for listing email connectors and managing scheduled scorecard reports. */
export const scheduledReportsRouteRepository = {
  ...createDigitalExperienceServerRoute({
    endpoint: REPORT_DELIVERY_CONNECTORS_ENDPOINT,
    options: OPTIONS,
    security: {
      authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.manage] },
    },
    handler: async ({
      request,
      getScheduledReportsServices,
    }): Promise<DeliveryConnectorsResponse> =>
      listDeliveryConnectors({
        services: await getScheduledReportsServices(),
        request,
      }),
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: SCHEDULED_REPORTS_LIST_ENDPOINT,
    options: OPTIONS,
    security: READ_SECURITY,
    params: lazySchema(() => z.object({ path: servicePathParams() })),
    handler: async ({
      params,
      request,
      logger,
      getScheduledReportsServices,
    }): Promise<ScheduledReportsListResponse> =>
      listScheduledReports({
        services: await getScheduledReportsServices(),
        request,
        serviceName: params.path.serviceName,
        logger,
      }),
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: SCHEDULED_REPORTS_CREATE_ENDPOINT,
    options: OPTIONS,
    security: MANAGE_SECURITY,
    params: lazySchema(() =>
      z.object({
        path: createServicePathParams(),
        body: scheduledReportBody(),
      })
    ),
    handler: async ({
      params,
      request,
      logger,
      getScheduledReportsServices,
    }): Promise<ScheduledReport> =>
      createScheduledReport({
        services: await getScheduledReportsServices(),
        request,
        serviceName: params.path.serviceName,
        input: params.body,
        logger,
      }),
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: SCHEDULED_REPORT_UPDATE_ENDPOINT,
    options: OPTIONS,
    security: MANAGE_SECURITY,
    params: lazySchema(() =>
      z.object({
        path: updateSchedulePathParams(),
        body: scheduledReportUpdateBody(),
      })
    ),
    handler: async ({
      params,
      request,
      logger,
      getScheduledReportsServices,
    }): Promise<ScheduledReport> =>
      updateScheduledReport({
        services: await getScheduledReportsServices(),
        request,
        serviceName: params.path.serviceName,
        scheduleId: params.path.scheduleId,
        input: params.body,
        logger,
      }),
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: SCHEDULED_REPORT_SET_ENABLED_ENDPOINT,
    options: OPTIONS,
    security: MANAGE_SECURITY,
    params: lazySchema(() =>
      z.object({
        path: schedulePathParams(),
        body: z.object({ enabled: z.boolean() }),
      })
    ),
    handler: async ({
      params,
      request,
      getScheduledReportsServices,
    }): Promise<SetScheduledReportEnabledResponse> =>
      setScheduledReportEnabled({
        services: await getScheduledReportsServices(),
        request,
        serviceName: params.path.serviceName,
        scheduleId: params.path.scheduleId,
        enabled: params.body.enabled,
      }),
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: SCHEDULED_REPORT_RUN_ENDPOINT,
    options: OPTIONS,
    security: MANAGE_SECURITY,
    params: lazySchema(() => z.object({ path: schedulePathParams() })),
    handler: async ({
      params,
      request,
      getScheduledReportsServices,
    }): Promise<RunScheduledReportResponse> =>
      runScheduledReport({
        services: await getScheduledReportsServices(),
        request,
        serviceName: params.path.serviceName,
        scheduleId: params.path.scheduleId,
      }),
  }),

  ...createDigitalExperienceServerRoute({
    endpoint: SCHEDULED_REPORT_DELETE_ENDPOINT,
    options: OPTIONS,
    security: MANAGE_SECURITY,
    params: lazySchema(() => z.object({ path: schedulePathParams() })),
    handler: async ({
      params,
      request,
      getScheduledReportsServices,
    }): Promise<DeleteScheduledReportResponse> =>
      deleteScheduledReport({
        services: await getScheduledReportsServices(),
        request,
        serviceName: params.path.serviceName,
        scheduleId: params.path.scheduleId,
      }),
  }),
};
