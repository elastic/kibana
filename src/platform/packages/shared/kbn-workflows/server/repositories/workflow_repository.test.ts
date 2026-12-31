/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { WORKFLOW_STATUSES_CHUNK_SIZE, WorkflowRepository } from './workflow_repository';
import { GLOBAL_WORKFLOW_SPACE_ID, WORKFLOW_INDEX_NAME } from '../constants';

describe('stored workflow ACLs', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const repository = new WorkflowRepository({
    esClient,
    logger: loggingSystemMock.create().get(),
  });
  const entry = {
    type: 'user',
    id: 'reader',
    role: 'viewer',
    added_at: '2026-09-17T00:00:00.000Z',
  };

  it.each([
    { timed_out: true, failed: 0 },
    { timed_out: false, failed: 1 },
  ])('rejects incomplete single and bulk reads: %j', async ({ timed_out, failed }) => {
    esClient.search.mockResolvedValue({
      took: 1,
      timed_out,
      _shards: { total: 1, successful: 1 - failed, failed },
      hits: { hits: [] },
    });

    await expect(repository.getWorkflow('workflow', 'default')).rejects.toThrow(
      'Could not load workflow access from incomplete search results.'
    );
    await expect(
      repository.getWorkflowExecutionStates([{ workflowId: 'workflow', spaceId: 'default' }])
    ).rejects.toThrow('Could not load workflow access from incomplete search results.');
  });

  it.each([
    { name: 'null', acl: null },
    { name: 'false', acl: false },
    { name: 'missing mode', acl: { entries: [] } },
    { name: 'invalid mode', acl: { access_mode: 'privte', entries: [] } },
    { name: 'missing entries', acl: { access_mode: 'private' } },
    { name: 'non-array entries', acl: { access_mode: 'private', entries: {} } },
    {
      name: 'invalid role',
      acl: { access_mode: 'private', entries: [{ ...entry, role: 'owner' }] },
    },
    {
      name: 'missing timestamp',
      acl: { access_mode: 'private', entries: [{ type: 'user', id: 'reader', role: 'viewer' }] },
    },
    {
      name: 'too many entries',
      acl: { access_mode: 'private', entries: Array.from({ length: 101 }, () => entry) },
    },
  ])('rejects $name in single and bulk reads', async ({ acl }) => {
    esClient.search.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: [{ _index: 'workflows', _id: 'workflow', _source: { access_control: acl } }],
      },
    });

    await expect(repository.getWorkflow('workflow', 'default')).rejects.toThrow();
    await expect(
      repository.getWorkflowExecutionStates([{ workflowId: 'workflow', spaceId: 'default' }])
    ).rejects.toThrow();
  });

  it.each([
    { name: 'legacy', acl: undefined },
    { name: 'public', acl: { access_mode: 'public', entries: [] } },
    { name: 'private', acl: { access_mode: 'private', entries: [entry] } },
  ])('preserves $name access in single and bulk reads', async ({ acl }) => {
    esClient.search.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: [
          {
            _index: 'workflows',
            _id: 'workflow',
            _source: { spaceId: 'default', enabled: true, access_control: acl },
          },
        ],
      },
    });

    const workflow = await repository.getWorkflow('workflow', 'default');
    const states = await repository.getWorkflowExecutionStates([
      { workflowId: 'workflow', spaceId: 'default' },
    ]);
    expect(workflow?.access_control).toEqual(acl);
    expect(states.get('default:workflow')).toEqual({
      enabled: true,
      spaceId: 'default',
      access_control: acl,
    });
  });
});

