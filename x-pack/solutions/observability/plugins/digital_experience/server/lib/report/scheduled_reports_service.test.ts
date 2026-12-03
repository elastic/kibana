/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { forbidden } from '@hapi/boom';
import { WorkflowsConnectorFeatureId } from '@kbn/actions-plugin/common';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import { ENVIRONMENT_ALL_VALUE } from '@kbn/apm-types';
import type { KibanaRequest } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import { WorkflowNotFoundError } from '@kbn/workflows/common/errors';
import { DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID } from '@kbn/workflows/managed';
import type {
  ManagedWorkflowInstanceState,
  PluginScopedManagedWorkflowsApi,
} from '@kbn/workflows/server/types';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import type { WorkflowsManagementApi } from '@kbn/workflows-management-plugin/server';
import {
  MAX_SCHEDULED_REPORTS_PER_APPLICATION,
  type ScheduledReportInput,
} from '../../../common/types/scheduled_reports';
import {
  MANAGED_WORKFLOW_OWNER,
  createScheduledReport,
  deleteScheduledReport,
  listEmailConnectors,
  listScheduledReports,
  runScheduledReport,
  setScheduledReportEnabled,
  updateScheduledReport,
  type ScheduledReportsWorkflowsServices,
} from './scheduled_reports_service';

const makeRequest = (spaceId = 'default') => ({ spaceId }) as unknown as KibanaRequest;

const makeInput = (overrides: Partial<ScheduledReportInput> = {}): ScheduledReportInput => ({
  reportType: 'scorecard',
  name: 'Weekly scorecard: shop',
  environment: 'production',
  lookbackDays: 7,
  schedule: {
    frequency: 'WEEKLY',
    weekday: 'MO',
    hour: 9,
    minute: 0,
    timeZone: 'UTC',
  },
  connectorId: 'email-1',
  recipients: ['team@example.com'],
  enabled: true,
  ...overrides,
});

const makeState = (
  workflowId: string,
  overrides: Partial<ManagedWorkflowInstanceState> = {}
): ManagedWorkflowInstanceState => ({
  workflowId,
  spaceId: 'default',
  definitionId: DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID,
  documentVersion: 1,
  templateValues: {
    name: 'Weekly scorecard: shop',
    serviceName: 'shop',
    environment: 'production',
    lookbackDays: 7,
    frequency: 'WEEKLY',
    weekday: 'MO',
    hour: 9,
    minute: 0,
    timeZone: 'UTC',
    connectorId: 'email-1',
    recipients: ['team@example.com'],
  },
  ...overrides,
});

const makeWorkflowForbiddenError = () => {
  const error = new Error('Forbidden by workflow ACL') as Error & { statusCode: number };
  error.statusCode = 403;
  return error;
};

const makeServices = ({
  available = true,
  licenseActive = true,
  canExecuteActions = true,
  emailTypeEnabled = true,
  validateEmailError,
}: {
  available?: boolean;
  licenseActive?: boolean;
  canExecuteActions?: boolean;
  emailTypeEnabled?: boolean;
  validateEmailError?: string;
} = {}) => {
  const managedWorkflows = {
    getInstalledWorkflowState: jest.fn().mockResolvedValue(null),
    listInstalledWorkflowStates: jest.fn().mockResolvedValue([]),
  };
  const requestManagedWorkflows = {
    install: jest.fn().mockResolvedValue(undefined),
    uninstall: jest.fn().mockResolvedValue(undefined),
    execute: jest.fn().mockResolvedValue('exec-1'),
  };
  const workflowsManagement = {
    getWorkflowsByIds: jest.fn().mockResolvedValue([]),
    getWorkflow: jest.fn().mockResolvedValue(null),
    updateWorkflow: jest.fn().mockResolvedValue({ id: 'wf-1', enabled: true, valid: true }),
    getWorkflowExecutions: jest.fn().mockResolvedValue({ results: [], total: 0, page: 1, size: 1 }),
  };
  const workflowsExtensions = {
    getClient: jest.fn().mockResolvedValue({
      isWorkflowsAvailable: available,
      managedWorkflows: requestManagedWorkflows,
    }),
  };
  const actionsClient = {
    listTypes: jest.fn().mockResolvedValue([
      { id: '.email', enabled: emailTypeEnabled },
      { id: '.slack', enabled: true },
    ]),
    getAll: jest.fn().mockResolvedValue([
      {
        id: 'email-1',
        name: 'SMTP Primary',
        actionTypeId: '.email',
        isPreconfigured: false,
      },
      {
        id: 'slack-1',
        name: 'Ops Slack',
        actionTypeId: '.slack',
        isPreconfigured: false,
      },
    ]),
  };
  const ensureAuthorized = jest.fn().mockImplementation(async () => {
    if (!canExecuteActions) {
      throw forbidden('Unauthorized to execute a ".email" action');
    }
  });
  const actions = {
    getActionsClientWithRequest: jest.fn().mockResolvedValue(actionsClient),
    getActionsAuthorizationWithRequest: jest.fn().mockReturnValue({ ensureAuthorized }),
  };
  const licensing = {
    getLicense: jest.fn().mockResolvedValue({ isActive: licenseActive }),
  };
  const validateEmailAddresses = jest.fn().mockReturnValue(validateEmailError);
  const services: ScheduledReportsWorkflowsServices = {
    workflowsExtensions: workflowsExtensions as unknown as WorkflowsExtensionsServerPluginStart,
    workflowsManagement: workflowsManagement as unknown as WorkflowsManagementApi,
    actions: actions as unknown as ActionsPluginStart,
    licensing: licensing as unknown as LicensingPluginStart,
    validateEmailAddresses,
    getManagedWorkflowsClient: jest
      .fn()
      .mockResolvedValue(managedWorkflows as unknown as PluginScopedManagedWorkflowsApi),
  };
  return {
    services,
    managedWorkflows,
    requestManagedWorkflows,
    workflowsManagement,
    workflowsExtensions,
    actions,
    actionsClient,
    ensureAuthorized,
    licensing,
    validateEmailAddresses,
  };
};

