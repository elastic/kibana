/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import type { KibanaRequest } from '@kbn/core/server';
import { registerWorkflowYamlAttachment } from './workflow_yaml_attachment';
import { platformCoreTools } from '@kbn/agent-builder-common/tools';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import { WORKFLOW_YAML_ATTACHMENT_TYPE } from '@kbn/workflows/common/constants';
import { workflowTools } from '../../common/constants';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import { WorkflowsManagementApiActions } from '@kbn/workflows';

type WorkflowsManagementApi = WorkflowsServerPluginSetup['management'];

interface WorkflowYamlAttachmentData {
  yaml: string;
  workflowId?: string;
  name?: string;
}

interface RegisteredAttachmentType {
  id: string;
  isReadonly: boolean;
  validate: (input: unknown) => { valid: true; data: unknown } | { valid: false; error: string };
  validateOrigin: (
    input: unknown
  ) => { valid: true; data: unknown } | { valid: false; error: string };
  resolve: (
    origin: string,
    context: { spaceId: string; request: KibanaRequest }
  ) => Promise<{ yaml: string; workflowId: string; name: string } | undefined>;
  isStale: (
    attachment: VersionedAttachment<
      typeof WORKFLOW_YAML_ATTACHMENT_TYPE,
      WorkflowYamlAttachmentData
    >,
    context: { spaceId: string; request: KibanaRequest }
  ) => Promise<boolean>;
  format: (
    attachment: {
      data: {
        yaml: string;
        clientDiagnostics?: Array<{ severity: string; message: string; source: string }>;
        readOnlyReason?: string;
      };
    },
    context: { spaceId: string; request: unknown }
  ) => {
    getRepresentation: () => Promise<{ type: 'text'; value: string }>;
  };
  getTools: () => string[];
  getAgentDescription: () => string;
}

const registerAndCapture = (
  api: Partial<WorkflowsManagementApi> = {},
  security?: SecurityPluginStart
) => {
  let registeredType: RegisteredAttachmentType | undefined;
  const mockAgentBuilder = {
    attachments: {
      registerType: jest.fn((type: unknown) => {
        registeredType = type as RegisteredAttachmentType;
      }),
    },
  } as unknown as AgentBuilderPluginSetup;

  registerWorkflowYamlAttachment(mockAgentBuilder, api as WorkflowsManagementApi, () => security);
  return registeredType!;
};

const createWorkflowAttachment = (
  yaml: string,
  overrides: Partial<
    VersionedAttachment<typeof WORKFLOW_YAML_ATTACHMENT_TYPE, WorkflowYamlAttachmentData>
  > = {}
): VersionedAttachment<typeof WORKFLOW_YAML_ATTACHMENT_TYPE, WorkflowYamlAttachmentData> => ({
  id: 'attachment-1',
  type: WORKFLOW_YAML_ATTACHMENT_TYPE,
  origin: 'workflow-1',
  origin_snapshot_at: '2025-01-01T00:00:00.000Z',
  versions: [
    {
      version: 1,
      data: { yaml },
      created_at: '2025-01-01T00:00:00.000Z',
      content_hash: 'hash',
    },
  ],
  current_version: 1,
  ...overrides,
});