describe('WorkflowRepository.areWorkflowsEnabled', () => {
  let repository: WorkflowRepository;
  let esClient: { search: jest.Mock };

  beforeEach(() => {
    esClient = { search: jest.fn() };
    repository = new WorkflowRepository({
      esClient: esClient as any,
      logger: loggingSystemMock.create().get(),
    });
  });

  it('keeps the Owner mode but drops malformed identity metadata without losing other results', async () => {
    const definition = { settings: { run_as: 'owner' } };
    const source = { enabled: true, spaceId: 'default' };
    esClient.search.mockResolvedValue({
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: [
          { _id: 'broken', _source: { ...source, definition, run_as_owner: { realm: 'native' } } },
          { _id: 'legacy', _source: source },
        ],
      },
    });

    const states = await repository.getWorkflowExecutionStates([
      { workflowId: 'broken', spaceId: 'default' },
      { workflowId: 'legacy', spaceId: 'default' },
    ]);
    expect(states.get('default:broken')?.definition).toEqual(definition);
    expect(states.get('default:broken')?.run_as_owner).toBeUndefined();
    expect(states.get('default:legacy')).toEqual(source);
  });

  it('loads ACLs and enabled state together for global workflows', async () => {
    const accessControl = { access_mode: 'private', entries: [] };
    esClient.search.mockResolvedValue({
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: [
          {
            _id: 'private',
            _source: {
              spaceId: '*',
              enabled: true,
              owner_id: 'owner',
              access_control: accessControl,
            },
          },
        ],
      },
    });
    const result = await repository.getWorkflowExecutionStates(
      [
        { workflowId: 'private', spaceId: 'space-a' },
        { workflowId: 'private', spaceId: 'space-b' },
        { workflowId: 'missing', spaceId: 'space-a' },
      ],
      { includeGlobal: true }
    );
    const state = {
      enabled: true,
      spaceId: '*',
      owner_id: 'owner',
      access_control: accessControl,
    };
    expect([...result]).toEqual([
      ['space-a:private', state],
      ['space-b:private', state],
      ['space-a:missing', { enabled: false }],
    ]);
    expect(esClient.search).toHaveBeenCalledTimes(1);
    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        _source: [
          'enabled',
          'spaceId',
          'owner_id',
          'access_control',
          'workflowUid',
          'definition',
          'managed',
          'run_as_owner',
          'run_as_activation_id',
        ],
        allow_partial_search_results: false,
      })
    );
  });

  it('returns workflowUid from the stored document and leaves it unset when the document has none', async () => {
    const saved = {
      enabled: true,
      spaceId: 'default',
      workflowUid: 'uid-current',
      definition: { settings: { run_as: 'owner' } },
      managed: false,
      run_as_owner: {
        profile_uid: 'alice',
        username: 'Alice',
        realm: 'native',
      },
      run_as_activation_id: 'active',
    };
    esClient.search.mockResolvedValue({
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: [
          {
            _id: 'wf-with-uid',
            _source: saved,
          },
          {
            _id: 'wf-without-uid',
            _source: { enabled: true, spaceId: 'default' },
          },
        ],
      },
    });

    const result = await repository.getWorkflowExecutionStates([
      { workflowId: 'wf-with-uid', spaceId: 'default' },
      { workflowId: 'wf-without-uid', spaceId: 'default' },
    ]);

    expect(result.get('default:wf-with-uid')).toEqual(saved);
    expect(result.get('default:wf-without-uid')).not.toHaveProperty('workflowUid');
  });

  it('returns an empty map without hitting ES when refs is empty', async () => {
    const result = await repository.areWorkflowsEnabled([]);
    expect(result.size).toBe(0);
    expect(esClient.search).not.toHaveBeenCalled();
  });

  it('issues a single search for a single-space batch and returns per-workflow enabled flags', async () => {
    esClient.search.mockResolvedValue({
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: [
          { _id: 'wf-a', _source: { enabled: true, spaceId: 'default' } },
          { _id: 'wf-b', _source: { enabled: false, spaceId: 'default' } },
        ],
      },
    });

    const result = await repository.areWorkflowsEnabled([
      { workflowId: 'wf-a', spaceId: 'default' },
      { workflowId: 'wf-b', spaceId: 'default' },
    ]);

    expect(esClient.search).toHaveBeenCalledTimes(1);
    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: WORKFLOW_INDEX_NAME,
        _source: ['enabled', 'spaceId'],
        size: 2,
        query: expect.objectContaining({
          bool: expect.objectContaining({
            should: [
              {
                bool: {
                  must: [{ ids: { values: ['wf-a', 'wf-b'] } }, { term: { spaceId: 'default' } }],
                  must_not: [],
                },
              },
            ],
            minimum_should_match: 1,
            must_not: [{ exists: { field: 'deleted_at' } }],
          }),
        }),
      })
    );

    expect(result.get('default:wf-a')).toBe(true);
    expect(result.get('default:wf-b')).toBe(false);
  });

  it('emits one should clause per space for multi-space batches', async () => {
    esClient.search.mockResolvedValue({
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: [
          { _id: 'wf-a', _source: { enabled: true, spaceId: 'space-1' } },
          { _id: 'wf-b', _source: { enabled: true, spaceId: 'space-2' } },
        ],
      },
    });

    const result = await repository.areWorkflowsEnabled([
      { workflowId: 'wf-a', spaceId: 'space-1' },
      { workflowId: 'wf-b', spaceId: 'space-2' },
    ]);

    const callArg = esClient.search.mock.calls[0][0];
    expect(callArg.query.bool.should).toHaveLength(2);
    expect(callArg.query.bool.should).toEqual(
      expect.arrayContaining([
        {
          bool: {
            must: [{ ids: { values: ['wf-a'] } }, { term: { spaceId: 'space-1' } }],
            must_not: [],
          },
        },
        {
          bool: {
            must: [{ ids: { values: ['wf-b'] } }, { term: { spaceId: 'space-2' } }],
            must_not: [],
          },
        },
      ])
    );

    expect(result.get('space-1:wf-a')).toBe(true);
    expect(result.get('space-2:wf-b')).toBe(true);
  });

  it('resolves missing docs to false', async () => {
    esClient.search.mockResolvedValue({
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: [{ _id: 'wf-a', _source: { enabled: true, spaceId: 'default' } }],
      },
    });

    const result = await repository.areWorkflowsEnabled([
      { workflowId: 'wf-a', spaceId: 'default' },
      { workflowId: 'wf-missing', spaceId: 'default' },
    ]);

    expect(result.get('default:wf-a')).toBe(true);
    expect(result.get('default:wf-missing')).toBe(false);
  });

  it('applies managed filter when managedFilter is managed', async () => {
    esClient.search.mockResolvedValue({
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: [],
      },
    });

    await repository.areWorkflowsEnabled([{ workflowId: 'wf-a', spaceId: 'default' }], {
      managedFilter: 'managed',
    });

    const callArg = esClient.search.mock.calls[0][0];
    expect(callArg.query.bool.should[0].bool.must).toEqual(
      expect.arrayContaining([{ term: { managed: true } }])
    );
  });

  it('applies unmanaged filter when managedFilter is unmanaged', async () => {
    esClient.search.mockResolvedValue({
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: [],
      },
    });

    await repository.areWorkflowsEnabled([{ workflowId: 'wf-a', spaceId: 'default' }], {
      managedFilter: 'unmanaged',
    });

    const callArg = esClient.search.mock.calls[0][0];
    expect(callArg.query.bool.should[0].bool.must_not).toEqual(
      expect.arrayContaining([{ term: { managed: true } }])
    );
  });

  it('dedupes repeated refs so one ES search covers them all', async () => {
    esClient.search.mockResolvedValue({
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: [{ _id: 'wf-a', _source: { enabled: true, spaceId: 'default' } }],
      },
    });

    const result = await repository.areWorkflowsEnabled([
      { workflowId: 'wf-a', spaceId: 'default' },
      { workflowId: 'wf-a', spaceId: 'default' },
      { workflowId: 'wf-a', spaceId: 'default' },
    ]);

    expect(esClient.search).toHaveBeenCalledTimes(1);
    const callArg = esClient.search.mock.calls[0][0];
    expect(callArg.size).toBe(1);
    expect(callArg.query.bool.should[0].bool.must[0]).toEqual({ ids: { values: ['wf-a'] } });
    expect(result.get('default:wf-a')).toBe(true);
  });

  it('returns the accumulated map (all false) when the index is missing', async () => {
    const err = new Error('no such index') as Error & { statusCode?: number };
    err.statusCode = 404;
    esClient.search.mockRejectedValue(err);

    const result = await repository.areWorkflowsEnabled([
      { workflowId: 'wf-a', spaceId: 'default' },
    ]);

    expect(result.size).toBe(0);
  });
});

