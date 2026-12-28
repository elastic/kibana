/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { CoreSetup, IRouter, Logger, RequestHandlerContext } from '@kbn/core/server';
import { WorkflowsManagementOperationPrivileges } from '@kbn/workflows/common/privileges';
import type { WorkflowsManagementApi } from '@kbn/workflows-management-plugin/server';
import {
  WEB_CRAWLER_ENABLED_FLAG,
  WEB_CRAWL_SCHEDULES_PATH,
  WEB_CRAWL_SCHEDULE_ENABLED_PATH,
  WEB_CRAWL_SCHEDULE_MAX_ID_LENGTH,
  WEB_CRAWL_SCHEDULE_MAX_INTERVAL,
  WEB_CRAWL_SCHEDULE_PATH,
  WEB_CRAWL_SCHEDULE_RUN_PATH,
} from '../../common/constants';
import type {
  WebCrawlSchedule,
  WebCrawlScheduleListResponse,
  WebCrawlScheduleRunResponse,
  WebCrawlScheduleSetEnabledResponse,
} from '../../common/types';
import type { WebCrawlerServerStartDependencies } from '../types';
import { WebCrawlError } from '../web_crawl/crawl_service';
import type { ScheduleServiceDeps } from '../web_crawl/schedule_service';
import {
  createSchedule,
  deleteSchedule,
  listSchedules,
  runSchedule,
  setScheduleEnabled,
  updateSchedule,
} from '../web_crawl/schedule_service';
import { validateInteger } from '../web_crawl/task';
import { crawlRequestFieldsSchema, toErrorResponse } from './web_crawl';

const scheduleIdParamsSchema = schema.object({
  id: schema.string({ minLength: 1, maxLength: WEB_CRAWL_SCHEDULE_MAX_ID_LENGTH }),
});

const scheduleFieldsSchema = {
  ...crawlRequestFieldsSchema,
  every: schema.number({
    min: 1,
    max: WEB_CRAWL_SCHEDULE_MAX_INTERVAL,
    validate: validateInteger,
  }),
  unit: schema.oneOf([schema.literal('h'), schema.literal('d')]),
  enabled: schema.boolean({ defaultValue: true }),
};

const createScheduleBodySchema = schema.object(scheduleFieldsSchema);

const updateScheduleBodySchema = schema.object({
  ...scheduleFieldsSchema,
  expectedVersion: schema.maybe(schema.number({ min: 0, validate: validateInteger })),
});

const {
  bulkCreate: createPrivileges,
  readManaged: readPrivileges,
  update: updatePrivileges,
  execute: executePrivileges,
  delete: deletePrivileges,
} = WorkflowsManagementOperationPrivileges;

// The Workflows service doesn't check Kibana privileges, so we require them on the routes
const requirePrivileges = (requiredPrivileges: readonly string[]) => ({
  authz: { requiredPrivileges: [...requiredPrivileges] },
});

const setEnabledBodySchema = schema.object({
  enabled: schema.boolean(),
});

type GetStartServices = CoreSetup<WebCrawlerServerStartDependencies>['getStartServices'];

const getScheduleServiceDeps = async (
  context: RequestHandlerContext,
  getStartServices: GetStartServices,
  workflowsManagement: WorkflowsManagementApi | undefined,
  logger: Logger
): Promise<ScheduleServiceDeps> => {
  const { elasticsearch, featureFlags } = await context.core;
  if (!(await featureFlags.getBooleanValue(WEB_CRAWLER_ENABLED_FLAG, false))) {
    throw new WebCrawlError('Not found', 404);
  }
  const [, { workflowsExtensions }] = await getStartServices();
  return {
    esClient: elasticsearch.client.asCurrentUser,
    workflowsExtensions,
    workflowsManagement,
    logger,
  };
};

