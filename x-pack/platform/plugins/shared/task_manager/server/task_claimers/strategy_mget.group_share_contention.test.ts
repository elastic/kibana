/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';
import { claimAvailableTasksMget } from './strategy_mget';
import type { TaskClaimerOpts } from '.';
import { asUnlimited } from '../queries/task_claiming';
import { TaskTypeDictionary } from '../task_type_dictionary';
import { ClaimGroupResolver } from './lib/claim_groups';
import { taskStoreMock } from '../task_store.mock';
import { mockLogger } from '../test_utils';
import { TaskPartitioner } from '../lib/task_partitioner';
import {
  createDiscoveryServiceMock,
  createFindSO,
} from '../kibana_discovery_service/mock_kibana_discovery_service';
import type { TaskClaim } from '../task_events';

// PoC: this suite exercises the per-node claim fairness contention state in strategy_mget.ts
// (groupShareContended). That state lives at module scope, so this file keeps every scenario
// in a single test with sequential claim cycles rather than splitting into separate `it`s,
// which would otherwise interfere with each other's state.

const logger = mockLogger();

const discoveryServiceMock = createDiscoveryServiceMock('test');
discoveryServiceMock.getActiveKibanaNodes.mockResolvedValue([
  createFindSO('test', '2024-08-10T10:00:00.000Z'),
]);

function buildOpts(capacity: number): TaskClaimerOpts {
  const definitions = new TaskTypeDictionary(logger);
  definitions.registerTaskDefinitions({
    a1: { title: 'a1', createTaskRunner: jest.fn() },
    a2: { title: 'a2', createTaskRunner: jest.fn() },
    b1: { title: 'b1', createTaskRunner: jest.fn() },
  });

  const claimGroupResolver = new ClaimGroupResolver({
    a: { prefixes: ['a1', 'a2'] },
    b: { prefixes: ['b1'] },
  });

  const taskPartitioner = new TaskPartitioner({
    podName: 'test',
    kibanaDiscoveryService: discoveryServiceMock,
    kibanasPerPartition: 2,
    logger,
  });
  jest.spyOn(taskPartitioner, 'getPartitions').mockResolvedValue([]);

  return {
    getCapacity: () => capacity,
    claimOwnershipUntil: new Date(),
    batches: [asUnlimited(new Set(['a1', 'a2', 'b1']))],
    events$: new Subject<TaskClaim>(),
    taskStore: taskStoreMock.create(),
    definitions,
    excludedTaskTypes: [],
    taskMaxAttempts: {},
    logger,
    taskPartitioner,
    claimGroupResolver,
    getUsedCapacityByGroup: () => 0,
  };
}

// capacity 2, TaskCost.Tiny (1) * SIZE_MULTIPLIER_FOR_TASK_FETCH (4) = page size of 8
const PAGE_SIZE = 8;

function mockMsearchOnce(taskStore: TaskClaimerOpts['taskStore'], rawHitCounts: number[]) {
  (taskStore.msearch as jest.Mock).mockResolvedValueOnce({
    docs: [],
    versionMap: new Map(),
    rawHitCounts,
  });
}

describe('claim fairness group contention', () => {
  it('switches to per-group searches once a cycle is full, and back on the first cycle that is not', async () => {
    const opts = buildOpts(2);
    const msearch = opts.taskStore.msearch as jest.Mock;

    // cycle 1: not contended yet, a single search is issued; it comes back full
    mockMsearchOnce(opts.taskStore, [PAGE_SIZE]);
    await claimAvailableTasksMget(opts);
    expect(msearch.mock.calls[0][0]).toHaveLength(1);

    // cycle 2: now contended, one search per group (a, b) is issued instead; still full
    mockMsearchOnce(opts.taskStore, [PAGE_SIZE, 0]);
    await claimAvailableTasksMget(opts);
    expect(msearch.mock.calls[1][0]).toHaveLength(2);
    const groupSearchTypes = msearch.mock.calls[1][0].map((search: { query: unknown }) =>
      JSON.stringify(search.query)
    );
    expect(groupSearchTypes[0]).toContain('a1');
    expect(groupSearchTypes[0]).toContain('a2');
    expect(groupSearchTypes[1]).toContain('b1');

    // cycle 3: still contended, combined hits below page size; the single search returns right
    // away, since the per-group searches cover exactly the same types it would
    mockMsearchOnce(opts.taskStore, [1, 0]);
    await claimAvailableTasksMget(opts);
    expect(msearch.mock.calls[2][0]).toHaveLength(2); // this cycle still used the per-group searches

    // cycle 4: back to a single search
    mockMsearchOnce(opts.taskStore, [1]);
    await claimAvailableTasksMget(opts);
    expect(msearch.mock.calls[3][0]).toHaveLength(1);
  });
});
