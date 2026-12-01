/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';

import { disableAllWorkflows } from './workflow_disable_all';
import { assertWorkflowOperation } from '../../services/workflow_access_control';
import type { WorkflowProperties } from '../../storage/workflow_storage';

const logger = loggerMock.create();

const makeHit = (
  id: string,
  enabled = true,
  seqNo = 1,
  sourceOverrides: Partial<WorkflowProperties> = {}
) => ({
  _id: id,
  _seq_no: seqNo,
  _primary_term: 1,
  _source: {
    name: `Workflow ${id}`,
    description: '',
    enabled,
    tags: [],
    triggerTypes: [],
    yaml: `name: Workflow ${id}\nenabled: ${enabled}`,
    definition: null,
    createdBy: 'user1',
    lastUpdatedBy: 'user1',
    spaceId: 'default',
    valid: true,
    deleted_at: null,
    created_at: '2024-01-01T00:00:00.000Z',
    updated_at: '2024-01-01T00:00:00.000Z',
    ...sourceOverrides,
  } satisfies WorkflowProperties,
  sort: [id],
});

const makeStorageClient = (pages: Array<Array<ReturnType<typeof makeHit>>>) => {
  const searchMock = jest.fn();
  pages.forEach((hits) => {
    searchMock.mockResolvedValueOnce({ hits: { hits } });
  });
  searchMock.mockResolvedValue({ hits: { hits: [] } });

  const bulkMock = jest.fn().mockImplementation(({ operations }) => {
    const items = operations
      .filter((op: Record<string, unknown>) => 'index' in op)
      .map((op: { index: { _id: string } }) => ({
        index: { _id: op.index._id, status: 200 },
      }));
    return Promise.resolve({ items });
  });

  const mockClient = { search: searchMock, bulk: bulkMock };
  return {
    client: mockClient,
    storage: { getClient: () => mockClient } as any,
  };
};

const disableAllParams = (overrides: Partial<Parameters<typeof disableAllWorkflows>[0]> = {}) => ({
  taskScheduler: null,
  logger,
  ...overrides,
});