describe('WorkflowRepository.getWorkflow', () => {
  const baseSource = {
    name: 'My workflow',
    enabled: true,
    valid: true,
    createdBy: 'user',
    lastUpdatedBy: 'user',
    yaml: 'name: My workflow',
    tags: ['a'],
  };

  it.each([false, true])(
    'keeps deletion filtering explicit with includeDeleted=%s',
    async (includeDeleted) => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.search.mockResolvedValue({
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, failed: 0 },
        hits: { hits: [] },
      });
      const repository = new WorkflowRepository({
        esClient,
        logger: loggingSystemMock.create().get(),
      });

      await repository.getWorkflow('wf-1', 'default', { includeDeleted });

      expect(esClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          allow_partial_search_results: false,
          query: {
            bool: {
              must: [{ ids: { values: ['wf-1'] } }, { term: { spaceId: 'default' } }],
              must_not: includeDeleted ? [] : [{ exists: { field: 'deleted_at' } }],
            },
          },
        })
      );
    }
  );

  it('maps snake_case timestamps from the workflow index to EsWorkflow dates', async () => {
    const esClient = {
      search: jest.fn().mockResolvedValue({
        _shards: { total: 1, successful: 1, failed: 0 },
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: {
                ...baseSource,
                created_at: '2024-01-02T03:04:05.000Z',
                updated_at: '2024-06-07T08:09:10.000Z',
              },
            },
          ],
        },
      }),
    };
    const repository = new WorkflowRepository({
      esClient: esClient as any,
      logger: loggingSystemMock.create().get(),
    });

    const wf = await repository.getWorkflow('wf-1', 'default');
    expect(wf).not.toBeNull();
    expect(wf!.createdAt.toISOString()).toBe('2024-01-02T03:04:05.000Z');
    expect(wf!.lastUpdatedAt.toISOString()).toBe('2024-06-07T08:09:10.000Z');
  });

  it('loads the immutable creator and activation from storage', async () => {
    const identity = {
      run_as_owner: { profile_uid: 'u_alice', username: 'alice', realm: 'native' },
      run_as_activation_id: 'activation',
    };
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockResolvedValueOnce({
      _shards: { total: 1, successful: 1, failed: 0 },
      timed_out: false,
      took: 1,
      hits: {
        hits: [{ _index: 'workflows', _id: 'wf-1', _source: { ...baseSource, ...identity } }],
      },
    });
    const repository = new WorkflowRepository({
      esClient,
      logger: loggingSystemMock.create().get(),
    });
    await expect(repository.getWorkflow('wf-1', 'default')).resolves.toMatchObject(identity);
  });

  it('maps managed workflow metadata when present', async () => {
    const esClient = {
      search: jest.fn().mockResolvedValue({
        _shards: { total: 1, successful: 1, failed: 0 },
        hits: {
          hits: [
            {
              _id: 'system-workflow',
              _source: {
                ...baseSource,
                managed: true,
                managedBy: 'workflowsExtensionsExample',
                billable: true,
                originManagedWorkflowId: 'system-parent',
                managedVersion: 4,
                workflowUid: 'uid-current',
                created_at: '2024-01-02T03:04:05.000Z',
                updated_at: '2024-06-07T08:09:10.000Z',
              },
            },
          ],
        },
      }),
    };
    const repository = new WorkflowRepository({
      esClient: esClient as any,
      logger: loggingSystemMock.create().get(),
    });

    const wf = await repository.getWorkflow('system-workflow', 'default');
    expect(wf).not.toBeNull();
    expect(wf).toMatchObject({
      managed: true,
      managedBy: 'workflowsExtensionsExample',
      billable: true,
      originManagedWorkflowId: 'system-parent',
      managedVersion: 4,
      workflowUid: 'uid-current',
    });
  });

  it('maps the template origin when the workflow was created from a template', async () => {
    const esClient = {
      search: jest.fn().mockResolvedValue({
        _shards: { total: 1, successful: 1, failed: 0 },
        hits: {
          hits: [
            {
              _id: 'wf-from-template',
              _source: {
                ...baseSource,
                templateSlug: 'triage-alerts',
                templateVersion: '1.2.0',
                templateOrigin: 'catalog',
                created_at: '2024-01-02T03:04:05.000Z',
                updated_at: '2024-06-07T08:09:10.000Z',
              },
            },
          ],
        },
      }),
    };
    const repository = new WorkflowRepository({
      esClient: esClient as any,
      logger: loggingSystemMock.create().get(),
    });

    const wf = await repository.getWorkflow('wf-from-template', 'default');
    expect(wf).toMatchObject({
      templateSlug: 'triage-alerts',
      templateVersion: '1.2.0',
      templateOrigin: 'catalog',
    });
  });

  it('applies managed filter in getWorkflow when managedFilter is managed', async () => {
    const esClient = {
      search: jest.fn().mockResolvedValue({
        _shards: { total: 1, successful: 1, failed: 0 },
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: {
                ...baseSource,
                created_at: '2024-01-02T03:04:05.000Z',
                updated_at: '2024-06-07T08:09:10.000Z',
              },
            },
          ],
        },
      }),
    };
    const repository = new WorkflowRepository({
      esClient: esClient as any,
      logger: loggingSystemMock.create().get(),
    });

    await repository.getWorkflow('wf-1', 'default', { managedFilter: 'managed' });

    const callArg = esClient.search.mock.calls[0][0];
    expect(callArg.query.bool.must).toEqual(expect.arrayContaining([{ term: { managed: true } }]));
  });

  it('applies unmanaged filter in getWorkflow when managedFilter is unmanaged', async () => {
    const esClient = {
      search: jest.fn().mockResolvedValue({
        _shards: { total: 1, successful: 1, failed: 0 },
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: {
                ...baseSource,
                created_at: '2024-01-02T03:04:05.000Z',
                updated_at: '2024-06-07T08:09:10.000Z',
              },
            },
          ],
        },
      }),
    };
    const repository = new WorkflowRepository({
      esClient: esClient as any,
      logger: loggingSystemMock.create().get(),
    });

    await repository.getWorkflow('wf-1', 'default', { managedFilter: 'unmanaged' });

    const callArg = esClient.search.mock.calls[0][0];
    expect(callArg.query.bool.must_not).toEqual(
      expect.arrayContaining([{ term: { managed: true } }])
    );
  });
});

