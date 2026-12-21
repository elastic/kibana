/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import {
  WorkflowDisabledError,
  WorkflowInvalidError,
  WorkflowNotFoundError,
} from '@kbn/workflows/common/errors';
import { WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID } from '@kbn/workflows/managed';
import type {
  ManagedWorkflowInstanceState,
  PluginScopedManagedWorkflowsApi,
  WorkflowsClient,
} from '@kbn/workflows/server/types';
import { workflowsExtensionsMock } from '@kbn/workflows-extensions/server/mocks';
import type { WorkflowsManagementApi } from '@kbn/workflows-management-plugin/server';
import { WEB_CRAWL_SCHEDULE_WORKFLOW_ID_PREFIX } from '../../common/constants';
import type { WebCrawlScheduleRequest } from '../../common/types';
import { WEB_CRAWL_STEP_ID } from '../../common/web_crawl_step';
import { getIndexPrivileges, readCrawlIndexMappings } from './crawl_index';
import { WebCrawlError } from './crawl_service';
import { listDocumentExtractionEndpoints } from './document_extraction';
import {
  MANAGED_WORKFLOW_OWNER,
  createSchedule,
  deleteSchedule,
  listSchedules,
  runSchedule,
  setScheduleEnabled,
  updateSchedule,
} from './schedule_service';

jest.mock('./document_extraction');
jest.mock('./crawl_index', () => ({
  ...jest.requireActual('./crawl_index'),
  getIndexPrivileges: jest.fn(),
  readCrawlIndexMappings: jest.fn(),
}));

const mockListEndpoints = jest.mocked(listDocumentExtractionEndpoints);
const mockGetIndexPrivileges = jest.mocked(getIndexPrivileges);
const mockReadIndexMappings = jest.mocked(readCrawlIndexMappings);

const SCHEDULE_ID = `${WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID}-sched-1`;
const SPACE_ID = 'team-search';

const TEMPLATE_VALUES = {
  url: 'https://example.com/',
  indexName: 'web-crawl-example.com',
  inferenceId: '.jina-reader',
  maxDepth: 2,
  maxDocuments: 500,
  includePaths: ['/docs'],
  excludePaths: [],
  seedUrls: [],
  sitemapUrls: [],
  fileExtensions: ['pdf'],
  every: 1,
  unit: 'd' as const,
};

const BASE_INPUT: WebCrawlScheduleRequest = {
  url: 'https://example.com',
  inferenceId: '.jina-reader',
  maxDepth: 2,
  maxDocuments: 500,
  includePaths: ['/docs'],
  excludePaths: [],
  seedUrls: [],
  sitemapUrls: [],
  fileExtensions: ['pdf'],
  every: 1,
  unit: 'd',
  enabled: true,
};

const createInstanceState = (
  overrides: Partial<ManagedWorkflowInstanceState> = {}
): ManagedWorkflowInstanceState => ({
  workflowId: SCHEDULE_ID,
  definitionId: WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID,
  spaceId: SPACE_ID,
  templateValues: TEMPLATE_VALUES,
  documentVersion: 3,
  ...overrides,
});

