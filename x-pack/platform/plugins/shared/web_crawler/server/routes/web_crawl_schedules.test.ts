/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ObjectType } from '@kbn/config-schema';
import {
  coreMock,
  httpServerMock,
  httpServiceMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { workflowsExtensionsMock } from '@kbn/workflows-extensions/server/mocks';
import type { WorkflowsManagementApi } from '@kbn/workflows-management-plugin/server';
import {
  WEB_CRAWL_SCHEDULES_PATH,
  WEB_CRAWL_SCHEDULE_ENABLED_PATH,
  WEB_CRAWL_SCHEDULE_MAX_ID_LENGTH,
  WEB_CRAWL_SCHEDULE_MAX_INTERVAL,
  WEB_CRAWL_SCHEDULE_PATH,
  WEB_CRAWL_SCHEDULE_RUN_PATH,
} from '../../common/constants';
import type { WebCrawlSchedule } from '../../common/types';
import { WebCrawlError } from '../web_crawl/crawl_service';
import {
  createSchedule,
  deleteSchedule,
  listSchedules,
  runSchedule,
  setScheduleEnabled,
  updateSchedule,
} from '../web_crawl/schedule_service';
import { registerWebCrawlScheduleRoutes } from './web_crawl_schedules';

jest.mock('../web_crawl/schedule_service', () => ({
  ...jest.requireActual('../web_crawl/schedule_service'),
  listSchedules: jest.fn(),
  createSchedule: jest.fn(),
  updateSchedule: jest.fn(),
  setScheduleEnabled: jest.fn(),
  runSchedule: jest.fn(),
  deleteSchedule: jest.fn(),
}));

const mockListSchedules = jest.mocked(listSchedules);
const mockCreateSchedule = jest.mocked(createSchedule);
const mockUpdateSchedule = jest.mocked(updateSchedule);
const mockSetScheduleEnabled = jest.mocked(setScheduleEnabled);
const mockRunSchedule = jest.mocked(runSchedule);
const mockDeleteSchedule = jest.mocked(deleteSchedule);

const SCHEDULE_ID = 'system-web-crawler-scheduled-crawl-sched-1';
const SCHEDULE: WebCrawlSchedule = {
  id: SCHEDULE_ID,
  name: 'Web crawl: https://example.com/',
  url: 'https://example.com/',
  indexName: 'web-crawl-example.com',
  inferenceId: '.jina-reader',
  maxDepth: 2,
  maxDocuments: 500,
  includePaths: [],
  excludePaths: [],
  seedUrls: [],
  sitemapUrls: [],
  fileExtensions: [],
  every: 1,
  unit: 'd',
  enabled: true,
  version: 2,
};

describe('registerWebCrawlScheduleRoutes', () => {
  let router: ReturnType<typeof httpServiceMock.createRouter>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let core: ReturnType<typeof coreMock.createRequestHandlerContext>;
  let workflowsExtensions: ReturnType<typeof workflowsExtensionsMock.createStart>;
  let workflowsManagement: WorkflowsManagementApi;
  let getStartServices: jest.Mock;

  const createContext = () =>
    coreMock.createCustomRequestHandlerContext({ core: Promise.resolve(core) });

  const getRoutes = () => {
    const [listRoute] = router.get.mock.calls;
    const [createRoute, runRoute] = router.post.mock.calls;
    const [updateRoute] = router.put.mock.calls;
    const [setEnabledRoute] = router.patch.mock.calls;
    const [deleteRoute] = router.delete.mock.calls;
    return { listRoute, createRoute, updateRoute, setEnabledRoute, runRoute, deleteRoute };
  };

  const getExpectedDeps = () => ({
    esClient: core.elasticsearch.client.asCurrentUser,
    workflowsExtensions,
    workflowsManagement,
    logger,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    router = httpServiceMock.createRouter();
    logger = loggingSystemMock.createLogger();
    core = coreMock.createRequestHandlerContext();
    core.featureFlags.getBooleanValue.mockResolvedValue(true);
    workflowsExtensions = workflowsExtensionsMock.createStart();
    workflowsManagement = {} as WorkflowsManagementApi;
    getStartServices = jest
      .fn()
      .mockResolvedValue([
        coreMock.createStart(),
        { taskManager: taskManagerMock.createStart(), workflowsExtensions },
        {},
      ]);

    mockListSchedules.mockResolvedValue({ available: true, schedules: [SCHEDULE] });
    mockCreateSchedule.mockResolvedValue(SCHEDULE);
    mockUpdateSchedule.mockResolvedValue(SCHEDULE);
    mockSetScheduleEnabled.mockResolvedValue({ id: SCHEDULE_ID, enabled: false });
    mockRunSchedule.mockResolvedValue({ executionId: 'exec-1' });
    mockDeleteSchedule.mockResolvedValue(undefined);

    registerWebCrawlScheduleRoutes(router, logger, getStartServices, workflowsManagement);
  });

  it('registers six internal routes that require the matching Workflows privileges', () => {
    const routes = getRoutes();

    expect(routes.listRoute[0].path).toBe(WEB_CRAWL_SCHEDULES_PATH);
    expect(routes.createRoute[0].path).toBe(WEB_CRAWL_SCHEDULES_PATH);
    expect(routes.updateRoute[0].path).toBe(WEB_CRAWL_SCHEDULE_PATH);
    expect(routes.setEnabledRoute[0].path).toBe(WEB_CRAWL_SCHEDULE_ENABLED_PATH);
    expect(routes.runRoute[0].path).toBe(WEB_CRAWL_SCHEDULE_RUN_PATH);
    expect(routes.deleteRoute[0].path).toBe(WEB_CRAWL_SCHEDULE_PATH);
    for (const [config] of Object.values(routes)) {
      expect(config.path).toMatch(/^\/internal\//);
    }
    const getRequiredPrivileges = ([config]: (typeof routes)[keyof typeof routes]) =>
      config.security?.authz;
    expect(getRequiredPrivileges(routes.listRoute)).toEqual({
      requiredPrivileges: ['workflowsManagement:read', 'workflowsManagement:managed:read'],
    });
    expect(getRequiredPrivileges(routes.createRoute)).toEqual({
      requiredPrivileges: ['workflowsManagement:create', 'workflowsManagement:update'],
    });
    expect(getRequiredPrivileges(routes.updateRoute)).toEqual({
      requiredPrivileges: ['workflowsManagement:update'],
    });
    expect(getRequiredPrivileges(routes.setEnabledRoute)).toEqual({
      requiredPrivileges: ['workflowsManagement:update'],
    });
    expect(getRequiredPrivileges(routes.runRoute)).toEqual({
      requiredPrivileges: ['workflowsManagement:execute'],
    });
    expect(getRequiredPrivileges(routes.deleteRoute)).toEqual({
      requiredPrivileges: ['workflowsManagement:delete'],
    });
  });

  describe('schema validation', () => {
    it('bounds interval, unit, schedule ID, and expectedVersion', () => {
      const routes = getRoutes();
      const createBody = (routes.createRoute[0].validate as { body: ObjectType }).body;
      const updateBody = (routes.updateRoute[0].validate as { body: ObjectType }).body;
      const updateParams = (routes.updateRoute[0].validate as { params: ObjectType }).params;
      const enabledBody = (routes.setEnabledRoute[0].validate as { body: ObjectType }).body;

      expect(
        createBody.validate({
          url: 'https://example.com',
          inferenceId: '.jina-reader',
          every: 1,
          unit: 'd',
        })
      ).toEqual(expect.objectContaining({ every: 1, unit: 'd', enabled: true }));

      expect(() =>
        createBody.validate({
          url: 'https://example.com',
          inferenceId: '.jina-reader',
          every: 0,
          unit: 'd',
        })
      ).toThrow(/\[every\]/);
      expect(() =>
        createBody.validate({
          url: 'https://example.com',
          inferenceId: '.jina-reader',
          every: WEB_CRAWL_SCHEDULE_MAX_INTERVAL + 1,
          unit: 'h',
        })
      ).toThrow(/\[every\]/);
      expect(() =>
        createBody.validate({
          url: 'https://example.com',
          inferenceId: '.jina-reader',
          every: 1,
          unit: 'w',
        })
      ).toThrow(/\[unit\]/);

      expect(
        updateBody.validate({
          url: 'https://example.com',
          inferenceId: '.jina-reader',
          every: 2,
          unit: 'h',
          expectedVersion: 5,
        })
      ).toEqual(expect.objectContaining({ expectedVersion: 5 }));
      expect(() =>
        updateBody.validate({
          url: 'https://example.com',
          inferenceId: '.jina-reader',
          every: 2,
          unit: 'h',
          expectedVersion: -1,
        })
      ).toThrow(/\[expectedVersion\]/);

      expect(updateParams.validate({ id: 'a'.repeat(WEB_CRAWL_SCHEDULE_MAX_ID_LENGTH) })).toEqual({
        id: 'a'.repeat(WEB_CRAWL_SCHEDULE_MAX_ID_LENGTH),
      });
      expect(() =>
        updateParams.validate({ id: 'a'.repeat(WEB_CRAWL_SCHEDULE_MAX_ID_LENGTH + 1) })
      ).toThrow(/maximum length/);

      expect(enabledBody.validate({ enabled: false })).toEqual({ enabled: false });
      expect(() => enabledBody.validate({})).toThrow(/\[enabled\]/);
    });
  });

  it('dispatches each route to the corresponding schedule service method', async () => {
    const routes = getRoutes();

    const listReq = httpServerMock.createKibanaRequest();
    const listRes = httpServerMock.createResponseFactory();
    await routes.listRoute[1](createContext(), listReq, listRes);
    expect(mockListSchedules).toHaveBeenCalledWith(getExpectedDeps(), listReq);
    expect(listRes.ok).toHaveBeenCalledWith({ body: { available: true, schedules: [SCHEDULE] } });

    const createReq = httpServerMock.createKibanaRequest({
      body: { url: 'https://example.com', inferenceId: '.jina-reader', every: 1, unit: 'd' },
    });
    const createRes = httpServerMock.createResponseFactory();
    await routes.createRoute[1](createContext(), createReq, createRes);
    expect(mockCreateSchedule).toHaveBeenCalledWith(getExpectedDeps(), createReq, createReq.body);
    expect(createRes.ok).toHaveBeenCalledWith({ body: SCHEDULE });

    const updateReq = httpServerMock.createKibanaRequest({
      params: { id: SCHEDULE_ID },
      body: {
        url: 'https://example.com',
        inferenceId: '.jina-reader',
        every: 6,
        unit: 'h',
        enabled: false,
        expectedVersion: 2,
      },
    });
    const updateRes = httpServerMock.createResponseFactory();
    await routes.updateRoute[1](createContext(), updateReq, updateRes);
    expect(mockUpdateSchedule).toHaveBeenCalledWith(
      getExpectedDeps(),
      updateReq,
      SCHEDULE_ID,
      updateReq.body
    );
    expect(updateRes.ok).toHaveBeenCalledWith({ body: SCHEDULE });

    const enabledReq = httpServerMock.createKibanaRequest({
      params: { id: SCHEDULE_ID },
      body: { enabled: false },
    });
    const enabledRes = httpServerMock.createResponseFactory();
    await routes.setEnabledRoute[1](createContext(), enabledReq, enabledRes);
    expect(mockSetScheduleEnabled).toHaveBeenCalledWith(
      getExpectedDeps(),
      enabledReq,
      SCHEDULE_ID,
      false
    );
    expect(enabledRes.ok).toHaveBeenCalledWith({ body: { id: SCHEDULE_ID, enabled: false } });

    const runReq = httpServerMock.createKibanaRequest({ params: { id: SCHEDULE_ID } });
    const runRes = httpServerMock.createResponseFactory();
    await routes.runRoute[1](createContext(), runReq, runRes);
    expect(mockRunSchedule).toHaveBeenCalledWith(getExpectedDeps(), runReq, SCHEDULE_ID);
    expect(runRes.ok).toHaveBeenCalledWith({ body: { executionId: 'exec-1' } });

    const deleteReq = httpServerMock.createKibanaRequest({ params: { id: SCHEDULE_ID } });
    const deleteRes = httpServerMock.createResponseFactory();
    await routes.deleteRoute[1](createContext(), deleteReq, deleteRes);
    expect(mockDeleteSchedule).toHaveBeenCalledWith(getExpectedDeps(), deleteReq, SCHEDULE_ID);
    expect(deleteRes.noContent).toHaveBeenCalledTimes(1);
  });

  it('answers 404 without calling schedule services when the feature flag is off', async () => {
    core.featureFlags.getBooleanValue.mockResolvedValue(false);
    const routes = getRoutes();
    const res = httpServerMock.createResponseFactory();

    await routes.listRoute[1](createContext(), httpServerMock.createKibanaRequest(), res);

    expect(res.customError).toHaveBeenCalledWith({
      statusCode: 404,
      body: { message: 'Not found' },
    });
    expect(mockListSchedules).not.toHaveBeenCalled();
  });

  it('propagates WebCrawlError status and message', async () => {
    mockCreateSchedule.mockRejectedValue(new WebCrawlError('Conflict', 409));
    const routes = getRoutes();
    const res = httpServerMock.createResponseFactory();

    await routes.createRoute[1](
      createContext(),
      httpServerMock.createKibanaRequest({
        body: { url: 'https://example.com', inferenceId: '.jina-reader', every: 1, unit: 'd' },
      }),
      res
    );

    expect(res.customError).toHaveBeenCalledWith({
      statusCode: 409,
      body: { message: 'Conflict' },
    });
  });
});