describe('WorkflowRepository.isWorkflowEnabled', () => {
  it('delegates to areWorkflowsEnabled and reads the keyed flag', async () => {
    const esClient = {
      search: jest.fn().mockResolvedValue({
        _shards: { total: 1, successful: 1, failed: 0 },
        hits: {
          hits: [{ _id: 'wf-a', _source: { enabled: true, spaceId: 'default' } }],
        },
      }),
    };
    const repository = new WorkflowRepository({
      esClient: esClient as any,
      logger: loggingSystemMock.create().get(),
    });

    await expect(repository.isWorkflowEnabled('wf-a', 'default')).resolves.toBe(true);
    expect(esClient.search).toHaveBeenCalledTimes(1);
  });

  it('returns false when the workflow is missing', async () => {
    const esClient = {
      search: jest
        .fn()
        .mockResolvedValue({ _shards: { total: 1, successful: 1, failed: 0 }, hits: { hits: [] } }),
    };
    const repository = new WorkflowRepository({
      esClient: esClient as any,
      logger: loggingSystemMock.create().get(),
    });

    await expect(repository.isWorkflowEnabled('wf-a', 'default')).resolves.toBe(false);
  });

  it('returns true for global workflow when includeGlobal is true', async () => {
    const esClient = {
      search: jest.fn().mockResolvedValue({
        _shards: { total: 1, successful: 1, failed: 0 },
        hits: {
          hits: [{ _id: 'wf-a', _source: { enabled: true, spaceId: '*' } }],
        },
      }),
    };
    const repository = new WorkflowRepository({
      esClient: esClient as any,
      logger: loggingSystemMock.create().get(),
    });

    await expect(
      repository.isWorkflowEnabled('wf-a', 'default', { includeGlobal: true })
    ).resolves.toBe(true);
  });
});