describe('scheduled_reports_service', () => {
  const logger = loggingSystemMock.create().get();

  describe('listEmailConnectors', () => {
    it('returns unavailable when Workflows is disabled or unlicensed', async () => {
      const { services } = makeServices({ available: false });
      await expect(listEmailConnectors({ services, request: makeRequest() })).resolves.toEqual({
        available: false,
        emailEnabled: false,
        emailConnectors: [],
      });
    });

    it('returns unavailable when the license is expired', async () => {
      const { services } = makeServices({ licenseActive: false });
      await expect(listEmailConnectors({ services, request: makeRequest() })).resolves.toEqual({
        available: false,
        emailEnabled: false,
        emailConnectors: [],
      });
    });

    it('lists email connector instances via the request-scoped Actions client', async () => {
      const { services, actions, actionsClient } = makeServices();
      const request = makeRequest('marketing');
      await expect(listEmailConnectors({ services, request })).resolves.toEqual({
        available: true,
        emailEnabled: true,
        emailConnectors: [{ id: 'email-1', name: 'SMTP Primary', isPreconfigured: false }],
      });
      expect(actions.getActionsClientWithRequest).toHaveBeenCalledWith(request);
      expect(actionsClient.listTypes).toHaveBeenCalledWith({
        featureId: WorkflowsConnectorFeatureId,
        includeSystemActionTypes: false,
      });
      expect(actionsClient.getAll).toHaveBeenCalledWith({ includeSystemActions: false });
    });

    it('returns emailEnabled false and no connectors when the .email connector type is disabled', async () => {
      const { services } = makeServices({ emailTypeEnabled: false });
      await expect(listEmailConnectors({ services, request: makeRequest() })).resolves.toEqual({
        available: true,
        emailEnabled: false,
        emailConnectors: [],
      });
    });

    it('propagates 403 when the caller lacks Actions read privileges', async () => {
      const { services, actionsClient } = makeServices();
      actionsClient.getAll.mockRejectedValueOnce(forbidden('Unauthorized to get actions'));

      await expect(listEmailConnectors({ services, request: makeRequest() })).rejects.toMatchObject(
        { output: { statusCode: 403 } }
      );
    });
  });

  describe('listScheduledReports', () => {
    it('returns unavailable when Workflows is missing', async () => {
      const services: ScheduledReportsWorkflowsServices = {
        workflowsExtensions: undefined,
        workflowsManagement: undefined,
        actions: undefined,
        licensing: undefined,
        validateEmailAddresses: undefined,
        getManagedWorkflowsClient: jest.fn(),
      };
      await expect(
        listScheduledReports({ services, request: makeRequest(), serviceName: 'shop', logger })
      ).resolves.toEqual({ available: false, reports: [] });
    });

    it('filters to the caller space and application and enriches status, connector, and last run without raw error text', async () => {
      const { services, managedWorkflows, workflowsManagement } = makeServices();
      const id1 = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-1`;
      const id2 = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-2`;
      managedWorkflows.listInstalledWorkflowStates.mockResolvedValue([
        makeState(id1),
        makeState(id2, { spaceId: 'other-space' }),
        makeState(`${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-3`, {
          templateValues: { ...makeState(id1).templateValues, serviceName: 'other-app' },
        }),
      ]);
      workflowsManagement.getWorkflowsByIds.mockResolvedValue([
        { id: id1, enabled: true, lastUpdatedAt: '2026-11-20T09:00:00.000Z' },
      ]);
      workflowsManagement.getWorkflowExecutions.mockResolvedValue({
        results: [
          {
            status: 'failed',
            startedAt: '2026-11-23T09:00:00.000Z',
            error: { message: 'action [indices:data/read/search] unauthorized for user [alice]' },
          },
        ],
        total: 1,
        page: 1,
        size: 1,
      });

      const result = await listScheduledReports({
        services,
        request: makeRequest('default'),
        serviceName: 'shop',
        logger,
      });

      expect(result).toEqual({
        available: true,
        reports: [
          {
            id: id1,
            reportType: 'scorecard',
            serviceName: 'shop',
            name: 'Weekly scorecard: shop',
            environment: 'production',
            lookbackDays: 7,
            schedule: {
              frequency: 'WEEKLY',
              weekday: 'MO',
              hour: 9,
              minute: 0,
              timeZone: 'UTC',
            },
            connectorId: 'email-1',
            version: 1,
            connectorName: 'SMTP Primary',
            recipients: ['team@example.com'],
            enabled: true,
            lastRun: { status: 'failed', startedAt: '2026-11-23T09:00:00.000Z' },
          },
        ],
      });
    });

    it('omits connectorName without failing when caller lacks Actions read access', async () => {
      const { services, managedWorkflows, workflowsManagement, actionsClient } = makeServices();
      const id = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-1`;
      managedWorkflows.listInstalledWorkflowStates.mockResolvedValue([makeState(id)]);
      workflowsManagement.getWorkflowsByIds.mockResolvedValue([
        { id, enabled: true, lastUpdatedAt: '2026-11-20T09:00:00.000Z' },
      ]);
      actionsClient.getAll.mockRejectedValueOnce(forbidden('Unauthorized to get actions'));

      const result = await listScheduledReports({
        services,
        request: makeRequest(),
        serviceName: 'shop',
        logger,
      });

      expect(result.reports).toHaveLength(1);
      expect(result.reports[0].connectorName).toBeUndefined();
    });

    it('skips execution lookups for hidden workflows and bounds concurrency', async () => {
      const { services, managedWorkflows, workflowsManagement } = makeServices();
      const visibleIds = Array.from(
        { length: 8 },
        (_, idx) => `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-${idx}`
      );
      const hiddenId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-hidden`;
      managedWorkflows.listInstalledWorkflowStates.mockResolvedValue([
        ...visibleIds.map((id) => makeState(id)),
        makeState(hiddenId),
      ]);
      workflowsManagement.getWorkflowsByIds.mockResolvedValue(
        visibleIds.map((id) => ({ id, enabled: true, lastUpdatedAt: '2026-11-20T09:00:00.000Z' }))
      );

      let inFlight = 0;
      let maxInFlight = 0;
      const queriedIds: string[] = [];
      workflowsManagement.getWorkflowExecutions.mockImplementation(
        async ({ workflowId }: { workflowId: string }) => {
          queriedIds.push(workflowId);
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await Promise.resolve();
          inFlight -= 1;
          return { results: [], total: 0, page: 1, size: 1 };
        }
      );

      const result = await listScheduledReports({
        services,
        request: makeRequest(),
        serviceName: 'shop',
        logger,
      });

      expect(result.reports).toHaveLength(8);
      expect(queriedIds).not.toContain(hiddenId);
      expect(maxInFlight).toBeLessThanOrEqual(5);
    });

    it('still lists reports when execution history lookup fails', async () => {
      const { services, managedWorkflows, workflowsManagement } = makeServices();
      const id = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-1`;
      managedWorkflows.listInstalledWorkflowStates.mockResolvedValue([makeState(id)]);
      workflowsManagement.getWorkflowsByIds.mockResolvedValue([
        { id, enabled: false, lastUpdatedAt: '2026-11-20T09:00:00.000Z' },
      ]);
      workflowsManagement.getWorkflowExecutions.mockRejectedValue(new Error('index_not_found'));

      const result = await listScheduledReports({
        services,
        request: makeRequest(),
        serviceName: 'shop',
        logger,
      });

      expect(result.reports).toHaveLength(1);
      expect(result.reports[0].lastRun).toBeUndefined();
    });

    it('maps workflow 403 errors from getWorkflowsByIds to 403', async () => {
      const { services, managedWorkflows, workflowsManagement } = makeServices();
      const id = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-1`;
      managedWorkflows.listInstalledWorkflowStates.mockResolvedValue([makeState(id)]);
      workflowsManagement.getWorkflowsByIds.mockRejectedValueOnce(makeWorkflowForbiddenError());

      await expect(
        listScheduledReports({ services, request: makeRequest(), serviceName: 'shop', logger })
      ).rejects.toMatchObject({ output: { statusCode: 403 } });
    });
  });

  describe('createScheduledReport', () => {
    it('installs via the request-scoped managed workflows client and syncs enablement', async () => {
      const {
        services,
        managedWorkflows,
        requestManagedWorkflows,
        workflowsManagement,
        ensureAuthorized,
        validateEmailAddresses,
      } = makeServices();
      managedWorkflows.getInstalledWorkflowState.mockImplementation(async (workflowId: string) =>
        makeState(workflowId)
      );
      const request = makeRequest('ops');

      const created = await createScheduledReport({
        services,
        request,
        serviceName: 'shop',
        input: makeInput({
          environment: ENVIRONMENT_ALL_VALUE,
          recipients: ['a@example.com', 'a@example.com', ' b@example.com '],
        }),
        logger,
      });

      expect(ensureAuthorized).toHaveBeenCalledWith({
        operation: 'execute',
        actionTypeId: '.email',
      });
      expect(validateEmailAddresses).toHaveBeenCalledWith(['a@example.com', 'b@example.com']);
      expect(created.id.startsWith(`${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-`)).toBe(
        true
      );
      expect(created.reportType).toBe('scorecard');
      expect(created.environment).toBeUndefined();
      expect(created.connectorName).toBe('SMTP Primary');
      expect(created.recipients).toEqual(['a@example.com', 'b@example.com']);
      expect(requestManagedWorkflows.install).toHaveBeenCalledWith(
        MANAGED_WORKFLOW_OWNER,
        DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID,
        expect.objectContaining({
          spaceId: 'ops',
          workflowId: created.id,
          values: expect.objectContaining({
            serviceName: 'shop',
            connectorId: 'email-1',
            recipients: ['a@example.com', 'b@example.com'],
          }),
        })
      );
      expect(requestManagedWorkflows.install.mock.calls[0][2].values.environment).toBeUndefined();
      expect(workflowsManagement.updateWorkflow).toHaveBeenCalledWith(
        created.id,
        { enabled: true },
        'ops',
        request
      );
    });

    it('rejects callers lacking connector execute privileges with 403', async () => {
      const { services, requestManagedWorkflows } = makeServices({ canExecuteActions: false });
      await expect(
        createScheduledReport({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          input: makeInput(),
          logger,
        })
      ).rejects.toMatchObject({ output: { statusCode: 403 } });
      expect(requestManagedWorkflows.install).not.toHaveBeenCalled();
    });

    it('rejects recipients blocked by Actions email allowlists with 400', async () => {
      const { services, requestManagedWorkflows } = makeServices({
        validateEmailError: 'Email address not allowed: blocked@other.com',
      });
      await expect(
        createScheduledReport({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          input: makeInput({ recipients: ['blocked@other.com'] }),
          logger,
        })
      ).rejects.toMatchObject({
        output: { statusCode: 400 },
        message: 'Email address not allowed: blocked@other.com',
      });
      expect(requestManagedWorkflows.install).not.toHaveBeenCalled();
    });

    it('rejects creating more than MAX_SCHEDULED_REPORTS_PER_APPLICATION schedules for an app', async () => {
      const { services, managedWorkflows, requestManagedWorkflows } = makeServices();
      managedWorkflows.listInstalledWorkflowStates.mockResolvedValue(
        Array.from({ length: MAX_SCHEDULED_REPORTS_PER_APPLICATION }, (_, index) =>
          makeState(`${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-${index}`)
        )
      );

      await expect(
        createScheduledReport({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          input: makeInput(),
          logger,
        })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(requestManagedWorkflows.install).not.toHaveBeenCalled();
    });

    it('rejects unknown email connectors with 400', async () => {
      const { services } = makeServices();
      await expect(
        createScheduledReport({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          input: makeInput({ connectorId: 'missing' }),
          logger,
        })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
    });

    it('rejects creating a report when the .email connector type is disabled', async () => {
      const { services, requestManagedWorkflows } = makeServices({ emailTypeEnabled: false });
      await expect(
        createScheduledReport({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          input: makeInput(),
          logger,
        })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(requestManagedWorkflows.install).not.toHaveBeenCalled();
    });

    it('returns 503 when the license is expired', async () => {
      const { services } = makeServices({ licenseActive: false });
      await expect(
        createScheduledReport({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          input: makeInput(),
          logger,
        })
      ).rejects.toMatchObject({ output: { statusCode: 503 } });
    });

    it('returns 503 when install does not persist the workflow', async () => {
      const { services, managedWorkflows } = makeServices();
      managedWorkflows.getInstalledWorkflowState.mockResolvedValue(null);

      await expect(
        createScheduledReport({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          input: makeInput(),
          logger,
        })
      ).rejects.toMatchObject({ output: { statusCode: 503 } });
    });

    it('uninstalls via request-scoped client when scheduling fails or the workflow is invalid', async () => {
      const { services, managedWorkflows, requestManagedWorkflows, workflowsManagement } =
        makeServices();
      managedWorkflows.getInstalledWorkflowState.mockImplementation(async (workflowId: string) =>
        makeState(workflowId)
      );
      workflowsManagement.updateWorkflow.mockResolvedValueOnce({
        id: 'wf-1',
        enabled: true,
        valid: false,
      });

      await expect(
        createScheduledReport({
          services,
          request: makeRequest('ops'),
          serviceName: 'shop',
          input: makeInput(),
          logger,
        })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });

      const createdId = requestManagedWorkflows.install.mock.calls[0][2].workflowId;
      expect(requestManagedWorkflows.uninstall).toHaveBeenCalledWith(
        MANAGED_WORKFLOW_OWNER,
        DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID,
        { spaceId: 'ops', workflowId: createdId }
      );
    });

    it('still succeeds if the post-write version read fails after committing', async () => {
      const { services, managedWorkflows } = makeServices();
      managedWorkflows.getInstalledWorkflowState
        .mockImplementationOnce(async (workflowId: string) =>
          makeState(workflowId, { documentVersion: 2 })
        )
        .mockRejectedValueOnce(new Error('transient read error'));

      const created = await createScheduledReport({
        services,
        request: makeRequest(),
        serviceName: 'shop',
        input: makeInput(),
        logger,
      });

      expect(created.version).toBe(2);
      expect(logger.debug).toHaveBeenCalled();
    });

    it('persists and returns filters and kuery when provided', async () => {
      const { services, managedWorkflows, requestManagedWorkflows } = makeServices();
      const filters =
        '!((meta:(alias:!n,disabled:!f,key:device,negate:!f,params:(query:Mobile),type:phrase)))';
      managedWorkflows.getInstalledWorkflowState.mockImplementation(async (workflowId: string) =>
        makeState(workflowId, {
          templateValues: {
            ...makeState(workflowId).templateValues,
            filters,
            kuery: 'user_agent.name : "Chrome"',
          },
        })
      );

      const created = await createScheduledReport({
        services,
        request: makeRequest(),
        serviceName: 'shop',
        input: makeInput({ filters, kuery: '  user_agent.name : "Chrome"  ' }),
        logger,
      });

      expect(requestManagedWorkflows.install).toHaveBeenCalledWith(
        MANAGED_WORKFLOW_OWNER,
        DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID,
        expect.objectContaining({
          values: expect.objectContaining({
            filters,
            kuery: 'user_agent.name : "Chrome"',
          }),
        })
      );
      expect(created.filters).toBe(filters);
      expect(created.kuery).toBe('user_agent.name : "Chrome"');
    });
  });

  describe('updateScheduledReport', () => {
    it('conditionally updates via request-scoped client, verifies persistence, and resyncs Task Manager', async () => {
      const { services, managedWorkflows, requestManagedWorkflows, workflowsManagement } =
        makeServices();
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      const updatedValues = {
        name: 'Daily shop scorecard',
        serviceName: 'shop',
        environment: 'production',
        lookbackDays: 7,
        frequency: 'DAILY',
        hour: 8,
        minute: 30,
        timeZone: 'America/New_York',
        connectorId: 'email-1',
        recipients: ['team@example.com'],
      };
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(makeState(scheduleId, { documentVersion: 3 }))
        .mockResolvedValueOnce(
          makeState(scheduleId, { documentVersion: 4, templateValues: updatedValues })
        );
      const request = makeRequest();

      const updated = await updateScheduledReport({
        services,
        request,
        serviceName: 'shop',
        scheduleId,
        input: makeInput({
          name: 'Daily shop scorecard',
          schedule: { frequency: 'DAILY', hour: 8, minute: 30, timeZone: 'America/New_York' },
        }),
        logger,
      });

      expect(updated.id).toBe(scheduleId);
      expect(updated.reportType).toBe('scorecard');
      expect(updated.name).toBe('Daily shop scorecard');
      expect(requestManagedWorkflows.install).toHaveBeenCalledWith(
        MANAGED_WORKFLOW_OWNER,
        DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID,
        expect.objectContaining({
          workflowId: scheduleId,
          spaceId: 'default',
          expectedDocumentVersion: 3,
        })
      );
      expect(workflowsManagement.updateWorkflow).toHaveBeenCalledWith(
        scheduleId,
        { enabled: true },
        'default',
        request
      );
    });

    it('rejects stale edits with 409 when expectedVersion does not match the stored documentVersion', async () => {
      const { services, managedWorkflows, requestManagedWorkflows, workflowsManagement } =
        makeServices();
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      managedWorkflows.getInstalledWorkflowState.mockResolvedValueOnce(
        makeState(scheduleId, { documentVersion: 4 })
      );

      await expect(
        updateScheduledReport({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          scheduleId,
          input: { ...makeInput(), expectedVersion: 3 },
          logger,
        })
      ).rejects.toMatchObject({ output: { statusCode: 409 } });
      expect(requestManagedWorkflows.install).not.toHaveBeenCalled();
      expect(workflowsManagement.updateWorkflow).not.toHaveBeenCalled();
    });

    it('rejects recipients blocked by Actions email allowlists with 400', async () => {
      const { services, managedWorkflows, requestManagedWorkflows } = makeServices({
        validateEmailError: 'Email address not allowed: blocked@other.com',
      });
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      managedWorkflows.getInstalledWorkflowState.mockResolvedValue(makeState(scheduleId));

      await expect(
        updateScheduledReport({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          scheduleId,
          input: makeInput({ recipients: ['blocked@other.com'] }),
          logger,
        })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(requestManagedWorkflows.install).not.toHaveBeenCalled();
    });

    it('succeeds on unchanged template values when only enabled is toggled', async () => {
      const { services, managedWorkflows, workflowsManagement } = makeServices();
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      const initialState = makeState(scheduleId, { documentVersion: 2 });
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(initialState)
        .mockResolvedValueOnce(initialState);

      const updated = await updateScheduledReport({
        services,
        request: makeRequest(),
        serviceName: 'shop',
        scheduleId,
        input: makeInput({ enabled: false }),
        logger,
      });

      expect(updated.enabled).toBe(false);
      expect(workflowsManagement.updateWorkflow).toHaveBeenCalledWith(
        scheduleId,
        { enabled: false },
        'default',
        expect.anything()
      );
    });

    it('returns 404 without resurrecting when the schedule is deleted concurrently', async () => {
      const { services, managedWorkflows, workflowsManagement } = makeServices();
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(makeState(scheduleId, { documentVersion: 2 }))
        .mockResolvedValueOnce(null);

      await expect(
        updateScheduledReport({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          scheduleId,
          input: makeInput({ name: 'Renamed' }),
          logger,
        })
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
      expect(workflowsManagement.updateWorkflow).not.toHaveBeenCalled();
    });

    it('returns 409 when the schedule was modified concurrently before install', async () => {
      const { services, managedWorkflows, workflowsManagement } = makeServices();
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(makeState(scheduleId, { documentVersion: 2 }))
        .mockResolvedValueOnce(
          makeState(scheduleId, {
            documentVersion: 3,
            templateValues: { ...makeState(scheduleId).templateValues, name: 'Concurrent edit' },
          })
        );

      await expect(
        updateScheduledReport({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          scheduleId,
          input: makeInput({ name: 'My edit' }),
          logger,
        })
      ).rejects.toMatchObject({ output: { statusCode: 409 } });
      expect(workflowsManagement.updateWorkflow).not.toHaveBeenCalled();
    });

    it('returns 503 when install silently skips during unavailability', async () => {
      const { services, managedWorkflows, workflowsManagement } = makeServices();
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      const initialState = makeState(scheduleId, { documentVersion: 2 });
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(initialState)
        .mockResolvedValueOnce(initialState);

      await expect(
        updateScheduledReport({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          scheduleId,
          input: makeInput({ name: 'New name' }),
          logger,
        })
      ).rejects.toMatchObject({ output: { statusCode: 503 } });
      expect(workflowsManagement.updateWorkflow).not.toHaveBeenCalled();
    });

    it('restores the previous template values if updateWorkflow fails after install', async () => {
      const { services, managedWorkflows, requestManagedWorkflows, workflowsManagement } =
        makeServices();
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      const originalState = makeState(scheduleId, { documentVersion: 2 });
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(originalState)
        .mockResolvedValueOnce(
          makeState(scheduleId, {
            documentVersion: 3,
            templateValues: { ...originalState.templateValues, name: 'Updated name' },
          })
        );
      workflowsManagement.updateWorkflow.mockResolvedValueOnce({
        id: scheduleId,
        enabled: true,
        valid: false,
      });

      await expect(
        updateScheduledReport({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          scheduleId,
          input: makeInput({ name: 'Updated name' }),
          logger,
        })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });

      expect(requestManagedWorkflows.install).toHaveBeenCalledTimes(2);
      expect(requestManagedWorkflows.install).toHaveBeenNthCalledWith(
        2,
        MANAGED_WORKFLOW_OWNER,
        DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID,
        expect.objectContaining({
          spaceId: 'default',
          workflowId: scheduleId,
          values: expect.objectContaining({ name: 'Weekly scorecard: shop' }),
          expectedDocumentVersion: 3,
        })
      );
    });

    it('returns 404 when the schedule belongs to another application', async () => {
      const { services, managedWorkflows } = makeServices();
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      managedWorkflows.getInstalledWorkflowState.mockResolvedValue(
        makeState(scheduleId, {
          templateValues: { ...makeState(scheduleId).templateValues, serviceName: 'other' },
        })
      );

      await expect(
        updateScheduledReport({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          scheduleId,
          input: makeInput(),
          logger,
        })
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
    });

    it('rejects changing reportType on an existing schedule with 400', async () => {
      const { services, managedWorkflows } = makeServices();
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      managedWorkflows.getInstalledWorkflowState.mockResolvedValue(makeState(scheduleId));

      await expect(
        updateScheduledReport({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          scheduleId,
          input: makeInput({
            reportType: 'other' as ScheduledReportInput['reportType'],
          }),
          logger,
        })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
    });
  });

  describe('setScheduledReportEnabled', () => {
    it('toggles enablement on an owned schedule and returns previous and latest versions', async () => {
      const { services, managedWorkflows, workflowsManagement } = makeServices();
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(makeState(scheduleId, { documentVersion: 2 }))
        .mockResolvedValueOnce(makeState(scheduleId, { documentVersion: 3 }));
      const request = makeRequest();

      await expect(
        setScheduledReportEnabled({
          services,
          request,
          serviceName: 'shop',
          scheduleId,
          enabled: false,
        })
      ).resolves.toEqual({ id: scheduleId, enabled: false, previousVersion: 2, version: 3 });
      expect(workflowsManagement.updateWorkflow).toHaveBeenCalledWith(
        scheduleId,
        { enabled: false },
        'default',
        request
      );
    });

    it('omits version metadata if the post-toggle version read fails', async () => {
      const { services, managedWorkflows } = makeServices();
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(makeState(scheduleId, { documentVersion: 2 }))
        .mockRejectedValueOnce(new Error('transient read error'));

      await expect(
        setScheduledReportEnabled({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          scheduleId,
          enabled: false,
        })
      ).resolves.toEqual({ id: scheduleId, enabled: false });
    });

    it('omits version metadata when a concurrent write lands during the toggle', async () => {
      const { services, managedWorkflows } = makeServices();
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(makeState(scheduleId, { documentVersion: 2 }))
        .mockResolvedValueOnce(makeState(scheduleId, { documentVersion: 4 }));

      await expect(
        setScheduledReportEnabled({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          scheduleId,
          enabled: false,
        })
      ).resolves.toEqual({ id: scheduleId, enabled: false });
    });

    it('requires connector execute privileges when enabling, but allows disabling', async () => {
      const { services, managedWorkflows, workflowsManagement } = makeServices({
        canExecuteActions: false,
      });
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      managedWorkflows.getInstalledWorkflowState
        .mockResolvedValueOnce(makeState(scheduleId, { documentVersion: 1 }))
        .mockResolvedValueOnce(makeState(scheduleId, { documentVersion: 1 }))
        .mockResolvedValueOnce(makeState(scheduleId, { documentVersion: 2 }));

      await expect(
        setScheduledReportEnabled({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          scheduleId,
          enabled: true,
        })
      ).rejects.toMatchObject({ output: { statusCode: 403 } });
      expect(workflowsManagement.updateWorkflow).not.toHaveBeenCalled();

      await expect(
        setScheduledReportEnabled({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          scheduleId,
          enabled: false,
        })
      ).resolves.toEqual({ id: scheduleId, enabled: false, previousVersion: 1, version: 2 });
    });

    it('maps WorkflowNotFoundError and WorkflowForbiddenError from updateWorkflow', async () => {
      const { services, managedWorkflows, workflowsManagement } = makeServices();
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      managedWorkflows.getInstalledWorkflowState.mockResolvedValue(makeState(scheduleId));
      workflowsManagement.updateWorkflow.mockRejectedValueOnce(
        new WorkflowNotFoundError(scheduleId)
      );

      await expect(
        setScheduledReportEnabled({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          scheduleId,
          enabled: false,
        })
      ).rejects.toMatchObject({ output: { statusCode: 404 } });

      workflowsManagement.updateWorkflow.mockRejectedValueOnce(makeWorkflowForbiddenError());
      await expect(
        setScheduledReportEnabled({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          scheduleId,
          enabled: false,
        })
      ).rejects.toMatchObject({ output: { statusCode: 403 } });
    });
  });

  describe('runScheduledReport', () => {
    it('executes an enabled owned schedule via the request-scoped client', async () => {
      const { services, managedWorkflows, requestManagedWorkflows, workflowsManagement } =
        makeServices();
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      managedWorkflows.getInstalledWorkflowState.mockResolvedValue(makeState(scheduleId));
      workflowsManagement.getWorkflow.mockResolvedValue({ id: scheduleId, enabled: true });
      const request = makeRequest();

      await expect(
        runScheduledReport({ services, request, serviceName: 'shop', scheduleId })
      ).resolves.toEqual({ executionId: 'exec-1' });
      expect(requestManagedWorkflows.execute).toHaveBeenCalledWith(
        MANAGED_WORKFLOW_OWNER,
        DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID,
        { spaceId: 'default', workflowId: scheduleId, triggeredBy: 'manual' }
      );
    });

    it('rejects running when caller lacks connector execute privileges with 403', async () => {
      const { services, managedWorkflows, requestManagedWorkflows, workflowsManagement } =
        makeServices({
          canExecuteActions: false,
        });
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      managedWorkflows.getInstalledWorkflowState.mockResolvedValue(makeState(scheduleId));
      workflowsManagement.getWorkflow.mockResolvedValue({ id: scheduleId, enabled: true });

      await expect(
        runScheduledReport({ services, request: makeRequest(), serviceName: 'shop', scheduleId })
      ).rejects.toMatchObject({ output: { statusCode: 403 } });
      expect(requestManagedWorkflows.execute).not.toHaveBeenCalled();
    });

    it('rejects running a disabled schedule with 400', async () => {
      const { services, managedWorkflows, requestManagedWorkflows, workflowsManagement } =
        makeServices();
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      managedWorkflows.getInstalledWorkflowState.mockResolvedValue(makeState(scheduleId));
      workflowsManagement.getWorkflow.mockResolvedValue({ id: scheduleId, enabled: false });

      await expect(
        runScheduledReport({ services, request: makeRequest(), serviceName: 'shop', scheduleId })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(requestManagedWorkflows.execute).not.toHaveBeenCalled();
    });
  });

  describe('deleteScheduledReport', () => {
    it('uninstalls an owned schedule via the request-scoped client', async () => {
      const { services, managedWorkflows, requestManagedWorkflows } = makeServices();
      const scheduleId = `${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-abc`;
      managedWorkflows.getInstalledWorkflowState.mockResolvedValue(makeState(scheduleId));

      await expect(
        deleteScheduledReport({
          services,
          request: makeRequest(),
          serviceName: 'shop',
          scheduleId,
        })
      ).resolves.toEqual({ deleted: true });
      expect(requestManagedWorkflows.uninstall).toHaveBeenCalledWith(
        MANAGED_WORKFLOW_OWNER,
        DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID,
        { spaceId: 'default', workflowId: scheduleId }
      );
    });
  });
});