describe('disableAllWorkflows', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns zero counts when no enabled workflows exist', async () => {
    const { storage } = makeStorageClient([[]]);

    const result = await disableAllWorkflows({
      storage,
      taskScheduler: null,
      logger,
    });

    expect(result).toEqual({ total: 0, disabled: 0, failures: [], disabledWorkflows: [] });
  });

  it('disables workflows in a single page', async () => {
    const { storage, client } = makeStorageClient([[makeHit('wf-1'), makeHit('wf-2')]]);

    const result = await disableAllWorkflows({
      storage,
      taskScheduler: null,
      logger,
    });

    expect(result.total).toBe(2);
    expect(result.disabled).toBe(2);
    expect(result.failures).toEqual([]);
    expect(client.bulk).toHaveBeenCalledTimes(1);
  });

  describe('unscheduling the disabled workflows', () => {
    const makeScheduler = () => ({
      bulkUnscheduleWorkflowTasks: jest.fn().mockResolvedValue(undefined),
    });

    it('removes every task unconditionally when no condition is given', async () => {
      const { storage } = makeStorageClient([[makeHit('wf-1'), makeHit('wf-2')]]);
      const taskScheduler = makeScheduler();

      await disableAllWorkflows({ storage, taskScheduler: taskScheduler as any, logger });

      expect(taskScheduler.bulkUnscheduleWorkflowTasks).toHaveBeenCalledWith(['wf-1', 'wf-2']);
    });

    it('asks the condition about each workflow with the document it wrote', async () => {
      const { storage } = makeStorageClient([
        [
          makeHit('wf-1', true, 1, { scheduledRevision: 'rev-1' }),
          makeHit('wf-2', true, 1, { scheduledRevision: 'rev-2' }),
        ],
      ]);
      const taskScheduler = makeScheduler();
      const shouldRemoveTask = jest.fn().mockResolvedValue(true);

      await disableAllWorkflows({
        storage,
        taskScheduler: taskScheduler as any,
        shouldRemoveTask,
        logger,
      });

      const [ids, shouldRemove] = taskScheduler.bulkUnscheduleWorkflowTasks.mock.calls[0];
      expect(ids).toEqual(['wf-1', 'wf-2']);
      await shouldRemove('wf-2');
      expect(shouldRemoveTask).toHaveBeenCalledWith(
        'wf-2',
        expect.objectContaining({ enabled: false, scheduledRevision: 'rev-2' })
      );
      // An id that was not written here is never removed.
      await expect(shouldRemove('unknown')).resolves.toBe(false);
    });
  });

  it('requests seq_no_primary_term when searching', async () => {
    const { storage, client } = makeStorageClient([[makeHit('wf-1')]]);

    await disableAllWorkflows({ storage, taskScheduler: null, logger });

    expect(client.search).toHaveBeenCalledWith(
      expect.objectContaining({ seq_no_primary_term: true })
    );
  });

  it.each(['viewer', 'executor'] as const)(
    'disables owned and editable workflows when another workflow grants only %s access',
    async (role) => {
      const { storage, client } = makeStorageClient([
        [
          makeHit('shared', true, 1, {
            owner_id: 'other',
            access_control: {
              access_mode: 'private',
              entries: [{ type: 'user', id: 'caller', role, added_at: '2026-01-01T00:00:00.000Z' }],
            },
          }),
          makeHit('owned', true, 1, {
            owner_id: 'caller',
            access_control: { access_mode: 'private', entries: [] },
          }),
          makeHit('editable', true, 1, {
            owner_id: 'other',
            access_control: {
              access_mode: 'private',
              entries: [
                {
                  type: 'user',
                  id: 'caller',
                  role: 'editor',
                  added_at: '2026-01-01T00:00:00.000Z',
                },
              ],
            },
          }),
          makeHit('public', true, 1, {
            owner_id: 'other',
            access_control: { access_mode: 'public', entries: [] },
          }),
          makeHit('legacy'),
        ],
      ]);

      const result = await disableAllWorkflows({
        storage,
        taskScheduler: null,
        logger,
        assertCanEdit: (workflow) => assertWorkflowOperation(workflow, 'edit', 'caller'),
      });

      expect(result).toMatchObject({
        total: 5,
        disabled: 4,
        failures: [{ id: 'shared', error: expect.any(String) }],
      });
      expect(result.disabledWorkflows.map(({ id }) => id)).toEqual([
        'owned',
        'editable',
        'public',
        'legacy',
      ]);
      expect(client.bulk).toHaveBeenCalledWith(
        expect.objectContaining({
          operations: ['owned', 'editable', 'public', 'legacy'].map((id) => ({
            index: expect.objectContaining({
              _id: id,
              document: expect.objectContaining({ enabled: false }),
            }),
          })),
        })
      );
    }
  );

  it('does not write workflows when none can be edited', async () => {
    const { storage, client } = makeStorageClient([
      [
        makeHit('private', true, 1, {
          owner_id: 'other',
          access_control: { access_mode: 'private', entries: [] },
        }),
      ],
    ]);

    const result = await disableAllWorkflows({
      storage,
      taskScheduler: null,
      logger,
      assertCanEdit: (workflow) => assertWorkflowOperation(workflow, 'edit', 'caller'),
    });

    expect(result).toEqual({
      total: 1,
      disabled: 0,
      failures: [{ id: 'private', error: expect.any(String) }],
      disabledWorkflows: [],
    });
    expect(client.bulk).not.toHaveBeenCalled();
  });

  it('rechecks access after a conflict without blocking other editable workflows', async () => {
    const hits = [
      makeHit('revoked', true, 1, {
        owner_id: 'other',
        access_control: {
          access_mode: 'private',
          entries: [
            { type: 'user', id: 'caller', role: 'editor', added_at: '2026-01-01T00:00:00.000Z' },
          ],
        },
      }),
      makeHit('owned', true, 1, {
        owner_id: 'caller',
        access_control: { access_mode: 'private', entries: [] },
      }),
    ];
    const { storage, client } = makeStorageClient([hits]);
    client.search.mockResolvedValueOnce({
      hits: {
        hits: [
          makeHit('revoked', true, 2, {
            owner_id: 'other',
            access_control: { access_mode: 'private', entries: [] },
          }),
          { ...hits[1], _seq_no: 2 },
        ],
      },
    });
    client.bulk.mockResolvedValueOnce({
      items: hits.map(({ _id }) => ({
        index: { _id, status: 409, error: { reason: 'conflict' } },
      })),
    });

    const result = await disableAllWorkflows({
      storage,
      taskScheduler: null,
      logger,
      assertCanEdit: (workflow) => assertWorkflowOperation(workflow, 'edit', 'caller'),
    });

    expect(result).toMatchObject({
      disabled: 1,
      failures: [{ id: 'revoked', error: expect.any(String) }],
    });
    expect(client.bulk).toHaveBeenCalledTimes(2);
    expect(client.bulk.mock.calls[1][0].operations).toEqual([
      {
        index: expect.objectContaining({ _id: 'owned', if_seq_no: 2 }),
      },
    ]);
    expect(result.disabledWorkflows.map(({ id }) => id)).toEqual(['owned']);
  });

  it('bulk indexes with if_seq_no and if_primary_term', async () => {
    const { storage, client } = makeStorageClient([[makeHit('wf-1', true, 5)]]);

    await disableAllWorkflows({ storage, taskScheduler: null, logger });

    const bulkOps = client.bulk.mock.calls[0][0].operations;
    expect(bulkOps[0].index).toEqual(
      expect.objectContaining({
        _id: 'wf-1',
        if_seq_no: 5,
        if_primary_term: 1,
      })
    );
  });

  it('patches YAML to set enabled: false', async () => {
    const { storage, client } = makeStorageClient([[makeHit('wf-1')]]);

    await disableAllWorkflows({ storage, taskScheduler: null, logger });

    const bulkOps = client.bulk.mock.calls[0][0].operations;
    const doc = bulkOps[0].index.document;
    expect(doc.enabled).toBe(false);
    expect(doc.yaml).toContain('enabled: false');
  });

  it('retries bulk conflicts after refreshing OCC metadata', async () => {
    const hit = makeHit('wf-1');
    const { storage, client } = makeStorageClient([[hit]]);
    client.search
      .mockReset()
      .mockResolvedValueOnce({ hits: { hits: [hit] } })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              ...hit,
              _seq_no: 2,
            },
          ],
        },
      });
    client.bulk
      .mockResolvedValueOnce({
        items: [{ index: { _id: 'wf-1', status: 409, error: { reason: 'conflict' } } }],
      })
      .mockResolvedValueOnce({
        items: [{ index: { _id: 'wf-1', status: 200 } }],
      });

    const result = await disableAllWorkflows({ storage, taskScheduler: null, logger });

    expect(result.disabled).toBe(1);
    expect(result.failures).toEqual([]);
    expect(client.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: { ids: { values: ['wf-1'] } },
        seq_no_primary_term: true,
      })
    );
    expect(client.bulk).toHaveBeenCalledTimes(2);
    expect(client.bulk.mock.calls[1][0].operations[0].index).toEqual(
      expect.objectContaining({ if_seq_no: 2, if_primary_term: 1 })
    );
  });

  it('collects failures from partial bulk errors', async () => {
    const { storage, client } = makeStorageClient([[makeHit('wf-1'), makeHit('wf-2')]]);
    client.bulk.mockResolvedValueOnce({
      items: [
        { index: { _id: 'wf-1', status: 200 } },
        { index: { _id: 'wf-2', status: 400, error: { type: 'err', reason: 'bulk fail' } } },
      ],
    });

    const result = await disableAllWorkflows({ storage, taskScheduler: null, logger });

    expect(result.disabled).toBe(1);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0].id).toBe('wf-2');
  });

  it('logs info message with counts', async () => {
    const { storage } = makeStorageClient([[makeHit('wf-1')]]);

    await disableAllWorkflows({ storage, taskScheduler: null, logger });

    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Disabled 1 workflows'));
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('across all spaces'));
  });

  it('omits the spaceId filter from the query when no spaceId is provided', async () => {
    const { storage, client } = makeStorageClient([[]]);

    await disableAllWorkflows({ storage, taskScheduler: null, logger });

    const searchQuery = client.search.mock.calls[0][0].query;
    expect(searchQuery.bool.must).toEqual([{ term: { enabled: true } }]);
  });

  it('scopes the query to the provided spaceId and reports it in the log message', async () => {
    const { storage, client } = makeStorageClient([[makeHit('wf-1')]]);

    await disableAllWorkflows({ storage, taskScheduler: null, logger, spaceId: 'my-space' });

    const searchQuery = client.search.mock.calls[0][0].query;
    expect(searchQuery.bool.must).toEqual([
      { term: { enabled: true } },
      { term: { spaceId: 'my-space' } },
    ]);
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('in space my-space'));
  });

  it('does not bump version for global disable by default', async () => {
    const hit = makeHit('wf-1', true, 1, { version: 4 });
    const { storage, client } = makeStorageClient([[hit]]);

    await disableAllWorkflows({ ...disableAllParams(), storage });

    const doc = client.bulk.mock.calls[0][0].operations[0].index.document;
    expect(doc.version).toBe(4);
  });

  it('bumps version on space-scoped disable', async () => {
    const hit = makeHit('wf-1', true, 1, { version: 4 });
    const { storage, client } = makeStorageClient([[hit]]);

    await disableAllWorkflows({
      ...disableAllParams(),
      storage,
      spaceId: 'my-space',
    });

    const doc = client.bulk.mock.calls[0][0].operations[0].index.document;
    expect(doc.version).toBe(5);
  });
});

