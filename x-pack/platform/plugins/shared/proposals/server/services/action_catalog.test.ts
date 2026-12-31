/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-internal/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import type { WorkflowListDto, WorkflowListItemDto } from '@kbn/workflows';
import { ActionCatalog } from './action_catalog';
import type { ActionCatalogWorkflowsClient } from './action_catalog';

const logger = loggerMock.create();

const makeManagement = (
  pages: WorkflowListDto[]
): { client: ActionCatalogWorkflowsClient; getWorkflows: jest.Mock } => {
  const getWorkflows = jest.fn();
  pages.forEach((page, index) => {
    getWorkflows.mockResolvedValueOnce(page);
    // Any further call falls through with the last page (defensive: service must stop paging).
    if (index === pages.length - 1) {
      getWorkflows.mockResolvedValue(page);
    }
  });
  return {
    getWorkflows,
    client: { getWorkflows } as unknown as ActionCatalogWorkflowsClient,
  };
};

// Every valid action declares an approval policy; fixtures that omit one get a default.
const withApprovalPolicy = (actionMetadata: unknown): unknown =>
  typeof actionMetadata === 'object' && actionMetadata !== null
    ? { approvalPolicy: 'autonomy-dependent', ...actionMetadata }
    : actionMetadata;

const workflowItem = (
  id: string,
  actionMetadata: unknown,
  tags: string[] = ['action'],
  extraDefinition: Record<string, unknown> = {}
) => ({
  id,
  name: id,
  description: '',
  enabled: true,
  managed: true,
  managedBy: 'alertzero',
  definition: (actionMetadata === null
    ? null
    : {
        consts: { actionMetadata: withApprovalPolicy(actionMetadata) },
        ...extraDefinition,
      }) as WorkflowListItemDto['definition'],
  createdAt: '2026-01-01T00:00:00.000Z',
  tags,
  valid: true,
});

const page = (results: WorkflowListDto['results'], total = results.length): WorkflowListDto => ({
  page: 1,
  size: 100,
  total,
  results,
});

const request = httpServerMock.createKibanaRequest();