describe('WorkflowRepository.isWorkflowEnabledRealtime', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const repository = new WorkflowRepository({ esClient, logger: loggingSystemMock.create().get() });

  it.each([
    [{ enabled: true, spaceId: 'default' }, true],
    [{ enabled: false, spaceId: 'default' }, false],
    [{ enabled: true, spaceId: 'other' }, false],
    [{ enabled: true, spaceId: '*' }, false],
    [{ enabled: true, spaceId: 'default', deleted_at: '2026-09-27' }, false],
  ])('checks current state and space for %j', async (source, expected) => {
    esClient.get.mockResolvedValue({ _source: source } as never);
    await expect(repository.isWorkflowEnabledRealtime('workflow', 'default')).resolves.toBe(
      expected
    );
    expect(esClient.get).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'workflow', realtime: true })
    );
    expect(esClient.search).not.toHaveBeenCalled();
  });

  it('treats a deleted workflow as disabled but propagates storage errors', async () => {
    esClient.get.mockRejectedValueOnce({ statusCode: 404 });
    await expect(repository.isWorkflowEnabledRealtime('workflow', 'default')).resolves.toBe(false);
    const error = new Error('storage unavailable');
    esClient.get.mockRejectedValueOnce(error);
    await expect(repository.isWorkflowEnabledRealtime('workflow', 'default')).rejects.toBe(error);
  });
});