describe('bound workflow bulk-disable authorization', () => {
  const boundSource: Partial<WorkflowProperties> = {
    definition: {
      version: '1',
      name: 'Bound',
      enabled: true,
      triggers: [{ type: 'manual' }],
      steps: [],
      settings: { run_as: 'account' },
    },
  };

  it('does not disable bound workflows without manage_security', async () => {
    const { storage, client } = makeStorageClient([[makeHit('bound', true, 1, boundSource)]]);
    const result = await disableAllWorkflows({
      storage,
      logger,
      taskScheduler: null,
      canModifyBoundWorkflows: false,
    });
    expect(result.disabled).toBe(0);
    expect(result.failures).toEqual([
      { id: 'bound', error: expect.stringContaining('manage_security') },
    ]);
    expect(client.bulk).not.toHaveBeenCalled();
  });

  it('rechecks a workflow that becomes bound before an OCC retry', async () => {
    const { storage, client } = makeStorageClient([[makeHit('workflow')]]);
    client.search.mockResolvedValueOnce({
      hits: { hits: [makeHit('workflow', true, 2, boundSource)] },
    });
    client.bulk.mockResolvedValueOnce({
      items: [{ index: { _id: 'workflow', status: 409, error: { reason: 'conflict' } } }],
    });
    const result = await disableAllWorkflows({
      storage,
      logger,
      taskScheduler: null,
      canModifyBoundWorkflows: false,
    });
    expect(result.disabled).toBe(0);
    expect(result.failures).toEqual([
      { id: 'workflow', error: expect.stringContaining('manage_security') },
    ]);
    expect(client.bulk).toHaveBeenCalledTimes(1);
  });

  it.each([true, undefined])(
    'allows privileged or system disable (authorized: %s)',
    async (canModifyBoundWorkflows) => {
      const { storage, client } = makeStorageClient([[makeHit('bound', true, 1, boundSource)]]);
      const result = await disableAllWorkflows({
        storage,
        logger,
        taskScheduler: null,
        canModifyBoundWorkflows,
      });
      expect(result.disabled).toBe(1);
      expect(result.failures).toEqual([]);
      expect(client.bulk).toHaveBeenCalledTimes(1);
    }
  );
});

it('disables ordinary workflows alongside unauthorized bound workflows', async () => {
  const bound = makeHit('bound', true, 1, {
    definition: {
      version: '1',
      name: 'Bound',
      enabled: true,
      triggers: [{ type: 'manual' }],
      steps: [],
      settings: { run_as: 'account' },
    },
  });
  const { storage } = makeStorageClient([[bound, makeHit('ordinary')]]);
  const result = await disableAllWorkflows({
    storage,
    logger,
    taskScheduler: null,
    canModifyBoundWorkflows: false,
  });
  expect(result.disabled).toBe(1);
  expect(result.disabledWorkflows.map(({ id }) => id)).toEqual(['ordinary']);
  expect(result.failures).toEqual([
    { id: 'bound', error: expect.stringContaining('manage_security') },
  ]);
});