describe('ActionCatalog', () => {
  it('queries enabled managed workflows tagged action (managed installs, not unmanaged)', async () => {
    const { getWorkflows, client } = makeManagement([page([])]);
    const service = new ActionCatalog(() => client, logger);
    await service.list('default', request);
    expect(getWorkflows).toHaveBeenCalledWith(
      expect.objectContaining({ tags: ['action'], enabled: [true], managedFilter: 'managed' }),
      'default',
      request
    );
  });

  it('reads the managed filter it is asked for, so a space can list its own action workflows', async () => {
    const { getWorkflows, client } = makeManagement([page([])]);
    const service = new ActionCatalog(() => client, logger);
    await service.list('default', request, { managedFilter: 'unmanaged' });
    expect(getWorkflows).toHaveBeenCalledWith(
      expect.objectContaining({ tags: ['action'], managedFilter: 'unmanaged' }),
      'default',
      request
    );
  });

  it('projects action workflows to catalog entries', async () => {
    const { client } = makeManagement([
      page([
        workflowItem('action-create-rule', {
          name: 'Create detection rule',
          description: 'Creates a new, disabled custom query detection rule.',
          category: 'tune',
          impact: 'low',
          reversible: true,
          approvalPolicy: 'always-gate',
        }),
      ]),
    ]);
    const service = new ActionCatalog(() => client, logger);
    const result = await service.list('default', request);
    expect(result).toEqual({
      total: 1,
      actions: [
        {
          workflowId: 'action-create-rule',
          name: 'Create detection rule',
          description: 'Creates a new, disabled custom query detection rule.',
          category: 'tune',
          impact: 'low',
          approvalPolicy: 'always-gate',
        },
      ],
    });
  });

  it('filters by category (OR semantics) and omits entries without a category', async () => {
    const { client, getWorkflows } = makeManagement([
      page([
        workflowItem('a-contain', { name: 'A', category: 'contain' }),
        workflowItem('b-escalate', { name: 'B', category: 'escalate' }),
        workflowItem('c-tune', { name: 'C', category: 'tune' }),
        workflowItem('d-uncategorized', { name: 'D' }),
      ]),
    ]);
    const service = new ActionCatalog(() => client, logger);
    const result = await service.list('default', request, { categories: ['contain', 'escalate'] });
    expect(result.actions.map((a) => a.workflowId)).toEqual(['a-contain', 'b-escalate']);
    expect(result.total).toBe(2);
    // the filter is applied AFTER fetching, so the API still queries by tag only
    expect(getWorkflows).toHaveBeenCalledWith(
      expect.objectContaining({ tags: ['action'] }),
      'default',
      request
    );
  });

  it('does not validate categories against an enum — unknown categories just match nothing', async () => {
    const { client } = makeManagement([
      page([workflowItem('a-contain', { name: 'A', category: 'contain' })]),
    ]);
    const service = new ActionCatalog(() => client, logger);
    const result = await service.list('default', request, {
      categories: ['nightshift-specific-category'],
    });
    expect(result).toEqual({ actions: [], total: 0 });
  });

  it('skips workflows with invalid actionMetadata, keeping the rest of the catalog', async () => {
    const { client } = makeManagement([
      page([
        workflowItem('invalid', { name: 'x', impact: 'nuclear' }),
        workflowItem('valid', { name: 'Valid', category: 'contain' }),
      ]),
    ]);
    const service = new ActionCatalog(() => client, logger);
    const result = await service.list('default', request);
    expect(result.actions.map((a) => a.workflowId)).toEqual(['valid']);
  });

  it('normalizes a single actionMetadata.subject to a one-element subjects list', async () => {
    const { client } = makeManagement([
      page([workflowItem('isolate', { name: 'Isolate host', subject: 'host' })]),
    ]);
    const service = new ActionCatalog(() => client, logger);
    const result = await service.list('default', request);
    expect(result.actions[0].subjects).toEqual(['host']);
  });

  it('passes a subject list through as subjects and omits subjects when undeclared', async () => {
    const { client } = makeManagement([
      page([
        workflowItem('both', {
          name: 'Isolate host or kill process',
          subject: ['host', 'process'],
        }),
        workflowItem('legacy', { name: 'Legacy action' }),
      ]),
    ]);
    const service = new ActionCatalog(() => client, logger);
    const result = await service.list('default', request);
    expect(result.actions.find((a) => a.workflowId === 'both')?.subjects).toEqual([
      'host',
      'process',
    ]);
    expect(result.actions.find((a) => a.workflowId === 'legacy')).not.toHaveProperty('subjects');
  });

  it('skips a workflow whose actionMetadata.subject names an unknown kind', async () => {
    const { client } = makeManagement([
      page([
        workflowItem('bad-subject', { name: 'Bad', subject: 'container' }),
        workflowItem('valid', { name: 'Valid', subject: ['host'] }),
      ]),
    ]);
    const service = new ActionCatalog(() => client, logger);
    const result = await service.list('default', request);
    expect(result.actions.map((a) => a.workflowId)).toEqual(['valid']);
  });

  it('skips workflows without actionMetadata', async () => {
    const { client } = makeManagement([
      page([
        workflowItem('no-metadata', undefined),
        workflowItem('null-definition', null),
        workflowItem('valid', { name: 'Valid' }),
      ]),
    ]);
    const service = new ActionCatalog(() => client, logger);
    const result = await service.list('default', request);
    expect(result.actions.map((a) => a.workflowId)).toEqual(['valid']);
  });

  it('pages until all tagged workflows are read', async () => {
    const first = Array.from({ length: 100 }, (_, i) =>
      workflowItem(`wf-${i}`, { name: `wf-${i}` })
    );
    const second = [workflowItem('wf-100', { name: 'wf-100' })];
    const { client, getWorkflows } = makeManagement([
      { ...page(first, 101), page: 1 },
      { ...page(second, 101), page: 2 },
    ]);
    const service = new ActionCatalog(() => client, logger);
    const result = await service.list('default', request);
    expect(result.total).toBe(101);
    expect(getWorkflows).toHaveBeenCalledTimes(2);
    expect(getWorkflows).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 2, size: 100 }),
      'default',
      request
    );
  });

  it('throws when workflows management is unavailable', async () => {
    const service = new ActionCatalog(() => undefined, logger);
    await expect(service.list('default', request)).rejects.toThrow(
      'Workflows management is not available'
    );
  });

  it('sorts entries by name', async () => {
    const { client } = makeManagement([
      page([
        workflowItem('zeta', { name: 'Zeta action' }),
        workflowItem('alpha', { name: 'Alpha action' }),
      ]),
    ]);
    const service = new ActionCatalog(() => client, logger);
    const result = await service.list('default', request);
    expect(result.actions.map((a) => a.name)).toEqual(['Alpha action', 'Zeta action']);
  });

  it('projects the manual trigger inputs JSON Schema verbatim as inputSchema', async () => {
    const inputSchema = {
      properties: {
        actionInput: {
          type: 'object',
          properties: { name: { type: 'string' }, query: { type: 'string' } },
          required: ['name', 'query'],
        },
      },
      required: ['actionInput'],
      additionalProperties: false,
      // x- prefixed annotations are legal JSON Schema but unknown to the
      // workflow's zod schema, which would strip them from its parsed copy —
      // the catalog must publish the original object, verbatim.
      'x-es-validation': { message: 'Action input' },
    };
    const { client } = makeManagement([
      page([
        workflowItem('action-create-rule', { name: 'Create detection rule' }, ['action'], {
          triggers: [{ type: 'manual', inputs: inputSchema }],
        }),
      ]),
    ]);
    const service = new ActionCatalog(() => client, logger);
    const result = await service.list('default', request);
    expect(result.actions[0].inputSchema).toEqual(inputSchema);
  });

  it('omits inputSchema when the definition has no manual-trigger inputs schema', async () => {
    const { client } = makeManagement([
      page([
        // No triggers at all.
        workflowItem('no-triggers', { name: 'No triggers' }),
        // A manual trigger with no inputs.
        workflowItem('manual-no-inputs', { name: 'Manual no inputs' }, ['action'], {
          triggers: [{ type: 'manual' }],
        }),
        // A non-manual trigger carrying inputs — must not be read.
        workflowItem('alert-trigger', { name: 'Alert trigger' }, ['action'], {
          triggers: [{ type: 'alert', inputs: { properties: {} } }],
        }),
        // Schema-shaped but malformed values the manual-trigger schema rejects.
        workflowItem('properties-array', { name: 'Properties array' }, ['action'], {
          triggers: [{ type: 'manual', inputs: { properties: [] } }],
        }),
        workflowItem('properties-null', { name: 'Properties null' }, ['action'], {
          triggers: [{ type: 'manual', inputs: { properties: null } }],
        }),
      ]),
    ]);
    const service = new ActionCatalog(() => client, logger);
    const result = await service.list('default', request);
    expect(result.actions).toEqual([
      expect.not.objectContaining({ inputSchema: expect.anything() }),
      expect.not.objectContaining({ inputSchema: expect.anything() }),
      expect.not.objectContaining({ inputSchema: expect.anything() }),
      expect.not.objectContaining({ inputSchema: expect.anything() }),
      expect.not.objectContaining({ inputSchema: expect.anything() }),
    ]);
  });

  it('omits inputSchema for legacy array-format trigger inputs', async () => {
    const { client } = makeManagement([
      page([
        workflowItem('legacy-inputs', { name: 'Legacy inputs' }, ['action'], {
          triggers: [{ type: 'manual', inputs: [{ name: 'actionInput', type: 'string' }] }],
        }),
      ]),
    ]);
    const service = new ActionCatalog(() => client, logger);
    const result = await service.list('default', request);
    expect(result.actions[0]).not.toHaveProperty('inputSchema');
  });
});