export const registerWebCrawlScheduleRoutes = (
  router: IRouter,
  logger: Logger,
  getStartServices: GetStartServices,
  workflowsManagement?: WorkflowsManagementApi
) => {
  router.get(
    {
      path: WEB_CRAWL_SCHEDULES_PATH,
      validate: false,
      security: requirePrivileges(readPrivileges),
    },
    async (context, request, response) => {
      try {
        const deps = await getScheduleServiceDeps(
          context,
          getStartServices,
          workflowsManagement,
          logger
        );
        const body: WebCrawlScheduleListResponse = await listSchedules(deps, request);
        return response.ok({ body });
      } catch (error) {
        return toErrorResponse(response, logger, error, 'Failed to list the crawl schedules');
      }
    }
  );

  router.post(
    {
      path: WEB_CRAWL_SCHEDULES_PATH,
      validate: { body: createScheduleBodySchema },
      security: requirePrivileges(createPrivileges),
    },
    async (context, request, response) => {
      try {
        const deps = await getScheduleServiceDeps(
          context,
          getStartServices,
          workflowsManagement,
          logger
        );
        const body: WebCrawlSchedule = await createSchedule(deps, request, request.body);
        return response.ok({ body });
      } catch (error) {
        return toErrorResponse(response, logger, error, 'Failed to create the crawl schedule');
      }
    }
  );

  router.put(
    {
      path: WEB_CRAWL_SCHEDULE_PATH,
      validate: { params: scheduleIdParamsSchema, body: updateScheduleBodySchema },
      security: requirePrivileges(updatePrivileges),
    },
    async (context, request, response) => {
      try {
        const deps = await getScheduleServiceDeps(
          context,
          getStartServices,
          workflowsManagement,
          logger
        );
        const body: WebCrawlSchedule = await updateSchedule(
          deps,
          request,
          request.params.id,
          request.body
        );
        return response.ok({ body });
      } catch (error) {
        return toErrorResponse(response, logger, error, 'Failed to update the crawl schedule');
      }
    }
  );

  router.patch(
    {
      path: WEB_CRAWL_SCHEDULE_ENABLED_PATH,
      validate: { params: scheduleIdParamsSchema, body: setEnabledBodySchema },
      security: requirePrivileges(updatePrivileges),
    },
    async (context, request, response) => {
      try {
        const deps = await getScheduleServiceDeps(
          context,
          getStartServices,
          workflowsManagement,
          logger
        );
        const body: WebCrawlScheduleSetEnabledResponse = await setScheduleEnabled(
          deps,
          request,
          request.params.id,
          request.body.enabled
        );
        return response.ok({ body });
      } catch (error) {
        return toErrorResponse(response, logger, error, 'Failed to update the crawl schedule');
      }
    }
  );

  router.post(
    {
      path: WEB_CRAWL_SCHEDULE_RUN_PATH,
      validate: { params: scheduleIdParamsSchema },
      security: requirePrivileges(executePrivileges),
    },
    async (context, request, response) => {
      try {
        const deps = await getScheduleServiceDeps(
          context,
          getStartServices,
          workflowsManagement,
          logger
        );
        const body: WebCrawlScheduleRunResponse = await runSchedule(
          deps,
          request,
          request.params.id
        );
        return response.ok({ body });
      } catch (error) {
        return toErrorResponse(response, logger, error, 'Failed to run the crawl schedule');
      }
    }
  );

  router.delete(
    {
      path: WEB_CRAWL_SCHEDULE_PATH,
      validate: { params: scheduleIdParamsSchema },
      security: requirePrivileges(deletePrivileges),
    },
    async (context, request, response) => {
      try {
        const deps = await getScheduleServiceDeps(
          context,
          getStartServices,
          workflowsManagement,
          logger
        );
        await deleteSchedule(deps, request, request.params.id);
        return response.noContent();
      } catch (error) {
        return toErrorResponse(response, logger, error, 'Failed to delete the crawl schedule');
      }
    }
  );
};