describe('WorkflowRepository.isGlobalWorkflowRealtime', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const repository = new WorkflowRepository({ esClient, logger: loggingSystemMock.create().get() });

  it.each([
    [GLOBAL_WORKFLOW_SPACE_ID, true],
    ['default', false],
    [undefined, false],
  ])('a workflow in the space %s is global: %s', async (spaceId, expected) => {
    esClient.get.mockResolvedValue({ _source: { spaceId } } as never);

    await expect(repository.isGlobalWorkflowRealtime('workflow')).resolves.toBe(expected);
    expect(esClient.get).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'workflow', realtime: true })
    );
  });

  it('treats a deleted workflow as not global but propagates storage errors', async () => {
    esClient.get.mockRejectedValueOnce({ statusCode: 404 });
    await expect(repository.isGlobalWorkflowRealtime('workflow')).resolves.toBe(false);
    const error = new Error('storage unavailable');
    esClient.get.mockRejectedValueOnce(error);
    await expect(repository.isGlobalWorkflowRealtime('workflow')).rejects.toBe(error);
  });
});

describe('WorkflowRepository inherited execution admission', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const repository = new WorkflowRepository({ esClient, logger: loggingSystemMock.create().get() });
  const workflow = {
    id: 'child',
    managed: true,
    yaml: 'name: Child',
    definition: { name: 'Child', version: '1' as const, enabled: true, triggers: [], steps: [] },
  };
  const source = {
    spaceId: 'default',
    managed: true,
    yaml: workflow.yaml,
    definition: workflow.definition,
    enabled: true,
    valid: true,
  };

  it.each([
    [{}, true],
    [{ yaml: 'changed' }, true],
    [
      { definition: { ...workflow.definition, steps: [{ name: 'updated', type: 'console' }] } },
      true,
    ],
    [{ managed: false }, false],
    [{ managed: undefined }, false],
    [{ enabled: false }, false],
    [{ valid: false }, false],
    [{ spaceId: 'other' }, false],
    [{ spaceId: '*' }, true],
    [{ deleted_at: '2026-09-30' }, false],
  ])('checks eligibility without comparing content: %j', async (override, expected) => {
    esClient.get.mockResolvedValue({ _source: { ...source, ...override } } as never);
    await expect(repository.isManagedChildAdmissibleRealtime(workflow.id, 'default')).resolves.toBe(
      expected
    );
    expect(esClient.get).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'child', realtime: true })
    );
    expect(esClient.search).not.toHaveBeenCalled();
  });

  it.each([
    [{}, true],
    [{ managed: false }, false],
    [{ managed: undefined }, false],
    [{ enabled: false }, false],
    [{ valid: false }, false],
    [{ spaceId: 'other' }, false],
    [{ yaml: 'changed' }, true],
    [{ definition: { ...workflow.definition, name: 'Changed' } }, true],
    [{ deleted_at: '2026-10-06' }, false],
  ])(
    'checks global managed eligibility without comparing content: %j',
    async (override, expected) => {
      esClient.get.mockResolvedValue({
        _source: { ...source, spaceId: '*', ...override },
      } as never);
      await expect(
        repository.isManagedChildAdmissibleRealtime(workflow.id, 'default')
      ).resolves.toBe(expected);
    }
  );

  it('rejects missing children and propagates storage failures', async () => {
    esClient.get.mockRejectedValueOnce({ statusCode: 404 });
    await expect(repository.isManagedChildAdmissibleRealtime(workflow.id, 'default')).resolves.toBe(
      false
    );
    esClient.get.mockRejectedValueOnce(new Error('Unavailable'));
    await expect(
      repository.isManagedChildAdmissibleRealtime(workflow.id, 'default')
    ).rejects.toThrow('Unavailable');
  });
});

