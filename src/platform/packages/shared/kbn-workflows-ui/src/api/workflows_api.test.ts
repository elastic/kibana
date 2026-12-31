/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { httpServiceMock } from '@kbn/core/public/mocks';
import { ExecutionStatus } from '@kbn/workflows';
import { WorkflowApi } from './workflows_api';

const VERSION = '2023-10-31';
const INTERNAL_VERSION = '1';

describe('WorkflowApi', () => {
  let http: ReturnType<typeof httpServiceMock.createStartContract>;
  let api: WorkflowApi;

  beforeEach(() => {
    http = httpServiceMock.createStartContract();
    api = new WorkflowApi(http);
  });

  // ---------------------------------------------------------------------------
  // Workflow CRUD
  // ---------------------------------------------------------------------------

  describe('getWorkflows', () => {
    it('should call GET /api/workflows with query params', async () => {
      const params = { size: 20, page: 1, query: 'test' };
      await api.getWorkflows(params);

      expect(http.get).toHaveBeenCalledWith('/api/workflows', {
        query: params,
        version: VERSION,
      });
    });

    it('should call GET /api/workflows without query params when none provided', async () => {
      await api.getWorkflows();

      expect(http.get).toHaveBeenCalledWith('/api/workflows', {
        query: {},
        version: VERSION,
      });
    });
  });

  describe('getWorkflow', () => {
    it('should call GET /api/workflows/workflow/{id}', async () => {
      await api.getWorkflow('wf-1');

      expect(http.get).toHaveBeenCalledWith('/api/workflows/workflow/wf-1', {
        version: VERSION,
      });
    });

    it('should encode the workflow id', async () => {
      await api.getWorkflow('id/with/slashes');

      expect(http.get).toHaveBeenCalledWith('/api/workflows/workflow/id%2Fwith%2Fslashes', {
        version: VERSION,
      });
    });
  });

  describe('createWorkflow', () => {
    it('should call POST /api/workflows/workflow with body', async () => {
      const params = { name: 'New Workflow', yaml: 'steps: []' };
      await api.createWorkflow(params);

      expect(http.post).toHaveBeenCalledWith('/api/workflows/workflow', {
        body: JSON.stringify(params),
        version: VERSION,
      });
    });
  });

  describe('updateWorkflow', () => {
    it('should call PUT /api/workflows/workflow/{id} with body', async () => {
      const params = { name: 'Updated', enabled: false };
      await api.updateWorkflow('wf-1', params);

      expect(http.put).toHaveBeenCalledWith('/api/workflows/workflow/wf-1', {
        body: JSON.stringify(params),
        version: VERSION,
      });
    });
  });

  describe('deleteWorkflow', () => {
    it('should call DELETE /api/workflows/workflow/{id}', async () => {
      await api.deleteWorkflow('wf-1');

      expect(http.delete).toHaveBeenCalledWith('/api/workflows/workflow/wf-1', {
        version: VERSION,
      });
    });
  });

  // ---------------------------------------------------------------------------
  // Workflow bulk operations
  // ---------------------------------------------------------------------------

  describe('bulkCreateWorkflows', () => {
    it('should call POST /api/workflows with workflows and overwrite', async () => {
      const workflows = [{ id: 'w-1', yaml: 'steps: []' }];
      await api.bulkCreateWorkflows({ workflows, overwrite: true });

      expect(http.post).toHaveBeenCalledWith('/api/workflows', {
        query: { overwrite: true },
        body: JSON.stringify({ workflows }),
        version: VERSION,
      });
    });

    it('should default overwrite to false', async () => {
      const workflows = [{ id: 'w-1', yaml: 'steps: []' }];
      await api.bulkCreateWorkflows({ workflows });

      expect(http.post).toHaveBeenCalledWith('/api/workflows', {
        query: { overwrite: false },
        body: JSON.stringify({ workflows }),
        version: VERSION,
      });
    });
  });

  describe('bulkDeleteWorkflows', () => {
    it('should call DELETE /api/workflows with ids in body', async () => {
      await api.bulkDeleteWorkflows(['wf-1', 'wf-2']);

      expect(http.delete).toHaveBeenCalledWith('/api/workflows', {
        body: JSON.stringify({ ids: ['wf-1', 'wf-2'] }),
        version: VERSION,
      });
    });
  });

  describe('mgetWorkflows', () => {
    it('should call POST /api/workflows/mget with ids', async () => {
      await api.mgetWorkflows({ ids: ['wf-1', 'wf-2'] });

      expect(http.post).toHaveBeenCalledWith('/api/workflows/mget', {
        body: JSON.stringify({ ids: ['wf-1', 'wf-2'] }),
        version: VERSION,
      });
    });
  });

  describe('getTriggerQuotaUsage', () => {
    it('should call POST /internal/workflows/quotas with ids and the abort signal', async () => {
      const { signal } = new AbortController();
      await api.getTriggerQuotaUsage({ ids: ['wf-1', 'wf-2'], signal });

      expect(http.post).toHaveBeenCalledWith('/internal/workflows/quotas', {
        body: JSON.stringify({ ids: ['wf-1', 'wf-2'] }),
        version: INTERNAL_VERSION,
        signal,
      });
    });
  });

  // ---------------------------------------------------------------------------
  // Workflow operations
  // ---------------------------------------------------------------------------

  describe('cloneWorkflow', () => {
    it('should call POST /api/workflows/workflow/{id}/clone', async () => {
      await api.cloneWorkflow('wf-1');

      expect(http.post).toHaveBeenCalledWith('/api/workflows/workflow/wf-1/clone', {
        version: VERSION,
      });
    });
  });

  describe('validateWorkflow', () => {
    it('should call POST /api/workflows/validate with yaml', async () => {
      await api.validateWorkflow({ yaml: 'name: Test\nsteps: []' });

      expect(http.post).toHaveBeenCalledWith('/api/workflows/validate', {
        body: JSON.stringify({ yaml: 'name: Test\nsteps: []' }),
        version: INTERNAL_VERSION,
      });
    });
  });

  describe('exportWorkflows', () => {
    it('should call POST /api/workflows/export with ids', async () => {
      await api.exportWorkflows({ ids: ['wf-1', 'wf-2'] });

      expect(http.post).toHaveBeenCalledWith('/api/workflows/export', {
        body: JSON.stringify({ ids: ['wf-1', 'wf-2'] }),
        version: VERSION,
      });
    });
  });

  describe('getStats', () => {
    it('should call GET /api/workflows/stats', async () => {
      await api.getStats();

      expect(http.get).toHaveBeenCalledWith('/api/workflows/stats', {
        version: VERSION,
      });
    });
  });

  describe('getAggs', () => {
    it('should call GET /api/workflows/aggs with fields', async () => {
      await api.getAggs({ fields: ['tags', 'createdBy'] });

      expect(http.get).toHaveBeenCalledWith('/api/workflows/aggs', {
        query: { fields: ['tags', 'createdBy'] },
        version: VERSION,
      });
    });

    it('should include managed filter when provided', async () => {
      await api.getAggs({ fields: ['tags'], managed: 'all' });

      expect(http.get).toHaveBeenCalledWith('/api/workflows/aggs', {
        query: { fields: ['tags'], managed: 'all' },
        version: VERSION,
      });
    });
  });

  describe('getConnectors', () => {
    it('should call GET /api/workflows/connectors', async () => {
      await api.getConnectors();

      expect(http.get).toHaveBeenCalledWith('/api/workflows/connectors', {
        version: VERSION,
      });
    });
  });

  describe('getSchema', () => {
    it('should call GET /api/workflows/schema with loose param', async () => {
      await api.getSchema({ loose: true });

      expect(http.get).toHaveBeenCalledWith('/api/workflows/schema', {
        query: { loose: true },
        version: VERSION,
      });
    });
  });

  describe('getConfig', () => {
    it('should call GET /internal/workflows/config with version 1', async () => {
      await api.getConfig();

      expect(http.get).toHaveBeenCalledWith('/internal/workflows/config', {
        version: '1',
      });
    });
  });

  describe('getReadableWorkflowIds', () => {
    it('should call GET /internal/workflows/readable_workflow_ids with version 1', async () => {
      await api.getReadableWorkflowIds();

      expect(http.get).toHaveBeenCalledWith('/internal/workflows/readable_workflow_ids', {
        version: '1',
      });
    });
  });

  describe('searchTriggerEvents', () => {
    it('should call POST /internal/workflows/trigger_events/_search with body', async () => {
      const params = {
        kql: 'eventId: "e1"',
        from: '2025-01-01',
        to: '2025-12-31',
        page: 2,
        size: 25,
      };
      await api.searchTriggerEvents(params);

      expect(http.post).toHaveBeenCalledWith('/internal/workflows/trigger_events/_search', {
        body: JSON.stringify(params),
        version: INTERNAL_VERSION,
      });
    });
  });

  describe('getLinkedRules', () => {
    it('should call POST /internal/workflows/_linked_rules with ids', async () => {
      await api.getLinkedRules(['w1', 'w2']);

      expect(http.post).toHaveBeenCalledWith('/internal/workflows/_linked_rules', {
        body: JSON.stringify({ ids: ['w1', 'w2'] }),
        version: INTERNAL_VERSION,
      });
    });
  });

  // ---------------------------------------------------------------------------
  // Execution operations
  // ---------------------------------------------------------------------------

  describe('runWorkflow', () => {
    it('should call POST /api/workflows/workflow/{id}/run', async () => {
      const inputs = { key: 'value' };
      const metadata = { triggerType: 'manual' };
      await api.runWorkflow('wf-1', { inputs, metadata });

      expect(http.post).toHaveBeenCalledWith('/api/workflows/workflow/wf-1/run', {
        body: JSON.stringify({ inputs, metadata }),
        version: VERSION,
      });
    });
  });

  describe('testWorkflow', () => {
    it('should call POST /api/workflows/test', async () => {
      const params = { workflowYaml: 'steps: []', inputs: { key: 'value' } };
      await api.testWorkflow(params);

      expect(http.post).toHaveBeenCalledWith('/api/workflows/test', {
        body: JSON.stringify(params),
        version: VERSION,
      });
    });
  });

  describe('testStep', () => {
    it('should call POST /api/workflows/step/test', async () => {
      const params = {
        stepId: 'step-1',
        workflowYaml: 'steps: []',
        contextOverride: { key: 'value' },
      };
      await api.testStep(params);

      expect(http.post).toHaveBeenCalledWith('/api/workflows/step/test', {
        body: JSON.stringify(params),
        version: VERSION,
      });
    });
  });

  describe('searchExecutions', () => {
    it('should call GET /api/workflows/workflow/executions with structured params', async () => {
      const params = {
        kql: 'status: completed',
        statuses: [ExecutionStatus.COMPLETED],
        sortField: 'startedAt',
        sortOrder: 'desc' as const,
        startedAfter: 'now-15m',
        page: 1,
        size: 25,
        trackTotalHits: true,
      };
      await api.searchExecutions(params);

      expect(http.get).toHaveBeenCalledWith('/api/workflows/workflow/executions', {
        query: params,
        version: VERSION,
      });
    });
  });

  describe('getWorkflowExecutions', () => {
    it('should call GET /api/workflows/workflow/{id}/executions with query', async () => {
      const params = {
        page: 1,
        size: 10,
        startedAfter: 'now-1w',
        startedBefore: 'now',
        finishedAfter: '2026-05-01T00:00:00.000Z',
        finishedBefore: '2026-05-14T00:00:00.000Z',
        sortField: 'finishedAt' as const,
        sortOrder: 'desc' as const,
      };
      await api.getWorkflowExecutions('wf-1', params);

      expect(http.get).toHaveBeenCalledWith('/api/workflows/workflow/wf-1/executions', {
        query: params,
        version: VERSION,
      });
    });
  });

  describe('getWorkflowStepExecutions', () => {
    it('should call GET /api/workflows/workflow/{id}/executions/steps', async () => {
      const params = { stepId: 'step-1', page: 1 };
      await api.getWorkflowStepExecutions('wf-1', params);

      expect(http.get).toHaveBeenCalledWith('/api/workflows/workflow/wf-1/executions/steps', {
        query: params,
        version: VERSION,
      });
    });
  });

  describe('getExecution', () => {
    it('should call GET /api/workflows/executions/{executionId}', async () => {
      const params = { includeInput: true, includeOutput: false };
      await api.getExecution('exec-1', params);

      expect(http.get).toHaveBeenCalledWith('/api/workflows/executions/exec-1', {
        query: params,
        version: VERSION,
      });
    });
  });

  describe('getExecutionSteps', () => {
    it('should call GET /api/workflows/executions/{executionId}/steps', async () => {
      const params = { page: 1, size: 100 };
      await api.getExecutionSteps('exec-1', params);

      expect(http.get).toHaveBeenCalledWith('/api/workflows/executions/exec-1/steps', {
        query: params,
        version: VERSION,
      });
    });
  });

  describe('cancelExecution', () => {
    it('should call POST /api/workflows/executions/{executionId}/cancel', async () => {
      await api.cancelExecution('exec-1');

      expect(http.post).toHaveBeenCalledWith('/api/workflows/executions/exec-1/cancel', {
        version: VERSION,
      });
    });
  });

  describe('cancelAllWorkflowExecutions', () => {
    it('should call POST /api/workflows/workflow/{workflowId}/executions/cancel', async () => {
      await api.cancelAllWorkflowExecutions('wf-1');

      expect(http.post).toHaveBeenCalledWith('/api/workflows/workflow/wf-1/executions/cancel', {
        version: VERSION,
      });
    });
  });

  describe('getStepExecution', () => {
    it('should call GET /api/workflows/executions/{executionId}/step/{stepExecutionId}', async () => {
      await api.getStepExecution('exec-1', 'step-1');

      expect(http.get).toHaveBeenCalledWith('/api/workflows/executions/exec-1/step/step-1', {
        version: VERSION,
      });
    });
  });

  describe('resumeExecution', () => {
    it('should call POST /api/workflows/executions/{executionId}/resume with input', async () => {
      const input = { answer: 'yes' };
      await api.resumeExecution('exec-1', { input });

      expect(http.post).toHaveBeenCalledWith('/api/workflows/executions/exec-1/resume', {
        body: JSON.stringify({ input }),
        version: VERSION,
      });
    });

    it('should include stepExecutionId when provided', async () => {
      await api.resumeExecution('exec-1', { input: { answer: 'yes' }, stepExecutionId: 'step-1' });

      expect(http.post).toHaveBeenCalledWith('/api/workflows/executions/exec-1/resume', {
        body: JSON.stringify({ input: { answer: 'yes' }, stepExecutionId: 'step-1' }),
        version: VERSION,
      });
    });
  });

  describe('getExecutionLogs', () => {
    it('should call GET /api/workflows/executions/{executionId}/logs with query', async () => {
      const params = { stepExecutionId: 'step-1', size: 50, page: 2 };
      await api.getExecutionLogs('exec-1', params);

      expect(http.get).toHaveBeenCalledWith('/api/workflows/executions/exec-1/logs', {
        query: params,
        version: VERSION,
      });
    });

    it('should call GET without query when no params provided', async () => {
      await api.getExecutionLogs('exec-1');

      expect(http.get).toHaveBeenCalledWith('/api/workflows/executions/exec-1/logs', {
        query: undefined,
        version: VERSION,
      });
    });
  });

  describe('getChildrenExecutions', () => {
    it('should call GET /api/workflows/executions/{executionId}/children', async () => {
      await api.getChildrenExecutions('exec-1');

      expect(http.get).toHaveBeenCalledWith('/api/workflows/executions/exec-1/children', {
        version: VERSION,
      });
    });
  });

  // ---------------------------------------------------------------------------
  // Workflow Template library
  // ---------------------------------------------------------------------------

  describe('getCatalog', () => {
    it('should call GET /internal/workflows/library/templates without query params', async () => {
      await api.getCatalog();

      expect(http.get).toHaveBeenCalledWith('/internal/workflows/library/templates', {
        query: {},
        version: INTERNAL_VERSION,
      });
    });

    it('should call GET /internal/workflows/library/templates with filters', async () => {
      const params = { solution: 'security', category: 'enrichment', search: 'ip' };
      await api.getCatalog(params);

      expect(http.get).toHaveBeenCalledWith('/internal/workflows/library/templates', {
        query: params,
        version: INTERNAL_VERSION,
      });
    });
  });

  describe('getTemplate', () => {
    it('should call GET /internal/workflows/library/templates/{slug}', async () => {
      await api.getTemplate('ip-reputation-check');

      expect(http.get).toHaveBeenCalledWith(
        '/internal/workflows/library/templates/ip-reputation-check',
        { version: INTERNAL_VERSION }
      );
    });

    it('should encode the slug', async () => {
      await api.getTemplate('slug/with/slashes');

      expect(http.get).toHaveBeenCalledWith(
        '/internal/workflows/library/templates/slug%2Fwith%2Fslashes',
        { version: INTERNAL_VERSION }
      );
    });
  });

  describe('createWorkflowFromTemplateRemix', () => {
    it('sends sharing and template version in the same write', async () => {
      const access = {
        access_mode: 'private',
        entries: [{ type: 'user', id: 'bob', role: 'viewer' }],
      } as const;
      await api.createWorkflowFromTemplateRemix({
        yaml: 'name: Remixed',
        template: { slug: 'demo', version: '1.0.0' },
        access_control: { ...access, entries: [...access.entries] },
      });
      expect(http.post).toHaveBeenCalledWith('/internal/workflows/library/templates/demo/remix', {
        body: JSON.stringify({ yaml: 'name: Remixed', version: '1.0.0', access_control: access }),
        version: INTERNAL_VERSION,
      });
    });

    it('should call POST /internal/workflows/library/templates/{slug}/remix with the YAML and version', async () => {
      await api.createWorkflowFromTemplateRemix({
        yaml: 'name: Remixed',
        template: { slug: 'ip-reputation-check', version: '1.2.0' },
      });

      expect(http.post).toHaveBeenCalledWith(
        '/internal/workflows/library/templates/ip-reputation-check/remix',
        {
          body: JSON.stringify({ yaml: 'name: Remixed', version: '1.2.0' }),
          version: INTERNAL_VERSION,
        }
      );
    });

    it('should encode the slug', async () => {
      await api.createWorkflowFromTemplateRemix({
        yaml: 'name: Remixed',
        template: { slug: 'slug/with/slashes', version: '1.0.0' },
      });

      expect(http.post).toHaveBeenCalledWith(
        '/internal/workflows/library/templates/slug%2Fwith%2Fslashes/remix',
        expect.anything()
      );
    });
  });

  describe('getLibraryHealth', () => {
    it('should call GET /internal/workflows/library/health', async () => {
      await api.getLibraryHealth();

      expect(http.get).toHaveBeenCalledWith('/internal/workflows/library/health', {
        version: INTERNAL_VERSION,
      });
    });
  });

  describe('restoreWorkflowVersion', () => {
    it('should call POST /internal/workflows/workflow/{id}/history/{eventId}/restore', async () => {
      const signal = new AbortController().signal;
      await api.restoreWorkflowVersion('wf-1', 'evt-previous', { signal });

      expect(http.post).toHaveBeenCalledWith(
        '/internal/workflows/workflow/wf-1/history/evt-previous/restore',
        {
          version: INTERNAL_VERSION,
          signal,
        }
      );
    });

    it('should encode workflow id and event id', async () => {
      await api.restoreWorkflowVersion('id/with/slashes', 'event/with/slashes');

      expect(http.post).toHaveBeenCalledWith(
        '/internal/workflows/workflow/id%2Fwith%2Fslashes/history/event%2Fwith%2Fslashes/restore',
        {
          version: INTERNAL_VERSION,
          signal: undefined,
        }
      );
    });
  });
});
