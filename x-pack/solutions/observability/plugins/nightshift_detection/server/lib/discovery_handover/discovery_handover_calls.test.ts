/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { asSpaceId } from '@kbn/core-spaces-common';
import {
  DiscoveryNotRetiredError,
  type DiscoveryHandover,
} from '@kbn/significant-events-plugin/server';
import type { EngineHealthStatus } from '../../../common/health';
import type { ReconcileRulesResponse } from '../../../common/reconcile';
import { DiscoveryHandoverCalls } from './discovery_handover_calls';

const SPACE = 'space-a';
const accountRequest = httpServerMock.createKibanaRequest();
const abortSignal = new AbortController().signal;

const handover = (state: DiscoveryHandover['state']): DiscoveryHandover => ({
  state,
  workflowIds: [],
  ruleIds: [],
  failures: [],
});

const CLEAN: ReconcileRulesResponse = {
  status: 'completed',
  run_id: 'run-1',
  created: 1,
  deleted: 0,
  enabled: 0,
  disabled: 0,
  skipped: [],
  failures: [],
  strategy_errors: [],
};

function createCalls({
  isDiscoveryEnabled = false,
  health = 'healthy',
  retireDiscovery = jest.fn(async () => handover('retired')),
  purgeDiscovery = jest.fn(async () => handover('purged')),
}: {
  isDiscoveryEnabled?: boolean;
  health?: EngineHealthStatus;
  retireDiscovery?: jest.Mock;
  purgeDiscovery?: jest.Mock;
} = {}) {
  const logger = loggingSystemMock.createLogger();
  const getHealth = jest.fn(async (_params: { spaceId: string }) => ({ status: health }));
  const calls = new DiscoveryHandoverCalls(
    { isDiscoveryEnabled, retireDiscovery, purgeDiscovery },
    { getHealth } as unknown as ConstructorParameters<typeof DiscoveryHandoverCalls>[1],
    logger
  );
  return { calls, retireDiscovery, purgeDiscovery, getHealth, logger };
}

describe('DiscoveryHandoverCalls', () => {
  describe('retireAfterEnable', () => {
    it('retires Discovery in the space once', async () => {
      const { calls, retireDiscovery } = createCalls();

      await calls.retireAfterEnable(SPACE);

      expect(retireDiscovery.mock.calls).toEqual([[{ spaceId: asSpaceId(SPACE) }]]);
    });

    it('leaves the space alone while the deployment keeps Discovery on', async () => {
      const { calls, retireDiscovery } = createCalls({ isDiscoveryEnabled: true });

      await calls.retireAfterEnable(SPACE);

      expect(retireDiscovery).not.toHaveBeenCalled();
    });

    it('logs a retire that throws instead of failing the setup', async () => {
      const { calls, logger } = createCalls({
        retireDiscovery: jest.fn(async () => {
          throw new Error('saved object read failed');
        }),
      });

      await expect(calls.retireAfterEnable(SPACE)).resolves.toBeUndefined();

      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('saved object read failed')
      );
    });
  });

  describe('advanceAfterReconcile', () => {
    const advance = (
      calls: DiscoveryHandoverCalls,
      overrides: Partial<Parameters<DiscoveryHandoverCalls['advanceAfterReconcile']>[0]> = {}
    ) =>
      calls.advanceAfterReconcile({
        accountRequest,
        spaceId: SPACE,
        reconciliation: CLEAN,
        abortSignal,
        ...overrides,
      });

    it('purges as the account once a clean reconciliation ends with the engine healthy, without retiring', async () => {
      const { calls, purgeDiscovery, retireDiscovery } = createCalls();

      await advance(calls);

      expect(purgeDiscovery.mock.calls).toEqual([
        [{ request: accountRequest, spaceId: asSpaceId(SPACE) }],
      ]);
      expect(retireDiscovery).not.toHaveBeenCalled();
    });

    it('retires a space the purge finds not retired yet, and purges it only on a later reconciliation', async () => {
      const { calls, purgeDiscovery, retireDiscovery } = createCalls({
        purgeDiscovery: jest.fn(async () => {
          throw new DiscoveryNotRetiredError(asSpaceId(SPACE), 'active');
        }),
      });

      await advance(calls);

      expect(purgeDiscovery).toHaveBeenCalledTimes(1);
      expect(retireDiscovery.mock.calls).toEqual([[{ spaceId: asSpaceId(SPACE) }]]);
    });

    it('retires, and does not purge, while the engine is not healthy in the space', async () => {
      const { calls, purgeDiscovery, retireDiscovery, getHealth } = createCalls({
        health: 'stalled',
      });

      await advance(calls);

      expect(getHealth).toHaveBeenCalledWith(expect.objectContaining({ spaceId: SPACE }));
      expect(purgeDiscovery).not.toHaveBeenCalled();
      expect(retireDiscovery).toHaveBeenCalledTimes(1);
    });

    it.each<
      [
        string,
        Partial<Parameters<DiscoveryHandoverCalls['advanceAfterReconcile']>[0]> & {
          isDiscoveryEnabled?: boolean;
        },
      ]
    >([
      [
        'a failed operation',
        {
          reconciliation: {
            ...CLEAN,
            failures: [{ rule_id: 'r1', operation: 'create', message: 'boom' }],
          },
        },
      ],
      [
        'a strategy error',
        { reconciliation: { ...CLEAN, strategy_errors: [{ strategy: 's', message: 'boom' }] } },
      ],
      [
        'a rule skipped for the budget',
        { reconciliation: { ...CLEAN, skipped: [{ rule_id: 'r1', reason: 'budget spent' }] } },
      ],
      ['another reconciliation holding the space', { reconciliation: { status: 'busy' } }],
      ['an aborted reconcile call', { abortSignal: AbortSignal.abort() }],
      ['a deployment that keeps Discovery on', { isDiscoveryEnabled: true }],
    ])('neither retires nor purges after %s', async (_, { isDiscoveryEnabled, ...overrides }) => {
      const { calls, purgeDiscovery, retireDiscovery } = createCalls({ isDiscoveryEnabled });

      await advance(calls, overrides);

      expect(purgeDiscovery).not.toHaveBeenCalled();
      expect(retireDiscovery).not.toHaveBeenCalled();
    });

    it.each([
      [
        'a purge that throws',
        { purgeDiscovery: jest.fn(async () => Promise.reject(new Error('alerting is down'))) },
      ],
      [
        'a retire that throws',
        {
          health: 'stalled' as const,
          retireDiscovery: jest.fn(async () =>
            Promise.reject(new Error('saved object read failed'))
          ),
        },
      ],
    ])('does not fail the reconciliation on %s', async (_, options) => {
      const { calls, logger } = createCalls(options);

      await expect(advance(calls)).resolves.toBeUndefined();

      expect(logger.warn).toHaveBeenCalled();
    });
  });
});