describe('schedule_service', () => {
  let esClient: ReturnType<
    typeof coreMock.createRequestHandlerContext
  >['elasticsearch']['client']['asCurrentUser'];
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let workflowsExtensions: ReturnType<typeof workflowsExtensionsMock.createStart>;
  let managedWorkflows: jest.Mocked<PluginScopedManagedWorkflowsApi>;
  let workflowsClient: {
    isWorkflowsAvailable: boolean;
    managedWorkflows: {
      install: jest.Mock;
      uninstall: jest.Mock;
      execute: jest.Mock;
    };
  };
  let workflowsManagement: jest.Mocked<
    Pick<WorkflowsManagementApi, 'getWorkflow' | 'getWorkflowsByIds' | 'updateWorkflow'>
  >;
  let request: ReturnType<typeof httpServerMock.createKibanaRequest>;

  const getDeps = () => ({
    esClient,
    workflowsExtensions,
    workflowsManagement: workflowsManagement as unknown as WorkflowsManagementApi,
    logger,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    esClient = coreMock.createRequestHandlerContext().elasticsearch.client.asCurrentUser;
    logger = loggingSystemMock.createLogger();
    workflowsExtensions = workflowsExtensionsMock.createStart();
    workflowsExtensions.isReady.mockResolvedValue(undefined);
    workflowsExtensions.hasStepDefinition.mockReturnValue(true);

    managedWorkflows = {
      ready: jest.fn(),
      install: jest.fn(),
      uninstall: jest.fn(),
      execute: jest.fn(),
      getInstalledWorkflowState: jest.fn().mockResolvedValue(createInstanceState()),
      listInstalledWorkflowStates: jest.fn().mockResolvedValue([createInstanceState()]),
    } as unknown as jest.Mocked<PluginScopedManagedWorkflowsApi>;
    workflowsExtensions.initManagedWorkflowsClient.mockResolvedValue(managedWorkflows);

    workflowsClient = {
      isWorkflowsAvailable: true,
      managedWorkflows: {
        install: jest.fn().mockResolvedValue(undefined),
        uninstall: jest.fn().mockResolvedValue(undefined),
        execute: jest.fn().mockResolvedValue('exec-1'),
      },
    };
    workflowsExtensions.getClient.mockResolvedValue(workflowsClient as unknown as WorkflowsClient);

    workflowsManagement = {
      getWorkflow: jest.fn().mockResolvedValue({
        id: SCHEDULE_ID,
        enabled: true,
        valid: true,
        lastUpdatedAt: '2026-01-02T00:00:00.000Z',
      }),
      getWorkflowsByIds: jest.fn().mockResolvedValue([
        {
          id: SCHEDULE_ID,
          enabled: true,
          valid: true,
          lastUpdatedAt: '2026-01-02T00:00:00.000Z',
        },
      ]),
      updateWorkflow: jest.fn().mockResolvedValue({
        id: SCHEDULE_ID,
        enabled: true,
        valid: true,
      }),
    };

    request = httpServerMock.createKibanaRequest({ spaceId: SPACE_ID });

    mockListEndpoints.mockResolvedValue([{ inferenceId: '.jina-reader', service: 'elastic' }]);
    mockReadIndexMappings.mockResolvedValue({ 'web-crawl-example.com': {} });
    mockGetIndexPrivileges.mockImplementation(async (_client, names) =>
      Object.fromEntries(names.map((name) => [name, true]))
    );
    esClient.security.hasPrivileges.mockResolvedValue({
      index: { 'web-crawl-example.com': { create_index: true } },
    } as never);
  });

  it('keeps the common schedule workflow prefix aligned with the managed definition ID', () => {
    expect(WEB_CRAWL_SCHEDULE_WORKFLOW_ID_PREFIX).toBe(WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID);
  });

  describe('listSchedules', () => {
    it('returns unavailable when workflowsExtensions or workflowsManagement is absent', async () => {
      await expect(
        listSchedules({ esClient, logger, workflowsExtensions }, request)
      ).resolves.toEqual({ available: false, schedules: [] });
      await expect(
        listSchedules(
          {
            esClient,
            logger,
            workflowsManagement: workflowsManagement as unknown as WorkflowsManagementApi,
          },
          request
        )
      ).resolves.toEqual({ available: false, schedules: [] });
    });

    it('returns unavailable when the webCrawl.run step is not registered or Workflows is unavailable', async () => {
      workflowsExtensions.hasStepDefinition.mockReturnValue(false);
      await expect(listSchedules(getDeps(), request)).resolves.toEqual({
        available: false,
        schedules: [],
      });
      expect(workflowsExtensions.hasStepDefinition).toHaveBeenCalledWith(WEB_CRAWL_STEP_ID);

      workflowsExtensions.hasStepDefinition.mockReturnValue(true);
      workflowsClient.isWorkflowsAvailable = false;
      await expect(listSchedules(getDeps(), request)).resolves.toEqual({
        available: false,
        schedules: [],
      });
    });

    it('filters by space, definition, and read privileges on target indices, sorted by lastUpdatedAt desc', async () => {
      managedWorkflows.listInstalledWorkflowStates.mockResolvedValue([
        createInstanceState({
          workflowId: 'sched-older',
          templateValues: { ...TEMPLATE_VALUES, indexName: 'idx-a', url: 'https://a.example.com/' },
          documentVersion: 1,
        }),
        createInstanceState({
          workflowId: 'sched-newer',
          templateValues: { ...TEMPLATE_VALUES, indexName: 'idx-b', url: 'https://b.example.com/' },
          documentVersion: 4,
        }),
        createInstanceState({
          workflowId: 'sched-forbidden',
          templateValues: { ...TEMPLATE_VALUES, indexName: 'idx-secret' },
        }),
        createInstanceState({
          workflowId: 'sched-other-space',
          spaceId: 'other-space',
        }),
        createInstanceState({
          workflowId: 'sched-other-def',
          definitionId: 'some-other-definition',
        }),
      ]);
      mockGetIndexPrivileges.mockResolvedValue({
        'idx-a': true,
        'idx-b': true,
        'idx-secret': false,
      });
      workflowsManagement.getWorkflowsByIds.mockResolvedValue([
        { id: 'sched-older', enabled: false, lastUpdatedAt: '2026-01-01T00:00:00.000Z' },
        { id: 'sched-newer', enabled: true, lastUpdatedAt: '2026-01-05T00:00:00.000Z' },
      ] as never);

      const result = await listSchedules(getDeps(), request);

      expect(workflowsManagement.getWorkflowsByIds).toHaveBeenCalledWith(
        ['sched-older', 'sched-newer'],
        SPACE_ID,
        request
      );
      expect(result).toEqual({
        available: true,
        schedules: [
          expect.objectContaining({
            id: 'sched-newer',
            indexName: 'idx-b',
            enabled: true,
            version: 4,
          }),
          expect.objectContaining({
            id: 'sched-older',
            indexName: 'idx-a',
            enabled: false,
            version: 1,
          }),
        ],
      });
    });
  });

  describe('createSchedule', () => {
    it('installs the dynamic managed workflow via the request-scoped client and enables it via workflowsManagement', async () => {
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(createInstanceState({ documentVersion: 1 }))
        .mockResolvedValueOnce(createInstanceState({ documentVersion: 2 }));

      const schedule = await createSchedule(getDeps(), request, BASE_INPUT);

      expect(workflowsClient.managedWorkflows.install).toHaveBeenCalledWith(
        MANAGED_WORKFLOW_OWNER,
        WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID,
        expect.objectContaining({
          spaceId: SPACE_ID,
          workflowId: expect.stringMatching(
            new RegExp(`^${WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID}-`)
          ),
          values: TEMPLATE_VALUES,
        })
      );
      const installedId = workflowsClient.managedWorkflows.install.mock.calls[0][2].workflowId;
      expect(workflowsManagement.updateWorkflow).toHaveBeenCalledWith(
        installedId,
        { enabled: true },
        SPACE_ID,
        request
      );
      expect(schedule).toEqual(
        expect.objectContaining({
          id: installedId,
          url: 'https://example.com/',
          indexName: 'web-crawl-example.com',
          every: 1,
          unit: 'd',
          enabled: true,
          version: 2,
        })
      );
    });

    it('checks create_index when the target index does not exist yet', async () => {
      mockReadIndexMappings.mockResolvedValue(undefined);
      esClient.security.hasPrivileges.mockResolvedValue({
        index: { 'web-crawl-example.com': { create_index: false } },
      } as never);

      await expect(createSchedule(getDeps(), request, BASE_INPUT)).rejects.toEqual(
        new WebCrawlError('Missing the create_index privilege on web-crawl-example.com', 403)
      );
      expect(workflowsClient.managedWorkflows.install).not.toHaveBeenCalled();
    });

    it('rejects Liquid template delimiters in schedule fields', async () => {
      await expect(
        createSchedule(getDeps(), request, {
          ...BASE_INPUT,
          url: 'https://example.com/?q={{bad}}',
        })
      ).rejects.toEqual(
        new WebCrawlError(
          "Schedule fields must not contain template delimiters ('{{' or '{%')",
          400
        )
      );
      await expect(
        createSchedule(getDeps(), request, {
          ...BASE_INPUT,
          inferenceId: 'endpoint-{%bad%}',
        })
      ).rejects.toEqual(
        new WebCrawlError(
          "Schedule fields must not contain template delimiters ('{{' or '{%')",
          400
        )
      );
      expect(workflowsClient.managedWorkflows.install).not.toHaveBeenCalled();
    });

    it('cleans up the installed workflow when updateWorkflow fails', async () => {
      workflowsManagement.updateWorkflow.mockRejectedValue(new WorkflowInvalidError('bad trigger'));

      await expect(createSchedule(getDeps(), request, BASE_INPUT)).rejects.toEqual(
        new WebCrawlError('The scheduled crawl configuration is invalid', 400)
      );
      const installedId = workflowsClient.managedWorkflows.install.mock.calls[0][2].workflowId;
      expect(workflowsClient.managedWorkflows.uninstall).toHaveBeenCalledWith(
        MANAGED_WORKFLOW_OWNER,
        WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID,
        { spaceId: SPACE_ID, workflowId: installedId }
      );
    });

    it('throws 503 if install did not persist the managed workflow document', async () => {
      managedWorkflows.getInstalledWorkflowState.mockResolvedValue(null);

      await expect(createSchedule(getDeps(), request, BASE_INPUT)).rejects.toEqual(
        new WebCrawlError('Workflows is temporarily unavailable. Try again shortly', 503)
      );
      expect(workflowsManagement.updateWorkflow).not.toHaveBeenCalled();
    });
  });

  describe('updateSchedule', () => {
    it('reinstalls with expectedDocumentVersion and resyncs via updateWorkflow', async () => {
      const updatedValues = { ...TEMPLATE_VALUES, every: 6, unit: 'h' as const };
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(createInstanceState({ documentVersion: 3 }))
        .mockResolvedValueOnce(
          createInstanceState({ templateValues: updatedValues, documentVersion: 4 })
        )
        .mockResolvedValueOnce(
          createInstanceState({ templateValues: updatedValues, documentVersion: 5 })
        );

      const updated = await updateSchedule(getDeps(), request, SCHEDULE_ID, {
        ...BASE_INPUT,
        every: 6,
        unit: 'h',
        enabled: false,
        expectedVersion: 3,
      });

      expect(workflowsClient.managedWorkflows.install).toHaveBeenCalledWith(
        MANAGED_WORKFLOW_OWNER,
        WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID,
        {
          spaceId: SPACE_ID,
          workflowId: SCHEDULE_ID,
          values: updatedValues,
          expectedDocumentVersion: 3,
        }
      );
      expect(workflowsManagement.updateWorkflow).toHaveBeenCalledWith(
        SCHEDULE_ID,
        { enabled: false },
        SPACE_ID,
        request
      );
      expect(updated).toEqual(
        expect.objectContaining({
          id: SCHEDULE_ID,
          every: 6,
          unit: 'h',
          enabled: false,
          version: 5,
        })
      );
    });

    it('throws 409 when expectedVersion does not match the installed documentVersion', async () => {
      managedWorkflows.getInstalledWorkflowState.mockResolvedValue(
        createInstanceState({ documentVersion: 4 })
      );

      await expect(
        updateSchedule(getDeps(), request, SCHEDULE_ID, {
          ...BASE_INPUT,
          expectedVersion: 3,
        })
      ).rejects.toEqual(
        new WebCrawlError(
          'The scheduled crawl was modified concurrently. Refresh and try again',
          409
        )
      );
      expect(workflowsClient.managedWorkflows.install).not.toHaveBeenCalled();
    });

    it('rolls back template values when updateWorkflow fails after install', async () => {
      const updatedValues = { ...TEMPLATE_VALUES, every: 12, unit: 'h' as const };
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(createInstanceState({ documentVersion: 3 }))
        .mockResolvedValueOnce(
          createInstanceState({ templateValues: updatedValues, documentVersion: 4 })
        )
        .mockResolvedValueOnce(
          createInstanceState({ templateValues: updatedValues, documentVersion: 4 })
        )
        .mockResolvedValueOnce(createInstanceState({ documentVersion: 5 }));
      workflowsManagement.updateWorkflow.mockRejectedValue(
        Object.assign(new Error('Forbidden'), { statusCode: 403 })
      );

      await expect(
        updateSchedule(getDeps(), request, SCHEDULE_ID, { ...BASE_INPUT, every: 12, unit: 'h' })
      ).rejects.toEqual(
        new WebCrawlError('You do not have permission to access this scheduled crawl', 403)
      );
      expect(workflowsClient.managedWorkflows.install).toHaveBeenNthCalledWith(
        2,
        MANAGED_WORKFLOW_OWNER,
        WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID,
        {
          spaceId: SPACE_ID,
          workflowId: SCHEDULE_ID,
          values: TEMPLATE_VALUES,
          expectedDocumentVersion: 4,
        }
      );
      expect(workflowsManagement.updateWorkflow).toHaveBeenCalledTimes(1);
    });

    it('reschedules the previous state when updateWorkflow fails after install', async () => {
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(createInstanceState({ documentVersion: 3 }))
        .mockResolvedValueOnce(createInstanceState({ documentVersion: 4 }));
      workflowsManagement.updateWorkflow.mockRejectedValueOnce(new Error('Task Manager is down'));

      await expect(
        updateSchedule(getDeps(), request, SCHEDULE_ID, { ...BASE_INPUT, enabled: false })
      ).rejects.toThrow('Task Manager is down');

      expect(workflowsClient.managedWorkflows.install).toHaveBeenCalledTimes(1);
      expect(workflowsManagement.updateWorkflow).toHaveBeenNthCalledWith(
        2,
        SCHEDULE_ID,
        { enabled: true },
        SPACE_ID,
        request
      );
    });

    it('restores values over the version a failed updateWorkflow left behind', async () => {
      const updatedValues = { ...TEMPLATE_VALUES, every: 1, unit: 'h' as const };
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(createInstanceState({ documentVersion: 3 }))
        .mockResolvedValueOnce(
          createInstanceState({ templateValues: updatedValues, documentVersion: 4 })
        )
        .mockResolvedValueOnce(
          createInstanceState({ templateValues: updatedValues, documentVersion: 5 })
        )
        .mockResolvedValueOnce(createInstanceState({ documentVersion: 6 }));
      workflowsManagement.updateWorkflow.mockRejectedValueOnce(new Error('Task Manager is down'));

      await expect(
        updateSchedule(getDeps(), request, SCHEDULE_ID, {
          ...BASE_INPUT,
          every: 1,
          unit: 'h',
          enabled: false,
        })
      ).rejects.toThrow('Task Manager is down');

      expect(workflowsClient.managedWorkflows.install).toHaveBeenNthCalledWith(
        2,
        MANAGED_WORKFLOW_OWNER,
        WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID,
        expect.objectContaining({ values: TEMPLATE_VALUES, expectedDocumentVersion: 5 })
      );
      expect(workflowsManagement.updateWorkflow).toHaveBeenNthCalledWith(
        2,
        SCHEDULE_ID,
        { enabled: true },
        SPACE_ID,
        request
      );
    });

    it('leaves enablement alone when the previous values could not be restored', async () => {
      const updatedValues = { ...TEMPLATE_VALUES, every: 1, unit: 'h' as const };
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(createInstanceState({ documentVersion: 3 }))
        .mockResolvedValue(
          createInstanceState({ templateValues: updatedValues, documentVersion: 5 })
        );
      workflowsManagement.updateWorkflow.mockRejectedValueOnce(new Error('Task Manager is down'));

      await expect(
        updateSchedule(getDeps(), request, SCHEDULE_ID, {
          ...BASE_INPUT,
          every: 1,
          unit: 'h',
          enabled: false,
        })
      ).rejects.toThrow('Task Manager is down');

      expect(workflowsManagement.updateWorkflow).toHaveBeenCalledTimes(1);
    });

    it('returns 404 when the caller cannot read the schedule target index', async () => {
      mockGetIndexPrivileges.mockResolvedValue({ 'web-crawl-example.com': false });

      await expect(updateSchedule(getDeps(), request, SCHEDULE_ID, BASE_INPUT)).rejects.toEqual(
        new WebCrawlError(`No schedule found with ID ${SCHEDULE_ID}`, 404)
      );
    });

    it('returns 403 when the caller can read but not write the schedule target index', async () => {
      mockGetIndexPrivileges
        .mockResolvedValueOnce({ 'web-crawl-example.com': true })
        .mockResolvedValueOnce({ 'web-crawl-example.com': false });

      await expect(updateSchedule(getDeps(), request, SCHEDULE_ID, BASE_INPUT)).rejects.toEqual(
        new WebCrawlError('Missing the write privilege on web-crawl-example.com', 403)
      );
    });
  });

  describe('setScheduleEnabled', () => {
    it('toggles enablement via workflowsManagement and reports incremented documentVersion', async () => {
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(createInstanceState({ documentVersion: 3 }))
        .mockResolvedValueOnce(createInstanceState({ documentVersion: 4 }));

      await expect(setScheduleEnabled(getDeps(), request, SCHEDULE_ID, false)).resolves.toEqual({
        id: SCHEDULE_ID,
        enabled: false,
        previousVersion: 3,
        version: 4,
      });
      expect(workflowsManagement.updateWorkflow).toHaveBeenCalledWith(
        SCHEDULE_ID,
        { enabled: false },
        SPACE_ID,
        request
      );
    });
  });

  describe('runSchedule', () => {
    it('executes an enabled schedule immediately with manual trigger', async () => {
      await expect(runSchedule(getDeps(), request, SCHEDULE_ID)).resolves.toEqual({
        executionId: 'exec-1',
      });
      expect(workflowsClient.managedWorkflows.execute).toHaveBeenCalledWith(
        MANAGED_WORKFLOW_OWNER,
        WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID,
        {
          spaceId: SPACE_ID,
          workflowId: SCHEDULE_ID,
          triggeredBy: 'manual',
        }
      );
    });

    it('rejects running a disabled schedule with 400', async () => {
      workflowsManagement.getWorkflow.mockResolvedValue({
        id: SCHEDULE_ID,
        enabled: false,
      } as never);

      await expect(runSchedule(getDeps(), request, SCHEDULE_ID)).rejects.toEqual(
        new WebCrawlError('Enable the scheduled crawl before running it', 400)
      );
      expect(workflowsClient.managedWorkflows.execute).not.toHaveBeenCalled();
    });

    it('maps WorkflowDisabledError and WorkflowNotFoundError from execute', async () => {
      workflowsClient.managedWorkflows.execute.mockRejectedValueOnce(
        new WorkflowDisabledError(SCHEDULE_ID)
      );
      await expect(runSchedule(getDeps(), request, SCHEDULE_ID)).rejects.toEqual(
        new WebCrawlError('Enable the scheduled crawl before running it', 400)
      );

      workflowsClient.managedWorkflows.execute.mockRejectedValueOnce(
        new WorkflowNotFoundError(SCHEDULE_ID)
      );
      await expect(runSchedule(getDeps(), request, SCHEDULE_ID)).rejects.toEqual(
        new WebCrawlError('Schedule not found', 404)
      );
    });
  });

  describe('deleteSchedule', () => {
    it('uninstalls the owned schedule via the request-scoped client', async () => {
      await deleteSchedule(getDeps(), request, SCHEDULE_ID);

      expect(workflowsClient.managedWorkflows.uninstall).toHaveBeenCalledWith(
        MANAGED_WORKFLOW_OWNER,
        WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID,
        { spaceId: SPACE_ID, workflowId: SCHEDULE_ID }
      );
    });

    it('throws 503 when Workflows is unavailable', async () => {
      workflowsClient.isWorkflowsAvailable = false;

      await expect(deleteSchedule(getDeps(), request, SCHEDULE_ID)).rejects.toEqual(
        new WebCrawlError('Scheduled crawls require Workflows to be enabled and licensed', 503)
      );
    });
  });
});