describe('workflow_yaml_attachment', () => {
  describe('authorization', () => {
    it.each([true, false])('checks read access before resolving (allowed=%s)', async (allowed) => {
      const atSpace = jest.fn().mockResolvedValue({ hasAllRequested: allowed });
      const security = {
        authz: {
          actions: { api: { get: (action: string) => `api:${action}` } },
          checkPrivilegesWithRequest: jest.fn().mockReturnValue({ atSpace }),
        },
      } as unknown as SecurityPluginStart;
      const workflow = { id: 'workflow-1', yaml: 'name: Workflow', name: 'Workflow' };
      const getWorkflow = jest.fn().mockResolvedValue(workflow);
      const type = registerAndCapture({ getWorkflow }, security);
      const request = httpServerMock.createKibanaRequest();

      const result = await type.resolve('workflow-1', { spaceId: 'another-space', request });

      expect(security.authz.checkPrivilegesWithRequest).toHaveBeenCalledWith(request);
      expect(atSpace).toHaveBeenCalledWith('another-space', {
        kibana: [`api:${WorkflowsManagementApiActions.read}`],
      });
      if (allowed) {
        expect(result).toEqual({
          yaml: workflow.yaml,
          workflowId: workflow.id,
          name: workflow.name,
        });
        expect(getWorkflow).toHaveBeenCalledWith('workflow-1', 'another-space', request);
      } else {
        expect(result).toBeUndefined();
        expect(getWorkflow).not.toHaveBeenCalled();
      }
    });

    describe('managed workflows', () => {
      const managedWorkflow = {
        id: 'workflow-1',
        yaml: 'name: Managed',
        name: 'Managed',
        managed: true,
        lastUpdatedAt: '2025-02-01T00:00:00.000Z',
      };
      const createSecurity = (canReadManaged: boolean) =>
        ({
          authz: {
            actions: { api: { get: (action: string) => `api:${action}` } },
            checkPrivilegesWithRequest: () => ({
              atSpace: async (_spaceId: string, { kibana }: { kibana: string[] }) => ({
                hasAllRequested:
                  canReadManaged ||
                  !kibana.includes(`api:${WorkflowsManagementApiActions.readManaged}`),
              }),
            }),
          },
        }) as unknown as SecurityPluginStart;
      const context = () => ({
        spaceId: 'default',
        request: httpServerMock.createKibanaRequest(),
      });

      it('resolves a managed workflow only with the managed read privilege', async () => {
        const getWorkflow = jest.fn().mockResolvedValue(managedWorkflow);

        await expect(
          registerAndCapture({ getWorkflow }, createSecurity(false)).resolve(
            'workflow-1',
            context()
          )
        ).resolves.toBeUndefined();
        await expect(
          registerAndCapture({ getWorkflow }, createSecurity(true)).resolve('workflow-1', context())
        ).resolves.toEqual({ yaml: 'name: Managed', workflowId: 'workflow-1', name: 'Managed' });
      });

      it('reports a changed managed workflow as stale only with the managed read privilege', async () => {
        const getWorkflow = jest.fn().mockResolvedValue(managedWorkflow);
        const attachment = createWorkflowAttachment('name: Old');

        await expect(
          registerAndCapture({ getWorkflow }, createSecurity(false)).isStale(attachment, context())
        ).resolves.toBe(false);
        await expect(
          registerAndCapture({ getWorkflow }, createSecurity(true)).isStale(attachment, context())
        ).resolves.toBe(true);
      });
    });

    it('does not fetch the workflow for a stale check when read access is denied', async () => {
      const security = {
        authz: {
          actions: { api: { get: (action: string) => action } },
          checkPrivilegesWithRequest: () => ({
            atSpace: async () => ({ hasAllRequested: false }),
          }),
        },
      } as unknown as SecurityPluginStart;
      const getWorkflow = jest.fn();
      const type = registerAndCapture({ getWorkflow }, security);

      await expect(
        type.isStale(createWorkflowAttachment('name: Workflow'), {
          spaceId: 'default',
          request: httpServerMock.createKibanaRequest(),
        })
      ).resolves.toBe(false);
      expect(getWorkflow).not.toHaveBeenCalled();
    });
  });

  describe('getTools', () => {
    it('includes all workflow tools, generate_workflow, and execute_workflow', () => {
      const type = registerAndCapture();
      expect(type.getTools()).toEqual([
        ...Object.values(workflowTools),
        platformCoreTools.generateWorkflow,
        platformCoreTools.executeWorkflow,
      ]);
    });
  });

  describe('validate', () => {
    it('accepts valid workflow data and rejects invalid input', () => {
      const type = registerAndCapture();

      expect(type.validate({ yaml: 'version: "1"' })).toEqual({
        valid: true,
        data: { yaml: 'version: "1"' },
      });
      expect(type.validate({ notYaml: true })).toMatchObject({ valid: false });
      expect(type.validate({ yaml: 'version: "1"', readOnlyReason: 'executions_tab' })).toEqual({
        valid: true,
        data: { yaml: 'version: "1"', readOnlyReason: 'executions_tab' },
      });
      expect(type.validate({ yaml: 'version: "1"', readOnlyReason: 'unknown' })).toMatchObject({
        valid: false,
      });
    });
  });

  describe('validateOrigin', () => {
    it('accepts a string and rejects non-strings', () => {
      const type = registerAndCapture();

      expect(type.validateOrigin('workflow-id-123')).toEqual({
        valid: true,
        data: 'workflow-id-123',
      });
      expect(type.validateOrigin(42)).toMatchObject({ valid: false });
    });
  });

  describe('resolve', () => {
    it('returns mapped workflow data or undefined when not found', async () => {
      const getWorkflow = jest.fn();
      const type = registerAndCapture({ getWorkflow });

      getWorkflow.mockResolvedValueOnce({ id: 'w1', yaml: 'version: "1"', name: 'My Workflow' });
      await expect(
        type.resolve('w1', { spaceId: 'default', request: httpServerMock.createKibanaRequest() })
      ).resolves.toEqual({
        yaml: 'version: "1"',
        workflowId: 'w1',
        name: 'My Workflow',
      });
      expect(getWorkflow).toHaveBeenCalledWith('w1', 'default', expect.any(Object));

      getWorkflow.mockResolvedValueOnce(undefined);
      await expect(
        type.resolve('missing', {
          spaceId: 'default',
          request: httpServerMock.createKibanaRequest(),
        })
      ).resolves.toBeUndefined();
      expect(getWorkflow).toHaveBeenCalledWith('missing', 'default', expect.any(Object));
    });
  });

  describe('isStale', () => {
    it('returns false before the workflow has changed', async () => {
      const getWorkflow = jest.fn().mockResolvedValue({
        id: 'workflow-1',
        name: 'Workflow',
        yaml: 'name: Workflow',
        lastUpdatedAt: '2025-01-01T00:00:00.000Z',
      });
      const type = registerAndCapture({ getWorkflow });

      await expect(
        type.isStale(createWorkflowAttachment('name: Old workflow'), {
          spaceId: 'default',
          request: httpServerMock.createKibanaRequest(),
        })
      ).resolves.toBe(false);
    });

    it('returns false when only YAML formatting has changed', async () => {
      const getWorkflow = jest.fn().mockResolvedValue({
        id: 'workflow-1',
        name: 'Workflow',
        yaml: `# Current persisted workflow
name: Workflow
version: '1'
steps: [{ type: console, name: first, with: { message: hello } }]`,
        lastUpdatedAt: '2025-01-02T00:00:00.000Z',
      });
      const type = registerAndCapture({ getWorkflow });
      const attachment = createWorkflowAttachment(`version: "1"
name: Workflow
steps:
  - name: first
    type: console
    with:
      message: hello`);

      await expect(
        type.isStale(attachment, {
          spaceId: 'default',
          request: httpServerMock.createKibanaRequest(),
        })
      ).resolves.toBe(false);
    });

    it('returns true when the persisted workflow YAML has changed', async () => {
      const getWorkflow = jest.fn().mockResolvedValue({
        id: 'workflow-1',
        name: 'Workflow',
        yaml: 'name: Updated workflow',
        lastUpdatedAt: '2025-01-02T00:00:00.000Z',
      });
      const type = registerAndCapture({ getWorkflow });

      await expect(
        type.isStale(createWorkflowAttachment('name: Original workflow'), {
          spaceId: 'default',
          request: httpServerMock.createKibanaRequest(),
        })
      ).resolves.toBe(true);
    });
  });

  describe('format', () => {
    it('includes successful validation status and forwards context to validation', async () => {
      const validateWorkflow = jest.fn().mockResolvedValue({
        valid: true,
        diagnostics: [],
      });
      const type = registerAndCapture({ validateWorkflow });
      const request = { headers: { authorization: 'Bearer token' } };

      const { getRepresentation } = type.format(
        {
          data: {
            yaml: 'version: "1"',
          },
        },
        { spaceId: 'default', request }
      );
      const result = await getRepresentation();

      expect(validateWorkflow).toHaveBeenCalledWith('version: "1"', 'default', request);
      expect(result.value).toContain('Validation: valid');
    });

    it('includes YAML, validation results, and client diagnostics in representation', async () => {
      const validateWorkflow = jest.fn().mockResolvedValue({
        valid: false,
        diagnostics: [
          { severity: 'error', source: 'schema', message: 'missing name', path: ['name'] },
          { severity: 'warning', source: 'schema', message: 'deprecated field' },
        ],
      });
      const type = registerAndCapture({ validateWorkflow });

      const { getRepresentation } = type.format(
        {
          data: {
            yaml: 'version: "1"',
            clientDiagnostics: [
              { severity: 'error', message: 'parse error', source: 'yaml-parser' },
            ],
          },
        },
        { spaceId: 'default', request: {} }
      );
      const result = await getRepresentation();

      expect(validateWorkflow).toHaveBeenCalledWith('version: "1"', 'default', {});
      expect(result.type).toBe('text');
      expect(result.value).toContain('```yaml\nversion: "1"\n```');
      expect(result.value).toContain('Validation errors (1)');
      expect(result.value).toContain('[schema] missing name (at name)');
      expect(result.value).toContain('Validation warnings (1)');
      expect(result.value).toContain('Client-side validation errors (1)');
      expect(result.value).toContain('[yaml-parser] parse error');
    });

    it('tells the agent when the editor is read-only', async () => {
      const type = registerAndCapture({
        validateWorkflow: jest.fn().mockResolvedValue({ valid: true, diagnostics: [] }),
      });

      const { getRepresentation } = type.format(
        { data: { yaml: 'version: "1"', readOnlyReason: 'executions_tab' } },
        { spaceId: 'default', request: {} }
      );
      const result = await getRepresentation();

      expect(result.value).toContain('Editor is read-only');
      expect(result.value).toContain('Workflow tab');
    });

    it('tells the agent the Executions tab shows the current workflow YAML', async () => {
      const type = registerAndCapture({
        validateWorkflow: jest.fn().mockResolvedValue({ valid: true, diagnostics: [] }),
      });

      const { getRepresentation } = type.format(
        { data: { yaml: 'version: "1"', readOnlyReason: 'executions_tab' } },
        { spaceId: 'default', request: {} }
      );
      const result = await getRepresentation();

      expect(result.value).toContain('current workflow definition');
      expect(result.value).toContain(platformCoreTools.getWorkflowExecutionStatus);
    });

    it('omits the read-only note when the editor is editable', async () => {
      const type = registerAndCapture({
        validateWorkflow: jest.fn().mockResolvedValue({ valid: true, diagnostics: [] }),
      });

      const { getRepresentation } = type.format(
        { data: { yaml: 'version: "1"' } },
        { spaceId: 'default', request: {} }
      );
      const result = await getRepresentation();

      expect(result.value).not.toContain('Editor is read-only');
    });

    it('still returns YAML and edit guidance when validation throws', async () => {
      const validateWorkflow = jest.fn().mockRejectedValue(new Error('validation unavailable'));
      const type = registerAndCapture({ validateWorkflow });

      const { getRepresentation } = type.format(
        {
          data: {
            yaml: 'version: "1"',
          },
        },
        { spaceId: 'default', request: {} }
      );
      const result = await getRepresentation();

      expect(result.type).toBe('text');
      expect(result.value).toContain('```yaml\nversion: "1"\n```');
      expect(result.value).not.toContain('Validation: valid');
      expect(result.value).toContain(platformCoreTools.generateWorkflow);
    });
  });

  describe('getAgentDescription', () => {
    it('references the attachment type and generate_workflow tool', () => {
      const type = registerAndCapture();
      const description = type.getAgentDescription();

      expect(description).toContain(WORKFLOW_YAML_ATTACHMENT_TYPE);
      expect(description).toContain(platformCoreTools.generateWorkflow);
      expect(description).toContain(workflowTools.getStepDefinitions);
    });
  });

  it('registers with correct id and isReadonly', () => {
    const type = registerAndCapture();
    expect(type.id).toBe(WORKFLOW_YAML_ATTACHMENT_TYPE);
    expect(type.isReadonly).toBe(true);
  });
});