describe('WorkflowRepository.getWorkflowStatuses', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let repository: WorkflowRepository;
  let logger: ReturnType<ReturnType<typeof loggingSystemMock.create>['get']>;

  interface StoredWorkflow {
    id: string;
    spaceId?: string;
    name?: unknown;
    deleted_at?: string | null;
  }

  const mgetResponse = (workflows: Array<StoredWorkflow | { id: string; found: false }>) => ({
    docs: workflows.map((workflow) =>
      'found' in workflow
        ? { _index: WORKFLOW_INDEX_NAME, _id: workflow.id, found: false }
        : {
            _index: WORKFLOW_INDEX_NAME,
            _id: workflow.id,
            found: true,
            _source: {
              spaceId: workflow.spaceId,
              name: workflow.name,
              deleted_at: workflow.deleted_at,
            },
          }
    ),
  });

  const errorDoc = (id: string, type: string) => ({
    _index: WORKFLOW_INDEX_NAME,
    _id: id,
    error: { type, reason: 'boom' },
  });

  const requestedIds = () =>
    esClient.mget.mock.calls.map(([params]) => (params as { ids: string[] }).ids);

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    logger = loggingSystemMock.create().get();
    repository = new WorkflowRepository({ esClient, logger });
  });

  it('reads nothing for no workflows', async () => {
    await expect(repository.getWorkflowStatuses([])).resolves.toEqual(new Map());
    expect(esClient.mget).not.toHaveBeenCalled();
  });

  it('reads the workflows by id and reports each one in the space asked for', async () => {
    const signal = new AbortController().signal;
    esClient.mget.mockResolvedValue(
      mgetResponse([
        { id: 'w-1', spaceId: 'default', name: 'Nightly report' },
        { id: 'w-2', spaceId: 'marketing', name: 'Weekly digest' },
        { id: 'w-3', spaceId: 'other', name: 'In another space' },
        { id: 'w-4', spaceId: 'default', name: 'Deleted', deleted_at: '2026-10-01T00:00:00Z' },
        { id: 'w-5', spaceId: 'default', name: undefined },
        { id: 'w-6', spaceId: undefined, name: 'No space' },
        { id: 'w-7', spaceId: GLOBAL_WORKFLOW_SPACE_ID, name: 'Global' },
        { id: 'missing', found: false },
      ]) as never
    );

    const statuses = await repository.getWorkflowStatuses(
      [
        { workflowId: 'w-1', spaceId: 'default' },
        { workflowId: 'w-2', spaceId: 'marketing' },
        { workflowId: 'w-1', spaceId: 'default' },
        { workflowId: 'w-2', spaceId: 'default' },
        { workflowId: 'w-3', spaceId: 'default' },
        { workflowId: 'w-4', spaceId: 'default' },
        { workflowId: 'w-5', spaceId: 'default' },
        { workflowId: 'w-6', spaceId: 'default' },
        { workflowId: 'w-7', spaceId: 'default' },
        { workflowId: 'missing', spaceId: 'default' },
      ],
      { signal }
    );

    expect(statuses).toEqual(
      new Map([
        ['default:w-1', { status: 'present', name: 'Nightly report' }],
        ['marketing:w-2', { status: 'present', name: 'Weekly digest' }],
        ['default:w-2', { status: 'missing' }],
        ['default:w-3', { status: 'missing' }],
        ['default:w-4', { status: 'missing' }],
        ['default:w-5', { status: 'present' }],
        ['default:w-6', { status: 'unknown' }],
        ['default:w-7', { status: 'missing' }],
        ['default:missing', { status: 'missing' }],
      ])
    );
    expect(esClient.mget).toHaveBeenCalledTimes(1);
    expect(esClient.mget).toHaveBeenCalledWith(
      {
        index: WORKFLOW_INDEX_NAME,
        ids: ['w-1', 'w-2', 'w-3', 'w-4', 'w-5', 'w-6', 'w-7', 'missing'],
        _source_includes: ['name', 'spaceId', 'deleted_at'],
      },
      { signal }
    );
  });

  it('reads in chunks, one after another', async () => {
    const refs = Array.from({ length: 2500 }, (_, index) => ({
      workflowId: `w-${index}`,
      spaceId: index % 2 === 0 ? 'default' : 'marketing',
    }));
    let inFlight = 0;
    let maxInFlight = 0;
    esClient.mget.mockImplementation((async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 0));
      inFlight--;
      return mgetResponse([]);
    }) as never);

    await repository.getWorkflowStatuses(refs);

    expect(WORKFLOW_STATUSES_CHUNK_SIZE).toBe(1000);
    expect(requestedIds().map((ids) => ids.length)).toEqual([1000, 1000, 500]);
    expect(new Set(requestedIds().flat()).size).toBe(2500);
    expect(maxInFlight).toBe(1);
  });

  it('throws, starting no further chunk, once the signal is aborted', async () => {
    const controller = new AbortController();
    const refs = Array.from({ length: 2500 }, (_, index) => ({
      workflowId: `w-${index}`,
      spaceId: 'default',
    }));
    esClient.mget.mockImplementation((async () => {
      controller.abort(new Error('Timed out'));
      return mgetResponse([]);
    }) as never);

    await expect(
      repository.getWorkflowStatuses(refs, { signal: controller.signal })
    ).rejects.toThrow();
    expect(esClient.mget).toHaveBeenCalledTimes(1);
  });

  it('reads nothing when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort(new Error('Timed out'));

    await expect(
      repository.getWorkflowStatuses([{ workflowId: 'w-1', spaceId: 'default' }], {
        signal: controller.signal,
      })
    ).rejects.toThrow();
    expect(esClient.mget).not.toHaveBeenCalled();
  });

  it('reports only an unreadable workflow as unknown, and keeps its neighbours', async () => {
    esClient.mget.mockResolvedValue({
      docs: [
        errorDoc('w-1', 'shard_not_available_exception'),
        ...mgetResponse([
          { id: 'w-2', spaceId: 'default', name: 'Fine' },
          { id: 'w-3', found: false },
        ]).docs,
      ],
    } as never);

    await expect(
      repository.getWorkflowStatuses([
        { workflowId: 'w-1', spaceId: 'default' },
        { workflowId: 'w-2', spaceId: 'default' },
        { workflowId: 'w-3', spaceId: 'default' },
      ])
    ).resolves.toEqual(
      new Map([
        ['default:w-1', { status: 'unknown' }],
        ['default:w-2', { status: 'present', name: 'Fine' }],
        ['default:w-3', { status: 'missing' }],
      ])
    );
  });

  it('reports workflows as unknown, not missing, when the workflows index does not exist', async () => {
    esClient.mget.mockResolvedValue({
      docs: [errorDoc('w-1', 'index_not_found_exception')],
    } as never);

    await expect(
      repository.getWorkflowStatuses([{ workflowId: 'w-1', spaceId: 'default' }])
    ).resolves.toEqual(new Map([['default:w-1', { status: 'unknown' }]]));
  });

  it('reports a workflow the response leaves out as unknown', async () => {
    esClient.mget.mockResolvedValue(mgetResponse([]) as never);

    await expect(
      repository.getWorkflowStatuses([{ workflowId: 'w-1', spaceId: 'default' }])
    ).resolves.toEqual(new Map([['default:w-1', { status: 'unknown' }]]));
  });

  it('reports only the workflows of a failed chunk as unknown, and reads the next one', async () => {
    const refs = Array.from({ length: 1001 }, (_, index) => ({
      workflowId: `w-${index}`,
      spaceId: 'default',
    }));
    esClient.mget
      .mockRejectedValueOnce(Object.assign(new Error('boom'), { statusCode: 500 }))
      .mockResolvedValueOnce(
        mgetResponse([{ id: 'w-1000', spaceId: 'default', name: 'Last' }]) as never
      );

    const statuses = await repository.getWorkflowStatuses(refs);

    expect(statuses.get('default:w-0')).toEqual({ status: 'unknown' });
    expect(statuses.get('default:w-999')).toEqual({ status: 'unknown' });
    expect(statuses.get('default:w-1000')).toEqual({ status: 'present', name: 'Last' });
    expect(logger.warn).toHaveBeenCalledWith(
      'Could not read 1000 workflow(s) to check whether they exist: Error: boom'
    );
  });
});
