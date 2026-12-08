/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { Meter } from '@opentelemetry/api';

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type {
  ResolvedServiceAccountWorkload,
  ServiceAccountBoundWorkloadRef,
  ServiceAccountWorkloadBinding,
} from '@kbn/core-security-server';
import { securityServiceMock } from '@kbn/core-security-server-mocks';
import type { MockedLogger } from '@kbn/logging-mocks';

import type { WorkloadBindingCoordinates } from './binding_saved_object';
import { getWorkloadBindingId } from './binding_saved_object';
import type { StaleBindingReaperState } from './stale_binding_reaper';
import { StaleBindingReaper } from './stale_binding_reaper';
import type { WorkloadBindingVerification } from './workload_binding_store';
import { auditServiceMock } from '../../audit/mocks';
import { securityMock } from '../../mocks';
import { BINDING_CLOCK_SKEW_TOLERANCE_MS } from '../credentials';
import type { ServiceAccountLookup } from '../types';

const NOW = Date.parse('2026-10-26T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const GRACE = DAY;
const RETIRED_TYPE_GRACE = 7 * DAY;
const OLD = new Date(NOW - 2 * DAY).toISOString();

interface StoredBinding extends ServiceAccountWorkloadBinding {
  bindingKey?: string;
  integrityFailed?: boolean;
  version?: string;
}

const binding = (workloadId: string, overrides: Partial<StoredBinding> = {}): StoredBinding => {
  const coordinates = {
    pluginId: 'workflows',
    workloadType: 'workflow',
    workloadId,
    spaceId: 'default',
    ...overrides,
  };
  return {
    ...coordinates,
    serviceAccountId: 'sa-1',
    boundBy: { type: 'user', username: 'elastic' },
    boundAt: OLD,
    bindingKey: getWorkloadBindingId(coordinates),
    ...overrides,
  };
};

/**
 * Bindings in memory, read the way the real store reads them: by binding key, after the cursor,
 * before the cutoff. Hooks let a test change a binding between the reads the reaper makes.
 */
class InMemoryStore {
  readonly bindings = new Map<string, StoredBinding>();
  readonly deleted: string[] = [];
  beforeVerify?: (coordinates: WorkloadBindingCoordinates) => void | Promise<void>;
  afterVerify?: (coordinates: WorkloadBindingCoordinates) => void;
  private nextVersion = 1;

  add(...bindings: StoredBinding[]) {
    for (const stored of bindings) {
      this.bindings.set(getWorkloadBindingId(stored), {
        ...stored,
        version: String(this.nextVersion++),
      });
    }
    return this;
  }

  findPageForSweep = jest.fn(
    async ({ cutoff, afterKey, size }: { cutoff: string; afterKey?: string; size: number }) => {
      const page = [...this.bindings.values()]
        .flatMap(({ bindingKey, integrityFailed, version, ...rest }) =>
          bindingKey !== undefined ? [{ bindingKey, read: rest }] : []
        )
        .filter(({ read: { boundAt } }) => boundAt < cutoff)
        .filter(({ bindingKey }) => afterKey === undefined || bindingKey > afterKey)
        .sort((a, b) => (a.bindingKey < b.bindingKey ? -1 : 1))
        .slice(0, size);
      return page.map(({ read, bindingKey }) => ({ binding: read, sortKey: bindingKey }));
    }
  );

  findUnkeyedPage = jest.fn(async ({ cutoff, size }: { cutoff: string; size: number }) =>
    [...this.bindings.values()]
      .filter(({ bindingKey, boundAt }) => bindingKey === undefined && boundAt < cutoff)
      .slice(0, size)
      .map(({ bindingKey, integrityFailed, version, ...rest }) => rest)
  );

  verifyUnchanged = jest.fn(
    async (
      coordinates: WorkloadBindingCoordinates,
      expected: Pick<ServiceAccountWorkloadBinding, 'serviceAccountId' | 'boundAt'>
    ): Promise<WorkloadBindingVerification> => {
      await this.beforeVerify?.(coordinates);
      const stored = this.bindings.get(getWorkloadBindingId(coordinates));
      let result: WorkloadBindingVerification;
      if (!stored) {
        result = 'absent';
      } else if (stored.integrityFailed) {
        result = 'integrity_failed';
      } else if (
        stored.serviceAccountId !== expected.serviceAccountId ||
        stored.boundAt !== expected.boundAt
      ) {
        result = 'changed';
      } else if (!stored.version) {
        result = 'unverified';
      } else {
        result = { status: 'verified', version: stored.version };
      }
      this.afterVerify?.(coordinates);
      return result;
    }
  );

  setBindingKey = jest.fn(async (coordinates: WorkloadBindingCoordinates) => {
    const stored = this.bindings.get(getWorkloadBindingId(coordinates));
    if (stored) {
      stored.bindingKey = getWorkloadBindingId(coordinates);
    }
    return stored !== undefined;
  });

  delete = jest.fn(async (coordinates: WorkloadBindingCoordinates, version: string) => {
    const id = getWorkloadBindingId(coordinates);
    const stored = this.bindings.get(id);
    if (!stored) {
      return false;
    }
    if (stored.version !== version) {
      throw SavedObjectsErrorHelpers.createConflictError(
        'service-account-workload-binding',
        id,
        'version conflict'
      );
    }
    this.bindings.delete(id);
    this.deleted.push(coordinates.workloadId);
    return true;
  });
}

/** A meter whose counters record into jest mocks, keyed by metric name. */
const createMeterMock = () => {
  const counters = new Map<string, { add: jest.Mock }>();
  const meter = {
    createCounter: jest.fn((name: string) => {
      const counter = { add: jest.fn() };
      counters.set(name, counter);
      return counter;
    }),
  };
  const added = (name: string) =>
    counters.get(`kibana.security.service_accounts.workload_bindings.${name}`)?.add.mock.calls ??
    [];
  return { meter: meter as unknown as Meter, added };
};

const EMPTY_STATE: StaleBindingReaperState = { firstSeenRetired: {} };
const WORKFLOW_TYPE_KEY = JSON.stringify(['workflows', 'workflow']);
const RETIRED_WORKFLOW_TYPE = [{ pluginId: 'workflows', workloadType: 'workflow' }] as const;

describe('StaleBindingReaper', () => {
  let store: InMemoryStore;
  let accounts: Map<string, ServiceAccountLookup>;
  let workloads: Map<string, ResolvedServiceAccountWorkload>;
  let registeredTypes: Set<string>;
  let backend: { lookupAccountAsInternalUser: jest.Mock };
  let workloadTypes: ReturnType<typeof securityServiceMock.createDelegateHandle>['serviceAccounts'];
  let uiWorkloadTypes: ReturnType<
    typeof securityServiceMock.createDelegateHandle
  >['serviceAccounts'];
  let audit: ReturnType<typeof auditServiceMock.create>;
  let logger: MockedLogger;
  let meterMock: ReturnType<typeof createMeterMock>;
  let now: number;

  const createReaper = (
    overrides: Partial<ConstructorParameters<typeof StaleBindingReaper>[0]> = {}
  ) =>
    new StaleBindingReaper({
      logger,
      store,
      backend,
      workloadTypes,
      audit,
      gracePeriodMs: GRACE,
      retiredTypeGracePeriodMs: RETIRED_TYPE_GRACE,
      dryRun: false,
      now: () => now,
      meter: meterMock.meter,
      ...overrides,
    });

  const run = async (state: StaleBindingReaperState = EMPTY_STATE, signal?: AbortSignal) =>
    (await createReaper().run(state, signal ?? new AbortController().signal)).state;

  const auditedUnbinds = () =>
    jest.mocked(audit.withoutRequest.log).mock.calls.map(([event]) => ({
      message: event?.message,
      workload: event?.kibana?.workload?.id,
      spaceId: event?.kibana?.space_id,
      account: event?.user?.target?.id,
    }));

  beforeEach(() => {
    now = NOW;
    store = new InMemoryStore();
    accounts = new Map();
    workloads = new Map();
    registeredTypes = new Set([WORKFLOW_TYPE_KEY]);
    backend = {
      lookupAccountAsInternalUser: jest.fn(
        async (id: string): Promise<ServiceAccountLookup> =>
          accounts.get(id) ?? { status: 'present' }
      ),
    };
    workloadTypes = securityServiceMock.createDelegateHandle().serviceAccounts;
    workloadTypes.getWorkloadTypeName.mockImplementation((pluginId, workloadType) =>
      registeredTypes.has(JSON.stringify([pluginId, workloadType])) ? 'Type' : undefined
    );
    workloadTypes.resolveBoundWorkloads.mockImplementation(
      async (bindings: ReadonlyArray<ServiceAccountBoundWorkloadRef>) =>
        bindings.map(
          ({ workloadId }) => workloads.get(workloadId) ?? { status: 'present' as const }
        )
    );
    uiWorkloadTypes = securityServiceMock.createDelegateHandle().serviceAccounts;
    audit = auditServiceMock.create();
    logger = loggingSystemMock.createLogger();
    meterMock = createMeterMock();
  });

  describe('decision table', () => {
    it('removes a binding whose service account is gone', async () => {
      store.add(binding('w-1', { serviceAccountId: 'gone' }), binding('w-2'));
      accounts.set('gone', { status: 'missing' });

      await run();

      expect(store.deleted).toEqual(['w-1']);
      expect(auditedUnbinds()).toEqual([
        {
          message:
            'Kibana has unbound service account [id=gone] from workload [workflows/workflow/w-1], because the service account no longer exists',
          workload: 'w-1',
          spaceId: 'default',
          account: 'gone',
        },
      ]);
      expect(meterMock.added('reaped')).toEqual([
        [
          1,
          {
            'kibana.service_account.binding_cleanup.reason': 'service_account_missing',
            'kibana.service_account.binding_cleanup.dry_run': false,
          },
        ],
      ]);
    });

    it('removes only the bindings made before an account was created again with the same ID', async () => {
      const createdAt = NOW - 3 * DAY;
      store.add(
        binding('earlier', { boundAt: new Date(createdAt - HOUR).toISOString() }),
        binding('later', { boundAt: new Date(createdAt + HOUR).toISOString() }),
        binding('within-skew', {
          boundAt: new Date(createdAt - BINDING_CLOCK_SKEW_TOLERANCE_MS).toISOString(),
        }),
        binding('past-skew', {
          boundAt: new Date(createdAt - BINDING_CLOCK_SKEW_TOLERANCE_MS - 1).toISOString(),
        })
      );
      accounts.set('sa-1', {
        status: 'present',
        credentialCreatedAt: new Date(createdAt).toISOString(),
      });

      await run();

      expect([...store.deleted].sort()).toEqual(['earlier', 'past-skew']);
      expect(auditedUnbinds()[0].message).toContain(
        'because the service account was deleted and created again since the bind'
      );
      // Looked up once, and compared with each binding's own bind time.
      expect(backend.lookupAccountAsInternalUser).toHaveBeenCalledTimes(1);
    });

    it('keeps a binding when its account creation time does not parse', async () => {
      store.add(binding('w-1'));
      accounts.set('sa-1', { status: 'present', credentialCreatedAt: 'not a date' });

      await run();

      expect(store.deleted).toEqual([]);
    });

    it('keeps a binding when its bind time does not parse', async () => {
      // Sorts before the sweep cutoff, so the sweep still reads it.
      store.add(binding('w-1', { boundAt: '2000-13-45T00:00:00.000Z' }));
      accounts.set('sa-1', { status: 'present', credentialCreatedAt: new Date(NOW).toISOString() });

      await run();

      expect(store.deleted).toEqual([]);
    });

    it('removes a binding whose workload its type reports missing', async () => {
      store.add(binding('gone'), binding('here'));
      workloads.set('gone', { status: 'missing' });

      await run();

      expect(store.deleted).toEqual(['gone']);
      expect(workloadTypes.resolveBoundWorkloads).toHaveBeenCalledWith(expect.any(Array), {
        signal: expect.any(AbortSignal),
        purpose: 'cleanup',
      });
    });

    it('keeps a binding when a UI node registers its type but the background node does not', async () => {
      uiWorkloadTypes.getWorkloadTypeName.mockReturnValue('Workflow');
      registeredTypes.clear();
      store.add(binding('w-1'));
      const agedClock = new Date(NOW - 30 * DAY).toISOString();

      expect(uiWorkloadTypes.getWorkloadTypeName('workflows', 'workflow')).toBe('Workflow');
      expect(workloadTypes.getWorkloadTypeName('workflows', 'workflow')).toBeUndefined();

      const next = await run({ firstSeenRetired: { [WORKFLOW_TYPE_KEY]: agedClock } });

      expect(store.deleted).toEqual([]);
      expect(store.verifyUnchanged).not.toHaveBeenCalled();
      expect(workloadTypes.resolveBoundWorkloads).not.toHaveBeenCalled();
      expect(audit.withoutRequest.log).not.toHaveBeenCalled();
      expect(next.firstSeenRetired).toEqual({});
    });

    it('starts a fresh clock before removing a binding of an explicitly retired type', async () => {
      registeredTypes.clear();
      store.add(binding('w-1'));
      const reaper = () =>
        createReaper({
          retiredWorkloadTypes: RETIRED_WORKFLOW_TYPE,
        });

      const { state: first } = await reaper().run(EMPTY_STATE, new AbortController().signal);
      expect(store.deleted).toEqual([]);
      expect(first.firstSeenRetired).toEqual({
        [WORKFLOW_TYPE_KEY]: new Date(NOW).toISOString(),
      });

      now = NOW + RETIRED_TYPE_GRACE;
      const { state: second } = await reaper().run(first, new AbortController().signal);
      expect(store.deleted).toEqual([]);

      now = NOW + RETIRED_TYPE_GRACE + 1;
      await reaper().run(second, new AbortController().signal);
      expect(store.deleted).toEqual(['w-1']);
      expect(auditedUnbinds()[0].message).toContain(
        'because no plugin registers the workload type any more'
      );
    });

    it('still removes a missing account when the workload type is not registered on this node', async () => {
      registeredTypes.clear();
      store.add(binding('live'), binding('missing-account', { serviceAccountId: 'gone' }));
      accounts.set('gone', { status: 'missing' });

      await run();

      expect(store.deleted).toEqual(['missing-account']);
      expect(store.verifyUnchanged).toHaveBeenCalledTimes(1);
      expect(workloadTypes.resolveBoundWorkloads).not.toHaveBeenCalled();
      expect(meterMock.added('reaped')).toEqual([
        [
          1,
          {
            'kibana.service_account.binding_cleanup.reason': 'service_account_missing',
            'kibana.service_account.binding_cleanup.dry_run': false,
          },
        ],
      ]);
    });

    it('does not include a local registry miss in dry-run candidate counts', async () => {
      registeredTypes.clear();
      store.add(binding('live'), binding('missing-account', { serviceAccountId: 'gone' }));
      accounts.set('gone', { status: 'missing' });
      const agedClock = new Date(NOW - 30 * DAY).toISOString();

      await createReaper({ dryRun: true }).run(
        { firstSeenRetired: { [WORKFLOW_TYPE_KEY]: agedClock } },
        new AbortController().signal
      );

      expect(store.delete).not.toHaveBeenCalled();
      expect(store.verifyUnchanged).toHaveBeenCalledTimes(1);
      expect(meterMock.added('reaped')).toEqual([
        [
          1,
          {
            'kibana.service_account.binding_cleanup.reason': 'service_account_missing',
            'kibana.service_account.binding_cleanup.dry_run': true,
          },
        ],
      ]);
      expect(audit.withoutRequest.log).not.toHaveBeenCalled();
    });

    it('names the account reason first when several apply', async () => {
      store.add(binding('w-1', { serviceAccountId: 'gone' }));
      accounts.set('gone', { status: 'missing' });
      workloads.set('w-1', { status: 'missing' });

      await run();

      expect(meterMock.added('reaped')[0][1]).toMatchObject({
        'kibana.service_account.binding_cleanup.reason': 'service_account_missing',
      });
    });

    it('still removes a missing workload when its account could not be looked up', async () => {
      store.add(binding('w-1'));
      accounts.set('sa-1', { status: 'unknown' });
      workloads.set('w-1', { status: 'missing' });

      await run();

      expect(store.deleted).toEqual(['w-1']);
      expect(meterMock.added('account_lookup.unknown')).toEqual([[1]]);
    });

    it('still removes a binding of a gone account when its workload could not be checked', async () => {
      store.add(binding('w-1'));
      accounts.set('sa-1', { status: 'missing' });
      workloads.set('w-1', { status: 'unknown' });

      await run();

      expect(store.deleted).toEqual(['w-1']);
    });

    it('keeps a binding when nothing shows it is stale', async () => {
      store.add(binding('w-1'), binding('w-2'));
      accounts.set('sa-1', { status: 'unknown' });
      workloads.set('w-1', { status: 'unknown' });

      await run();

      expect(store.deleted).toEqual([]);
      expect(store.verifyUnchanged).not.toHaveBeenCalled();
      expect(audit.withoutRequest.log).not.toHaveBeenCalled();
    });
  });

  it('only reads bindings made before the grace period', async () => {
    await run();

    expect(store.findPageForSweep).toHaveBeenCalledWith({
      cutoff: new Date(NOW - GRACE).toISOString(),
      afterKey: undefined,
      size: 100,
    });
    expect(store.findUnkeyedPage).toHaveBeenCalledWith({
      cutoff: new Date(NOW - GRACE).toISOString(),
      size: 100,
    });
  });

  describe('bindings without a binding key', () => {
    const unkeyed = (workloadId: string, overrides: Partial<StoredBinding> = {}) => ({
      ...binding(workloadId, overrides),
      bindingKey: undefined,
    });

    it('gives them their key, so the sweep reads them in the same run', async () => {
      store.add(unkeyed('unkeyed', { serviceAccountId: 'gone' }));
      accounts.set('gone', { status: 'missing' });

      await run();

      expect(store.setBindingKey).toHaveBeenCalledTimes(1);
      expect(store.deleted).toEqual(['unkeyed']);
    });

    it('gets through more than a page of them, even when the first page is all live', async () => {
      store.add(...Array.from({ length: 100 }, (_, index) => unkeyed(`live-${index}`)));
      store.add(unkeyed('stale', { serviceAccountId: 'gone' }));
      accounts.set('gone', { status: 'missing' });

      let state = await run();
      expect(store.deleted).toEqual([]);
      state = await run(state);
      await run(state);

      expect(store.deleted).toEqual(['stale']);
      expect([...store.bindings.values()].every(({ bindingKey }) => bindingKey)).toBe(true);
    });

    it('leaves a binding unkeyed when its write fails, and goes on with the rest', async () => {
      store.add(unkeyed('w-1'), unkeyed('w-2'));
      store.setBindingKey.mockRejectedValueOnce(new Error('unavailable'));

      await run();

      expect(
        [...store.bindings.values()].filter(({ bindingKey }) => bindingKey === undefined)
      ).toHaveLength(1);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Unable to add a binding key to the binding of workload')
      );
    });
  });

  it('keeps clocks only for types that remain explicitly retired', async () => {
    const otherKey = JSON.stringify(['other', 'job']);

    const { state } = await createReaper({
      retiredWorkloadTypes: [{ pluginId: 'other', workloadType: 'job' }],
    }).run(
      {
        firstSeenRetired: {
          [WORKFLOW_TYPE_KEY]: new Date(NOW - 30 * DAY).toISOString(),
          [otherKey]: new Date(NOW - DAY).toISOString(),
          'not json': new Date(NOW).toISOString(),
        },
      },
      new AbortController().signal
    );

    expect(state.firstSeenRetired).toEqual({ [otherKey]: new Date(NOW - DAY).toISOString() });
  });

  describe('sweep', () => {
    const addMany = (count: number) =>
      store.add(...Array.from({ length: count }, (_, index) => binding(`w-${index}`)));

    const resolvedIds = () =>
      workloadTypes.resolveBoundWorkloads.mock.calls.flatMap(([bindings]) =>
        bindings.map(({ workloadId }) => workloadId)
      );

    it('reads at most the scan budget per run, and resumes after the last page it finished', async () => {
      // All made at the same time, so only the binding key orders them.
      addMany(1500);

      const first = await run();
      expect(resolvedIds()).toHaveLength(1000);
      expect(first.sweep).toEqual({
        cutoff: new Date(NOW - GRACE).toISOString(),
        afterKey: expect.any(String),
      });

      const second = await run(first);
      expect(second.sweep).toBeUndefined();
      expect(resolvedIds()).toHaveLength(1500);
      expect(new Set(resolvedIds()).size).toBe(1500);
      expect(logger.info).toHaveBeenCalledWith(
        `Finished a pass over service account workload bindings made before [${new Date(
          NOW - GRACE
        ).toISOString()}].`
      );
    });

    it('applies a longer grace period on resume without reopening the pass when it gets shorter', async () => {
      const old = new Date(NOW - 8 * DAY).toISOString();
      const cutoff = new Date(NOW - 7 * DAY).toISOString();
      accounts.set('gone', { status: 'missing' });
      store.add(
        binding('first', { bindingKey: 'a', boundAt: old }),
        binding('young', { bindingKey: 'b', serviceAccountId: 'gone' }),
        binding('boundary', { bindingKey: 'c', serviceAccountId: 'gone', boundAt: cutoff }),
        binding('last', { bindingKey: 'd', boundAt: old })
      );
      const runOne = async (gracePeriodMs: number, state: StaleBindingReaperState) =>
        (
          await createReaper({ gracePeriodMs, limits: { scanBudget: 1 } }).run(
            state,
            new AbortController().signal
          )
        ).state;

      const first = await runOne(DAY, EMPTY_STATE);
      expect(first.sweep?.afterKey).toBe('a');
      store.add(binding('legacy', { bindingKey: undefined, serviceAccountId: 'gone' }));
      const second = await runOne(7 * DAY, first);
      expect(store.findUnkeyedPage).toHaveBeenLastCalledWith(expect.objectContaining({ cutoff }));
      expect(store.findPageForSweep).toHaveBeenLastCalledWith({ afterKey: 'a', cutoff, size: 1 });
      expect(second.sweep).toEqual({ cutoff, afterKey: 'd' });

      const finished = await runOne(DAY, second);
      expect(store.findPageForSweep).toHaveBeenLastCalledWith({ afterKey: 'd', cutoff, size: 1 });
      expect(finished.sweep).toBeUndefined();
      expect(store.deleted).toEqual([]);
      expect(store.setBindingKey).not.toHaveBeenCalled();
      await run(finished);
      expect(store.deleted.sort()).toEqual(['boundary', 'legacy', 'young']);
    });

    it('keeps the cutoff of a pass in progress, and leaves bindings made since to the next pass', async () => {
      addMany(1500);
      const first = await run();

      // Made after the first cutoff, and old enough for the second run's own cutoff.
      now = NOW + 2 * DAY;
      store.add(binding('late', { boundAt: new Date(NOW).toISOString() }));
      workloads.set('late', { status: 'missing' });

      const second = await run(first);
      expect(second.sweep).toBeUndefined();
      expect(store.deleted).toEqual([]);

      const third = await run(second);
      expect(third.sweep).toBeDefined();
      expect(store.deleted).toEqual(['late']);
    });

    const gatewayError = (statusCode: number) =>
      SavedObjectsErrorHelpers.decorateGeneralError(
        new errors.ResponseError(
          securityMock.createApiResponse({ statusCode, body: { error: 'search failed' } })
        )
      );

    it.each([
      [
        'unavailable',
        SavedObjectsErrorHelpers.decorateEsUnavailableError(new Error('search unavailable')),
      ],
      ['502 from a gateway', gatewayError(502)],
      ['504 from a gateway', gatewayError(504)],
    ] as const)(
      'returns a recoverable page error (%s) with the latest cursor and retirement observations',
      async (_description, error) => {
        const cutoff = new Date(NOW - GRACE).toISOString();
        const row = binding('seen');
        store.findPageForSweep
          .mockResolvedValueOnce([{ binding: row, sortKey: 'stored-key' }])
          .mockRejectedValueOnce(error);
        const result = await createReaper({
          retiredWorkloadTypes: RETIRED_WORKFLOW_TYPE,
          limits: { pageSize: 1 },
        }).run(EMPTY_STATE, new AbortController().signal);
        expect(result).toEqual({
          error,
          state: {
            sweep: { cutoff, afterKey: 'stored-key' },
            firstSeenRetired: { [WORKFLOW_TYPE_KEY]: new Date(NOW).toISOString() },
          },
        });
        expect(store.findPageForSweep).toHaveBeenLastCalledWith({
          cutoff,
          afterKey: 'stored-key',
          size: 1,
        });
      }
    );

    it('does not treat every general Elasticsearch error as retryable', async () => {
      const error = gatewayError(500);
      store.findPageForSweep.mockRejectedValueOnce(error);
      await expect(createReaper().run(EMPTY_STATE, new AbortController().signal)).rejects.toBe(
        error
      );
    });

    describe('when the run reaches its time budget', () => {
      beforeEach(() => {
        jest.useFakeTimers();
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      it('stops, returns its progress, and reads the unfinished group again next time', async () => {
        addMany(300);
        let calls = 0;
        workloadTypes.resolveBoundWorkloads.mockImplementation(async (bindings, options) => {
          calls++;
          if (calls === 3) {
            // Hangs until the run's signal aborts.
            await new Promise((resolve) =>
              options?.signal?.addEventListener('abort', resolve, { once: true })
            );
            return bindings.map(() => ({ status: 'unknown' as const }));
          }
          return bindings.map(() => ({ status: 'present' as const }));
        });

        const pending = createReaper().run(EMPTY_STATE, new AbortController().signal);
        await jest.advanceTimersByTimeAsync(2 * 60 * 1000);
        const { state } = await pending;

        const pages = workloadTypes.resolveBoundWorkloads.mock.calls.map(([bindings]) => bindings);
        expect(state.sweep?.afterKey).toBe(getWorkloadBindingId(pages[1][pages[1].length - 1]));
        expect(jest.getTimerCount()).toBe(0);

        await createReaper().run(state, new AbortController().signal);
        const replayed = workloadTypes.resolveBoundWorkloads.mock.calls[3][0];
        expect(replayed).toEqual(pages[2]);
      });

      it('progresses within 100-hit search pages over successive slow dry runs', async () => {
        store.add(
          ...Array.from({ length: 205 }, (_, i) =>
            binding(`job-${i}`, {
              serviceAccountId: `account-${i}`,
              bindingKey: String(i).padStart(3, '0'),
            })
          )
        );
        const delay = () => new Promise<void>((resolve) => setTimeout(resolve, 6500));
        backend.lookupAccountAsInternalUser.mockImplementation(async () => {
          await delay();
          return { status: 'missing' };
        });
        store.beforeVerify = delay;
        const reaper = createReaper({ dryRun: true });
        let state = EMPTY_STATE;
        for (const expected of ['089', '179', undefined]) {
          const pending = reaper.run(state, new AbortController().signal);
          await jest.advanceTimersByTimeAsync(120_000);
          ({ state } = await pending);
          expect(state.sweep?.afterKey).toBe(expected);
          await jest.advanceTimersByTimeAsync(10_000);
        }
        expect(store.findPageForSweep).toHaveBeenCalledTimes(3);
        expect(store.findPageForSweep.mock.calls.map(([{ size }]) => size)).toEqual([
          100, 100, 100,
        ]);
        expect(
          new Set(store.verifyUnchanged.mock.calls.map(([coords]) => coords.workloadId)).size
        ).toBe(205);
        expect(store.delete).not.toHaveBeenCalled();
      });

      it('resumes with smaller groups when ten 11-second account reads time out before workload resolution', async () => {
        const jobs = Array.from({ length: 11 }, (_, i) => `job-${String(i).padStart(2, '0')}`);
        store.add(...jobs.map((id) => binding(id, { bindingKey: id, serviceAccountId: id })));
        let active = 0;
        let peak = 0;
        const observe = async <T>(call: () => Promise<T>): Promise<T> => {
          active++;
          peak = Math.max(peak, active);
          try {
            return await call();
          } finally {
            active--;
          }
        };
        backend.lookupAccountAsInternalUser.mockImplementation(() =>
          observe(async () => {
            await new Promise<void>((resolve) => setTimeout(resolve, 11_000));
            return { status: 'present' };
          })
        );
        workloadTypes.resolveBoundWorkloads.mockImplementation((bindings) =>
          observe(async () =>
            bindings.map(({ workloadId }) => ({
              status:
                workloadId === jobs[0] || workloadId === jobs[10]
                  ? ('missing' as const)
                  : ('present' as const),
            }))
          )
        );
        const verify = store.verifyUnchanged;
        store.verifyUnchanged = jest.fn((coords, expected) =>
          observe(() => verify(coords, expected))
        );
        const remove = store.delete;
        store.delete = jest.fn((coords, version) => observe(() => remove(coords, version)));

        const first = createReaper().run(EMPTY_STATE, new AbortController().signal);
        await jest.advanceTimersByTimeAsync(10_000);
        const { state } = await first;
        expect(state.sweep).toEqual({
          cutoff: new Date(NOW - GRACE).toISOString(),
          retryWithHeadroom: true,
        });
        expect(active).toBe(10);
        expect(workloadTypes.resolveBoundWorkloads).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1000);
        expect(active).toBe(0);

        // Another node can claim the retry. Only the persisted state survives.
        const retry = createReaper().run(state, new AbortController().signal);
        await jest.advanceTimersByTimeAsync(120_000);
        await expect(retry).resolves.toEqual({ state: EMPTY_STATE });
        expect(resolvedIds()).toEqual(jobs);
        expect(store.deleted).toEqual([jobs[0], jobs[10]]);
        expect(peak).toBe(10);
        expect(store.findPageForSweep.mock.calls.map(([{ size }]) => size)).toEqual([100, 100]);
      });

      it('does not checkpoint beyond an unfinished row even when a later row finishes', async () => {
        store.add(
          ...['a', 'b', 'c', 'd', 'e'].map((key) =>
            binding(key, { bindingKey: key, serviceAccountId: 'gone' })
          )
        );
        accounts.set('gone', { status: 'missing' });
        const hold = Promise.withResolvers<void>();
        store.beforeVerify = ({ workloadId }) => (workloadId === 'c' ? hold.promise : undefined);
        const reaper = createReaper({ limits: { concurrency: 2, timeBudgetMs: 100 } });
        const pending = reaper.run(EMPTY_STATE, new AbortController().signal);
        await jest.advanceTimersByTimeAsync(100);
        const { state } = await pending;
        expect(store.deleted).toEqual(['a', 'b', 'd']);
        expect(state.sweep?.afterKey).toBe('b');
        hold.resolve();
        await jest.advanceTimersByTimeAsync(0);
        await reaper.run(state, new AbortController().signal);
        expect(store.deleted).toEqual(['a', 'b', 'd', 'c', 'e']);
      });

      it('retains permits after timeouts across runs and uses a slot again only after settlement', async () => {
        store.add(
          ...['a', 'b', 'c'].map((key) =>
            binding(key, { bindingKey: key, serviceAccountId: 'gone' })
          )
        );
        accounts.set('gone', { status: 'missing' });
        const hold = Promise.withResolvers<void>();
        store.beforeVerify = ({ workloadId }) =>
          workloadId === 'a'
            ? hold.promise
            : workloadId === 'b'
              ? new Promise<void>(() => {})
              : undefined;
        const reaper = createReaper({ limits: { concurrency: 2, callTimeoutMs: 100 } });
        const pending = reaper.run(EMPTY_STATE, new AbortController().signal);
        await jest.advanceTimersByTimeAsync(100);
        const { state } = await pending;
        expect(state.sweep?.afterKey).toBe('b');
        expect(store.verifyUnchanged).toHaveBeenCalledTimes(2);
        await expect(reaper.run(state, new AbortController().signal)).resolves.toEqual({ state });
        expect(store.findUnkeyedPage).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('all 2 I/O slots'));
        hold.reject(new Error('late failure'));
        await jest.advanceTimersByTimeAsync(0);
        await reaper.run(state, new AbortController().signal);
        expect(store.deleted).toEqual(['c']);
      });

      it('does not issue another read or key write while a timed-out backfill holds the last slot', async () => {
        store.add(binding('legacy', { bindingKey: undefined }));
        const write = Promise.withResolvers<boolean>();
        store.setBindingKey.mockReturnValueOnce(write.promise);
        const reaper = createReaper({ limits: { concurrency: 1, callTimeoutMs: 100 } });
        const first = reaper.run(EMPTY_STATE, new AbortController().signal);
        await jest.advanceTimersByTimeAsync(100);
        const { state } = await first;
        await reaper.run(state, new AbortController().signal);
        expect(store.findUnkeyedPage).toHaveBeenCalledTimes(1);
        expect(store.setBindingKey).toHaveBeenCalledTimes(1);
        expect(store.findPageForSweep).not.toHaveBeenCalled();
        write.resolve(false);
        await jest.advanceTimersByTimeAsync(0);
        await reaper.run(state, new AbortController().signal);
        expect(store.setBindingKey).toHaveBeenCalledTimes(2);
        expect(store.findPageForSweep).toHaveBeenCalledTimes(1);
      });

      it('keeps a binding whose second read hangs, and finishes its page', async () => {
        // One binding per page, so the hung read and the stale binding after it are on different
        // pages.
        store.add(binding('first'), binding('second'));
        workloads.set('first', { status: 'missing' });
        workloads.set('second', { status: 'missing' });
        let verifies = 0;
        store.beforeVerify = () => (++verifies === 1 ? new Promise(() => {}) : undefined);

        const pending = createReaper({ limits: { pageSize: 1 } }).run(
          EMPTY_STATE,
          new AbortController().signal
        );
        await jest.advanceTimersByTimeAsync(10 * 1000);
        const { state } = await pending;

        expect(store.deleted).toHaveLength(1);
        expect(state.sweep).toBeUndefined();
        expect(meterMock.added('retained')).toEqual([
          [
            1,
            {
              'kibana.service_account.binding_cleanup.reason': 'workload_missing',
              'kibana.service_account.binding_cleanup.retained_cause': 'unverified',
            },
          ],
        ]);
      });

      it('gives up on an account lookup that hangs, and treats the account as unknown', async () => {
        store.add(binding('w-1'));
        workloads.set('w-1', { status: 'missing' });
        backend.lookupAccountAsInternalUser.mockImplementation(() => new Promise(() => {}));

        const pending = createReaper().run(EMPTY_STATE, new AbortController().signal);
        await jest.advanceTimersByTimeAsync(10 * 1000);
        await pending;

        expect(meterMock.added('account_lookup.unknown')).toEqual([[1]]);
        expect(store.deleted).toEqual(['w-1']);
      });
    });
  });

  describe('signals', () => {
    it('dispatches no I/O for an already cancelled run', async () => {
      const controller = new AbortController();
      controller.abort();
      await expect(createReaper().run(EMPTY_STATE, controller.signal)).resolves.toEqual({
        state: EMPTY_STATE,
      });
      expect(store.findUnkeyedPage).not.toHaveBeenCalled();
    });

    it('returns the input state if Task Manager cancels after one group finishes', async () => {
      const controller = new AbortController();
      const input = {
        sweep: { cutoff: new Date(NOW - GRACE).toISOString(), afterKey: 'a' },
        firstSeenRetired: {},
      };
      store.add(
        ...['b', 'c'].map((key) => binding(key, { bindingKey: key, serviceAccountId: 'gone' }))
      );
      accounts.set('gone', { status: 'missing' });
      store.beforeVerify = ({ workloadId }) => {
        if (workloadId === 'c') controller.abort();
      };
      const result = await createReaper({ limits: { concurrency: 1 } }).run(
        input,
        controller.signal
      );
      expect(store.deleted).toEqual(['b']);
      expect(result).toEqual({ state: input });
    });

    it('does not send a verified delete once the service starts stopping', async () => {
      const reaper = createReaper();
      store.add(binding('stale', { serviceAccountId: 'gone' }));
      accounts.set('gone', { status: 'missing' });
      store.afterVerify = () => {
        void reaper.stop();
      };
      await reaper.run(EMPTY_STATE, new AbortController().signal);
      expect(store.delete).not.toHaveBeenCalled();
      expect(audit.withoutRequest.log).not.toHaveBeenCalled();
    });

    it.each([false, true])(
      'drains sent deletes without inventing an outcome (exceeds shutdown limit: %s)',
      async (exceedsLimit) => {
        jest.useFakeTimers();
        try {
          const started = Promise.withResolvers<void>();
          const finish = Promise.withResolvers<boolean>();
          store.add(binding('stale', { serviceAccountId: 'gone' }));
          accounts.set('gone', { status: 'missing' });
          store.delete.mockImplementationOnce(() => {
            started.resolve();
            return finish.promise;
          });
          const reaper = createReaper();
          const pending = reaper.run(EMPTY_STATE, new AbortController().signal);
          await started.promise;
          const onStopped = jest.fn();
          const draining = reaper.stop().then(onStopped);
          await jest.advanceTimersByTimeAsync(4999);
          expect(onStopped).not.toHaveBeenCalled();
          if (exceedsLimit) {
            await jest.advanceTimersByTimeAsync(1);
            await draining;
            expect(logger.warn).toHaveBeenCalledWith(
              expect.stringContaining('1 outstanding binding delete')
            );
            expect(audit.withoutRequest.log).not.toHaveBeenCalled();
          }
          finish.resolve(true);
          await draining;
          await pending;
          expect(audit.withoutRequest.log).toHaveBeenCalledTimes(1);
        } finally {
          jest.useRealTimers();
        }
      }
    );

    it('starts no delete request once the task is cancelled', async () => {
      store.add(binding('w-1'), binding('w-2'));
      workloads.set('w-1', { status: 'missing' });
      workloads.set('w-2', { status: 'missing' });
      const controller = new AbortController();
      store.beforeVerify = () => controller.abort();

      const { state } = await createReaper().run(EMPTY_STATE, controller.signal);

      expect(store.delete).not.toHaveBeenCalled();
      expect(state).toEqual(EMPTY_STATE);
    });

    it('waits for a delete it already sent', async () => {
      store.add(binding('w-1'));
      workloads.set('w-1', { status: 'missing' });
      const controller = new AbortController();
      store.delete.mockImplementationOnce(async (coordinates) => {
        controller.abort();
        const id = getWorkloadBindingId(coordinates);
        store.bindings.delete(id);
        store.deleted.push(coordinates.workloadId);
        return true;
      });

      await createReaper().run(EMPTY_STATE, controller.signal);

      expect(store.deleted).toEqual(['w-1']);
      expect(audit.withoutRequest.log).toHaveBeenCalledTimes(1);
    });

    it('removes each binding once when a cancelled run overlaps its replacement', async () => {
      store.add(...Array.from({ length: 50 }, (_, index) => binding(`w-${index}`)));
      for (let index = 0; index < 50; index++) {
        workloads.set(`w-${index}`, { status: 'missing' });
      }
      const cancelled = new AbortController();
      let verifies = 0;
      store.beforeVerify = () => {
        if (++verifies === 20) {
          cancelled.abort();
        }
      };

      await Promise.all([
        createReaper().run(EMPTY_STATE, cancelled.signal),
        createReaper().run(EMPTY_STATE, new AbortController().signal),
      ]);

      expect(store.deleted).toHaveLength(50);
      expect(new Set(store.deleted).size).toBe(50);
      expect(audit.withoutRequest.log).toHaveBeenCalledTimes(50);
    });
  });

  describe('dry run', () => {
    it('still backfills legacy keys and advances the checkpoint without unbinding', async () => {
      store.add(binding('legacy', { bindingKey: undefined, serviceAccountId: 'gone' }));
      accounts.set('gone', { status: 'missing' });
      const result = await createReaper({ dryRun: true, limits: { scanBudget: 2 } }).run(
        EMPTY_STATE,
        new AbortController().signal
      );
      expect(store.setBindingKey).toHaveBeenCalledTimes(1);
      expect(result.state.sweep?.afterKey).toBe(getWorkloadBindingId(binding('legacy')));
      expect(store.delete).not.toHaveBeenCalled();
      expect(audit.withoutRequest.log).not.toHaveBeenCalled();
    });

    it('checks each binding the same way, and removes nothing', async () => {
      store.add(
        binding('stale'),
        { ...binding('tampered'), integrityFailed: true },
        binding('rebound')
      );
      for (const id of ['stale', 'tampered', 'rebound']) {
        workloads.set(id, { status: 'missing' });
      }
      store.beforeVerify = ({ workloadId }) => {
        if (workloadId === 'rebound') {
          store.add(binding('rebound', { serviceAccountId: 'sa-2' }));
        }
      };

      await createReaper({ dryRun: true }).run(EMPTY_STATE, new AbortController().signal);

      expect(store.verifyUnchanged).toHaveBeenCalledTimes(3);
      expect(store.delete).not.toHaveBeenCalled();
      expect(audit.withoutRequest.log).not.toHaveBeenCalled();
      expect(meterMock.added('reaped')).toEqual([
        [
          1,
          {
            'kibana.service_account.binding_cleanup.reason': 'workload_missing',
            'kibana.service_account.binding_cleanup.dry_run': true,
          },
        ],
      ]);
      expect(meterMock.added('retained').map(([, attributes]) => attributes)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            'kibana.service_account.binding_cleanup.retained_cause': 'integrity_failed',
          }),
          expect.objectContaining({
            'kibana.service_account.binding_cleanup.retained_cause': 'changed',
          }),
        ])
      );
    });
  });

  describe('verification', () => {
    beforeEach(() => {
      store.add(binding('w-1'));
      workloads.set('w-1', { status: 'missing' });
    });

    it('keeps a binding that fails integrity verification', async () => {
      store.add({ ...binding('w-1'), integrityFailed: true });

      await run();

      expect(store.deleted).toEqual([]);
      expect(meterMock.added('retained')).toEqual([
        [
          1,
          {
            'kibana.service_account.binding_cleanup.reason': 'workload_missing',
            'kibana.service_account.binding_cleanup.retained_cause': 'integrity_failed',
          },
        ],
      ]);
    });

    it('keeps a binding rebound before it is checked again', async () => {
      store.beforeVerify = () => {
        store.add(binding('w-1', { serviceAccountId: 'sa-2' }));
      };

      await run();

      expect(store.deleted).toEqual([]);
      expect(store.bindings.get(getWorkloadBindingId(binding('w-1')))?.serviceAccountId).toBe(
        'sa-2'
      );
    });

    it('keeps a binding rebound between the check and the conditional delete', async () => {
      store.afterVerify = () => store.add(binding('w-1', { serviceAccountId: 'sa-2' }));

      await run();

      expect(store.deleted).toEqual([]);
      expect(store.bindings.get(getWorkloadBindingId(binding('w-1')))?.serviceAccountId).toBe(
        'sa-2'
      );
      expect(store.delete).toHaveBeenCalledTimes(1);
      expect(audit.withoutRequest.log).not.toHaveBeenCalled();
      expect(meterMock.added('reaped')).toEqual([]);
      expect(meterMock.added('retained')).toEqual([
        [
          1,
          {
            'kibana.service_account.binding_cleanup.reason': 'workload_missing',
            'kibana.service_account.binding_cleanup.retained_cause': 'changed',
          },
        ],
      ]);
      expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('changed before delete'));
    });

    it('keeps an identical binding rewritten between the check and the conditional delete', async () => {
      store.afterVerify = () => store.add(binding('w-1'));

      await run();

      expect(store.deleted).toEqual([]);
      expect(store.bindings.has(getWorkloadBindingId(binding('w-1')))).toBe(true);
      expect(store.delete).toHaveBeenCalledTimes(1);
      expect(audit.withoutRequest.log).not.toHaveBeenCalled();
      expect(meterMock.added('reaped')).toEqual([]);
      expect(meterMock.added('retained')[0]?.[1]).toMatchObject({
        'kibana.service_account.binding_cleanup.retained_cause': 'changed',
      });
    });

    it('keeps an unchanged binding without verification metadata', async () => {
      const stored = store.bindings.get(getWorkloadBindingId(binding('w-1')));
      if (stored) {
        delete stored.version;
      }

      await run();

      expect(store.delete).not.toHaveBeenCalled();
      expect(store.deleted).toEqual([]);
      expect(meterMock.added('retained')[0]?.[1]).toMatchObject({
        'kibana.service_account.binding_cleanup.retained_cause': 'unverified',
      });
    });

    it('does not count or audit a binding that is already gone', async () => {
      store.beforeVerify = () => store.bindings.clear();

      await run();

      expect(audit.withoutRequest.log).not.toHaveBeenCalled();
      expect(meterMock.added('reaped')).toEqual([]);
      expect(meterMock.added('retained')).toEqual([]);
    });

    it('reports a write error even if the binding was deleted before the acknowledgement was lost', async () => {
      store.delete.mockImplementationOnce(async (coordinates) => {
        store.bindings.delete(getWorkloadBindingId(coordinates));
        throw new Error('connection closed');
      });
      await run();
      expect(store.bindings.size).toBe(0);
      expect(audit.withoutRequest.log).toHaveBeenCalledWith(
        expect.objectContaining({ event: expect.objectContaining({ outcome: 'failure' }) })
      );
      expect(meterMock.added('reaped')).toEqual([]);
    });

    it('audits a delete that fails, with its reason, and keeps the binding', async () => {
      store.add(binding('w-1'));
      workloads.set('w-1', { status: 'missing' });
      store.delete.mockRejectedValueOnce(new Error('unavailable'));

      await run();

      expect(store.deleted).toEqual([]);
      expect(auditedUnbinds()).toEqual([
        {
          message:
            'Kibana failed to unbind service account [id=sa-1] from workload [workflows/workflow/w-1], because the workload no longer exists',
          workload: 'w-1',
          spaceId: 'default',
          account: 'sa-1',
        },
      ]);
      expect(jest.mocked(audit.withoutRequest.log).mock.calls[0][0]).toMatchObject({
        event: { outcome: 'failure' },
        error: { message: 'unavailable' },
      });
      expect(meterMock.added('reaped')).toEqual([]);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Unable to remove the stale binding of workload')
      );
    });

    it('moves on when a check or a delete fails', async () => {
      store.add(binding('w-2'));
      workloads.set('w-2', { status: 'missing' });
      store.verifyUnchanged.mockRejectedValueOnce(new Error('unavailable'));

      const state = await run();

      expect(store.deleted).toHaveLength(1);
      expect(meterMock.added('retained')).toEqual([
        [
          1,
          {
            'kibana.service_account.binding_cleanup.reason': 'workload_missing',
            'kibana.service_account.binding_cleanup.retained_cause': 'unverified',
          },
        ],
      ]);
      expect(state.sweep).toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Unable to check the binding of workload')
      );
    });
  });
});
