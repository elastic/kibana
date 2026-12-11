/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { ELASTIC_V1_ADAPTER_ID, elasticV1AlertsAdapter } from './adapters/elastic_v1';
import {
  HARD_CAP_MS,
  MAX_CONSECUTIVE_FAILURES,
  POLL_INTERVAL_MS,
  RECOVERING_RETRY_AFTER_MS,
  SCHEDULE_SLACK_MS,
  pollAlertOutcomes,
  type PollAlertOutcomesDeps,
} from './poll';
import type { ReportedCheck } from './adapters';
import type { AlertOutcomeTrackingStore, StoredTrackingRecord } from './tracking_store';
import type { AlertRef, CheckResult, TrackingRecord } from './types';

/** Answers a whole batch at once, reported to the poll as one group. */
const mockBatchCheck = jest.fn();
jest.mock('./adapters/elastic_v1', () => ({
  ...jest.requireActual('./adapters/elastic_v1'),
  elasticV1AlertsAdapter: {
    id: 'elastic_v1',
    source: 'elastic',
    resolve: jest.fn(),
    check: jest.fn(),
  },
}));

const reportedCheck = elasticV1AlertsAdapter.check as jest.Mock;
const reportBatch = async (
  refs: AlertRef[],
  _context: unknown,
  _now: number,
  report: (results: ReportedCheck[]) => Promise<void>
) => {
  const results: CheckResult[] = await mockBatchCheck(refs);
  await report(results.map((result, index) => ({ index, result })));
};
const check = mockBatchCheck;
const NOW = Date.parse('2026-11-24T12:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const NEXT_CHECK = iso(NOW + POLL_INTERVAL_MS - SCHEDULE_SLACK_MS);
const resultsFor =
  (results: Record<string, CheckResult>) =>
  async (refs: AlertRef[]): Promise<CheckResult[]> =>
    refs.map(
      ({ metadata }) => results[String(metadata.alert_uuid)] ?? ({ status: 'unknown' } as const)
    );

/** Keeps records in memory with the store's sequence-number semantics. */
class FakeTrackingStore {
  readonly docs = new Map<string, StoredTrackingRecord>();
  private seq = 0;

  put(record: TrackingRecord) {
    this.docs.set(record.investigation_id, { record, seqNo: this.seq++, primaryTerm: 1 });
  }

  record(id: string) {
    return this.docs.get(id)!.record;
  }

  async findDue({ spaceId, now }: { spaceId: string; now: string }) {
    return [...this.docs.values()]
      .filter(
        ({ record }) =>
          record.space_id === spaceId && record.state === 'tracking' && record.next_check_at! <= now
      )
      .sort((a, b) => a.record.next_check_at!.localeCompare(b.record.next_check_at!));
  }

  async findStuckRecovering({ spaceId, before }: { spaceId: string; before: string }) {
    return [...this.docs.values()].filter(
      ({ record }) =>
        record.space_id === spaceId &&
        record.state === 'recovering' &&
        record.recovering_since! <= before &&
        !record.recovery_execution_id
    );
  }

  async update(stored: StoredTrackingRecord, patch: Partial<TrackingRecord>) {
    const current = this.docs.get(stored.record.investigation_id);
    if (!current || current.seqNo !== stored.seqNo) return undefined;
    const next = { record: { ...current.record, ...patch }, seqNo: this.seq++, primaryTerm: 1 };
    this.docs.set(stored.record.investigation_id, next);
    return next;
  }
}

const tracking = (overrides: Partial<TrackingRecord> = {}): TrackingRecord => ({
  investigation_id: 'inv-1',
  space_id: 'default',
  automation_id: 'auto-1',
  subject_type: 'slack_thread',
  post_received_at: iso(NOW - 60 * 60_000),
  created_at: iso(NOW - 55 * 60_000),
  updated_at: iso(NOW - 10 * 60_000),
  state: 'tracking',
  source: 'elastic',
  connector_id: 'remote-es',
  adapter: ELASTIC_V1_ADAPTER_ID,
  ref: {
    adapter: ELASTIC_V1_ADAPTER_ID,
    connector_id: 'remote-es',
    metadata: { alert_uuid: 'alert-1' },
  },
  last_firing_at: iso(NOW - 5 * 60_000),
  next_check_at: iso(NOW - 1000),
  consecutive_failures: 0,
  ...overrides,
});

const setup = ({
  enabled = true,
  statuses = { 'inv-1': 'open' as const },
  results = { 'alert-1': { status: 'firing' } as CheckResult },
}: {
  enabled?: boolean;
  statuses?: Record<string, 'open' | 'closed'>;
  results?: Record<string, CheckResult>;
} = {}) => {
  const store = new FakeTrackingStore();
  check.mockReset().mockImplementation(resultsFor(results));
  reportedCheck.mockReset().mockImplementation(reportBatch);
  const telemetry = { reportAlertOutcome: jest.fn(), reportAlertOutcomeChecks: jest.fn() };
  const deps = {
    trackingStore: store as unknown as AlertOutcomeTrackingStore,
    isEnabled: () => enabled,
    adapterContext: { actionsClient: {} },
    getInvestigationStatuses: jest.fn(async () => new Map(Object.entries(statuses))),
    getLatestRecoveryRound: jest.fn().mockResolvedValue({ readable: true }),
    followUpExternalAlertRecovery: jest.fn().mockResolvedValue({ execution_id: 'exec-9' }),
    telemetry,
    logger: loggingSystemMock.createLogger(),
    now: () => NOW,
  } as unknown as PollAlertOutcomesDeps & {
    getLatestRecoveryRound: jest.Mock;
    followUpExternalAlertRecovery: jest.Mock;
    telemetry: typeof telemetry;
  };
  const poll = (deadline = NOW + 60_000) =>
    pollAlertOutcomes(deps, { spaceId: 'default', deadline });
  return { store, deps, telemetry, poll };
};

describe('pollAlertOutcomes', () => {
  it('does nothing when alert outcome tracking is turned off', async () => {
    const { store, poll } = setup({ enabled: false });
    store.put(tracking());
    await expect(poll()).resolves.toMatchObject({ skipped: 'disabled', checked: 0 });
    expect(check).not.toHaveBeenCalled();
  });

  it('reschedules a firing alert and records when it was last seen firing', async () => {
    const { store, poll, telemetry } = setup();
    store.put(tracking({ consecutive_failures: 2 }));
    await expect(poll()).resolves.toMatchObject({ checked: 1, recovered: 0 });
    expect(store.record('inv-1')).toMatchObject({
      state: 'tracking',
      last_status: 'firing',
      last_firing_at: iso(NOW),
      next_check_at: NEXT_CHECK,
      consecutive_failures: 0,
    });
    expect(telemetry.reportAlertOutcomeChecks).toHaveBeenCalledWith({
      source: 'elastic',
      checked: 1,
      firing: 1,
      recovered: 0,
      stale: 0,
      unknown: 0,
      errors: 0,
    });
  });

  it.each<[string, CheckResult]>([
    ['firing', { status: 'firing' }],
    ['recovered', { status: 'recovered' }],
    ['stale', { status: 'stale' }],
    ['unknown', { status: 'unknown' }],
    ['error', { status: 'error', kind: 'transient', message: '503' }],
  ])('counts a %s check', async (_, result) => {
    const { store, poll } = setup({ results: { 'alert-1': result } });
    store.put(tracking({ check_count: 3 }));
    await poll();
    expect(store.record('inv-1').check_count).toBe(4);
  });

  it('skips records that are not due', async () => {
    const { store, poll } = setup();
    store.put(tracking({ next_check_at: iso(NOW + 1000) }));
    await expect(poll()).resolves.toMatchObject({ checked: 0 });
    expect(check).not.toHaveBeenCalled();
  });

  it('queues one recovery round for a recovery, with the check window', async () => {
    const { store, poll, deps, telemetry } = setup({
      results: { 'alert-1': { status: 'recovered', recovered_at: iso(NOW - 3 * 60_000) } },
    });
    store.put(tracking());
    await expect(poll()).resolves.toMatchObject({ checked: 1, recovered: 1 });
    expect(deps.followUpExternalAlertRecovery).toHaveBeenCalledWith(
      expect.objectContaining({ investigation_id: 'inv-1', ref: tracking().ref }),
      {
        postReceivedAt: tracking().post_received_at,
        firingSeenAt: iso(NOW - 5 * 60_000),
        recoveredBy: iso(NOW),
        reportedRecoveredAt: iso(NOW - 3 * 60_000),
      }
    );
    expect(store.record('inv-1')).toMatchObject({
      state: 'recovered',
      recovery_execution_id: 'exec-9',
      recovered_seen_at: iso(NOW),
      reported_recovered_at: iso(NOW - 3 * 60_000),
    });
    expect(telemetry.reportAlertOutcome).toHaveBeenCalledWith({
      transition: 'recovered',
      source: 'elastic',
      automation_id: 'auto-1',
      detection_lag_seconds: 180,
      tracked_seconds: 3600,
    });
    expect(telemetry.reportAlertOutcome).toHaveBeenCalledWith({
      transition: 'round_queued',
      source: 'elastic',
      automation_id: 'auto-1',
    });

    // A later run finds nothing to do.
    await expect(poll()).resolves.toMatchObject({ checked: 0, recovered: 0 });
    expect(deps.followUpExternalAlertRecovery).toHaveBeenCalledTimes(1);
  });

  it('passes no firing observation when no check saw the alert firing', async () => {
    const { store, poll, deps } = setup({ results: { 'alert-1': { status: 'recovered' } } });
    store.put(tracking({ last_firing_at: undefined }));
    await poll();
    expect(deps.followUpExternalAlertRecovery.mock.calls[0][1]).toEqual({
      postReceivedAt: tracking().post_received_at,
      recoveredBy: iso(NOW),
    });
  });

  it('queues no round when another run claimed the recovery first', async () => {
    const { store, poll, deps } = setup({ results: { 'alert-1': { status: 'recovered' } } });
    store.put(tracking());
    check.mockImplementation(async () => {
      // Another sweep writes the record between this run's read and its claim.
      const current = store.docs.get('inv-1')!;
      await store.update(current, { state: 'recovering', recovering_since: iso(NOW) });
      return [{ status: 'recovered' }];
    });
    await expect(poll()).resolves.toMatchObject({ recovered: 0 });
    expect(deps.followUpExternalAlertRecovery).not.toHaveBeenCalled();
  });

  it('stops when the investigation closed before the round could be queued', async () => {
    const { store, poll, deps } = setup({ results: { 'alert-1': { status: 'recovered' } } });
    deps.followUpExternalAlertRecovery.mockResolvedValue(undefined);
    store.put(tracking());
    await expect(poll()).resolves.toMatchObject({ recovered: 0, stopped: 1 });
    expect(store.record('inv-1')).toMatchObject({
      state: 'stopped',
      stop_reason: 'investigation_closed',
    });
  });

  it('leaves the claim for the retry when queueing throws', async () => {
    const { store, poll, deps } = setup({ results: { 'alert-1': { status: 'recovered' } } });
    deps.followUpExternalAlertRecovery.mockRejectedValue(new Error('engine down'));
    store.put(tracking());
    await expect(poll()).resolves.toMatchObject({ recovered: 0, errors: 1 });
    expect(store.record('inv-1')).toMatchObject({
      state: 'recovering',
      recovering_since: iso(NOW),
    });
    expect(store.record('inv-1').recovery_execution_id).toBeUndefined();
  });

  describe('stuck recoveries', () => {
    const stuck = (overrides: Partial<TrackingRecord> = {}) =>
      tracking({
        state: 'recovering',
        recovering_since: iso(NOW - RECOVERING_RETRY_AFTER_MS - 1000),
        recovered_seen_at: iso(NOW - RECOVERING_RETRY_AFTER_MS - 1000),
        reported_recovered_at: iso(NOW - RECOVERING_RETRY_AFTER_MS - 4000),
        ...overrides,
      });

    it('retries the round of a claim a crash left behind, with the reported recovery time', async () => {
      const { store, poll, deps } = setup();
      store.put(stuck());
      await expect(poll()).resolves.toMatchObject({ recovered: 1 });
      expect(deps.followUpExternalAlertRecovery.mock.calls[0][1]).toEqual({
        postReceivedAt: stuck().post_received_at,
        firingSeenAt: stuck().last_firing_at,
        recoveredBy: stuck().recovered_seen_at,
        reportedRecoveredAt: stuck().reported_recovered_at,
      });
      expect(store.record('inv-1')).toMatchObject({
        state: 'recovered',
        recovery_execution_id: 'exec-9',
      });
    });

    it('does not queue a second round when the first one exists', async () => {
      const { store, poll, deps } = setup();
      deps.getLatestRecoveryRound.mockResolvedValue({
        readable: true,
        startedAt: iso(NOW - RECOVERING_RETRY_AFTER_MS),
      });
      store.put(stuck());
      await poll();
      expect(deps.followUpExternalAlertRecovery).not.toHaveBeenCalled();
      expect(store.record('inv-1').state).toBe('recovered');
    });

    it('ignores a recovery round from before the claim', async () => {
      const { store, poll, deps } = setup();
      deps.getLatestRecoveryRound.mockResolvedValue({
        readable: true,
        startedAt: iso(NOW - 2 * 60 * 60_000),
      });
      store.put(stuck());
      await poll();
      expect(deps.followUpExternalAlertRecovery).toHaveBeenCalledTimes(1);
    });

    it('waits before retrying a recent claim', async () => {
      const { store, poll, deps } = setup();
      store.put(stuck());
      store.put({ ...stuck(), recovering_since: iso(NOW - 60_000) });
      await poll();
      expect(deps.followUpExternalAlertRecovery).not.toHaveBeenCalled();
    });

    it('finds a round that started before a failed lookup moved the claim back', async () => {
      const { store, poll, deps } = setup();
      const claimedAt = NOW - 3 * RECOVERING_RETRY_AFTER_MS;
      deps.getLatestRecoveryRound.mockResolvedValue({
        readable: true,
        startedAt: iso(claimedAt + 60_000),
      });
      store.put(
        stuck({
          recovered_seen_at: iso(claimedAt),
          recovering_since: iso(NOW - RECOVERING_RETRY_AFTER_MS - 1000),
        })
      );
      await poll();
      expect(deps.followUpExternalAlertRecovery).not.toHaveBeenCalled();
      expect(store.record('inv-1').state).toBe('recovered');
    });

    it('keeps the claim of an investigation it cannot read, and keeps polling', async () => {
      const { store, poll, deps } = setup();
      deps.getLatestRecoveryRound.mockResolvedValue({ readable: false });
      store.put(stuck());
      store.put(tracking({ investigation_id: 'inv-2' }));
      (deps.getInvestigationStatuses as jest.Mock).mockResolvedValue(new Map([['inv-2', 'open']]));
      await expect(poll()).resolves.toMatchObject({ stopped: 0, checked: 1 });
      expect(store.record('inv-1')).toMatchObject({
        state: 'recovering',
        recovering_since: iso(NOW),
      });
      expect(deps.followUpExternalAlertRecovery).not.toHaveBeenCalled();
    });

    it('stops a claim after the hard cap', async () => {
      const { store, poll, deps } = setup();
      store.put(stuck({ post_received_at: iso(NOW - HARD_CAP_MS - 1000) }));
      await expect(poll()).resolves.toMatchObject({ stopped: 1 });
      expect(store.record('inv-1')).toMatchObject({ state: 'stopped', stop_reason: 'expired' });
      expect(deps.getLatestRecoveryRound).not.toHaveBeenCalled();
    });

    it('defers a claim whose rounds cannot be read, without stalling the space', async () => {
      const { store, poll, deps } = setup();
      deps.getLatestRecoveryRound.mockRejectedValue(new Error('forbidden'));
      store.put(stuck());
      store.put(tracking({ investigation_id: 'inv-2' }));
      (deps.getInvestigationStatuses as jest.Mock).mockResolvedValue(new Map([['inv-2', 'open']]));
      await expect(poll()).resolves.toMatchObject({ errors: 1, checked: 1 });
      expect(store.record('inv-1')).toMatchObject({
        state: 'recovering',
        recovering_since: iso(NOW),
      });
      expect(deps.followUpExternalAlertRecovery).not.toHaveBeenCalled();
    });

    it('queues nothing when the round lookup uses up the budget', async () => {
      const { store, deps } = setup();
      let clock = NOW;
      deps.now = () => clock;
      deps.getLatestRecoveryRound.mockImplementation(async () => {
        clock = NOW + 61_000;
        return { readable: true };
      });
      store.put(stuck());
      await expect(
        pollAlertOutcomes(deps, { spaceId: 'default', deadline: NOW + 60_000 })
      ).resolves.toMatchObject({ timed_out: true });
      expect(deps.followUpExternalAlertRecovery).not.toHaveBeenCalled();
      expect(store.record('inv-1').recovering_since).toBe(stuck().recovering_since);
    });
  });

  it('stops tracking when the investigation is closed', async () => {
    const { store, poll } = setup({ statuses: { 'inv-1': 'closed' } });
    store.put(tracking());
    await expect(poll()).resolves.toMatchObject({ stopped: 1, checked: 0 });
    expect(store.record('inv-1')).toMatchObject({
      state: 'stopped',
      stop_reason: 'investigation_closed',
    });
    expect(check).not.toHaveBeenCalled();
  });

  it.each([
    ['an investigation the sweep cannot read', { statuses: {} }, {}],
    ['an adapter this Kibana does not know', {}, { ref: { adapter: 'newer_v2', metadata: {} } }],
  ])('keeps tracking, without checking, for %s', async (_, options, overrides) => {
    const { store, poll } = setup(options);
    store.put(tracking(overrides));
    await expect(poll()).resolves.toMatchObject({ stopped: 0, checked: 0 });
    expect(store.record('inv-1')).toMatchObject({ state: 'tracking', next_check_at: NEXT_CHECK });
    expect(check).not.toHaveBeenCalled();
  });

  it('stops tracking after the hard cap', async () => {
    const { store, poll, telemetry } = setup();
    store.put(tracking({ post_received_at: iso(NOW - HARD_CAP_MS - 1000) }));
    await poll();
    expect(store.record('inv-1')).toMatchObject({ state: 'stopped', stop_reason: 'expired' });
    expect(telemetry.reportAlertOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ transition: 'stopped', reason: 'expired' })
    );
  });

  it('stops tracking an alert the source stopped tracking', async () => {
    const { store, poll } = setup({
      results: { 'alert-1': { status: 'unknown', stop: 'untracked_by_source' } },
    });
    store.put(tracking());
    await poll();
    expect(store.record('inv-1')).toMatchObject({
      state: 'stopped',
      stop_reason: 'untracked_by_source',
    });
  });

  it('keeps checking a stale alert, whose rule may run less than daily, until the hard cap', async () => {
    const { store, poll, telemetry } = setup({ results: { 'alert-1': { status: 'stale' } } });
    store.put(tracking());
    await poll();
    expect(store.record('inv-1')).toMatchObject({
      state: 'tracking',
      last_status: 'stale',
      last_firing_at: tracking().last_firing_at,
      next_check_at: NEXT_CHECK,
    });
    expect(telemetry.reportAlertOutcomeChecks).toHaveBeenCalledWith(
      expect.objectContaining({ stale: 1 })
    );
  });

  it('schedules the next check from when the run selected the record', async () => {
    const { store, deps } = setup();
    store.put(tracking());
    let clock = NOW;
    deps.now = () => clock;
    check.mockImplementation(async (refs: AlertRef[]) => {
      clock = NOW + 20_000;
      return refs.map(() => ({ status: 'firing' }));
    });
    await pollAlertOutcomes(deps, { spaceId: 'default', deadline: NOW + 60_000 });
    expect(store.record('inv-1')).toMatchObject({
      last_checked_at: iso(NOW + 20_000),
      next_check_at: NEXT_CHECK,
    });
  });

  it('keeps checking an alert it could not find', async () => {
    const { store, poll } = setup({ results: {} });
    store.put(tracking());
    await poll();
    expect(store.record('inv-1')).toMatchObject({
      state: 'tracking',
      last_status: 'unknown',
      next_check_at: NEXT_CHECK,
    });
  });

  it('counts consecutive access failures and stops at the limit', async () => {
    const { store, poll } = setup({
      results: { 'alert-1': { status: 'error', kind: 'access_denied', message: 'access denied' } },
    });
    store.put(tracking({ consecutive_failures: MAX_CONSECUTIVE_FAILURES - 2 }));
    await expect(poll()).resolves.toMatchObject({ errors: 1 });
    expect(store.record('inv-1')).toMatchObject({
      state: 'tracking',
      consecutive_failures: MAX_CONSECUTIVE_FAILURES - 1,
    });

    store.put({ ...store.record('inv-1'), next_check_at: iso(NOW - 1) });
    await poll();
    expect(store.record('inv-1')).toMatchObject({ state: 'stopped', stop_reason: 'access_lost' });
  });

  it('keeps retrying transient source failures without counting them toward access_lost', async () => {
    const { store, poll } = setup({
      results: { 'alert-1': { status: 'error', kind: 'transient', message: '503' } },
    });
    store.put(tracking({ consecutive_failures: MAX_CONSECUTIVE_FAILURES - 1 }));
    await expect(poll()).resolves.toMatchObject({ errors: 1, stopped: 0 });
    expect(store.record('inv-1')).toMatchObject({
      state: 'tracking',
      last_status: 'error',
      consecutive_failures: MAX_CONSECUTIVE_FAILURES - 1,
      next_check_at: NEXT_CHECK,
    });
  });

  it('stops at the deadline and leaves the rest for the next run', async () => {
    const { store, deps } = setup();
    store.put(tracking());
    let clock = NOW;
    deps.now = () => clock;
    check.mockImplementation(async () => {
      clock = NOW + 61_000;
      return [{ status: 'firing' }];
    });
    await expect(
      pollAlertOutcomes(deps, { spaceId: 'default', deadline: NOW + 60_000 })
    ).resolves.toMatchObject({ timed_out: true, checked: 0 });
    expect(store.record('inv-1').next_check_at).toBe(tracking().next_check_at);
  });

  it('saves each group as the adapter reports it, so a slow source does not hold back the rest', async () => {
    const { store, deps } = setup({ statuses: { 'inv-1': 'open', 'inv-2': 'open' } });
    store.put(tracking());
    store.put(
      tracking({
        investigation_id: 'inv-2',
        ref: {
          adapter: ELASTIC_V1_ADAPTER_ID,
          connector_id: 'unresponsive-es',
          metadata: { alert_uuid: 'alert-2' },
        },
      })
    );
    let clock = NOW;
    deps.now = () => clock;
    reportedCheck.mockImplementation(
      async (
        refs: AlertRef[],
        _context: unknown,
        _now: number,
        report: (results: ReportedCheck[]) => Promise<void>
      ) => {
        const index = (uuid: string) =>
          refs.findIndex(({ metadata }) => metadata.alert_uuid === uuid);
        await report([{ index: index('alert-1'), result: { status: 'firing' } }]);
        clock = NOW + 61_000;
        await report([
          {
            index: index('alert-2'),
            result: { status: 'error', kind: 'transient', message: 'no response' },
          },
        ]);
      }
    );
    await expect(
      pollAlertOutcomes(deps, { spaceId: 'default', deadline: NOW + 60_000 })
    ).resolves.toMatchObject({ timed_out: true, checked: 1 });
    expect(store.record('inv-1')).toMatchObject({
      last_status: 'firing',
      next_check_at: NEXT_CHECK,
    });
    expect(store.record('inv-2').next_check_at).toBe(tracking().next_check_at);
  });

  it('checks a record the adapter never reported as unknown', async () => {
    const { store, poll } = setup();
    store.put(tracking());
    reportedCheck.mockImplementation(async () => {});
    await expect(poll()).resolves.toMatchObject({ checked: 1 });
    expect(store.record('inv-1')).toMatchObject({
      last_status: 'unknown',
      next_check_at: NEXT_CHECK,
    });
  });

  it('only reads records of its space', async () => {
    const { store, poll } = setup();
    store.put(tracking({ space_id: 'other' }));
    await expect(poll()).resolves.toMatchObject({ checked: 0 });
  });

  it('never throws', async () => {
    const { store, poll, deps } = setup();
    store.put(tracking());
    (deps.getInvestigationStatuses as jest.Mock).mockRejectedValue(new Error('boom'));
    await expect(poll()).resolves.toMatchObject({ errors: 1 });
  });
});
