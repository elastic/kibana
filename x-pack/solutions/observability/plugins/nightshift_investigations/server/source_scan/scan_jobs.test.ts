/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EMPTY_SCAN_COUNTS, MAX_SCAN_HISTORY } from '../../common/source_scan';
import { createScanJobManager, describeScanError, type ScanRunner } from './scan_jobs';
import { setupScanStatusStore, settle } from './scan_test_utils';

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('createScanJobManager', () => {
  let ids = 0;
  const newId = () => `scan-${(ids += 1)}`;
  beforeEach(() => {
    ids = 0;
  });

  const startIn = (
    manager: ReturnType<typeof createScanJobManager>,
    store: ReturnType<typeof setupScanStatusStore>['store'],
    run: ScanRunner,
    overrides: Partial<{ spaceId: string; source: 'github' | 'rootly'; connectorId: string }> = {}
  ) =>
    manager.start({
      spaceId: 'default',
      source: 'github',
      connectorId: 'gh',
      connectorName: 'GitHub',
      store,
      run,
      ...overrides,
    });

  it('saves a running status with its Learned in label at once, then done with the counts', async () => {
    const { store, objects } = setupScanStatusStore();
    const manager = createScanJobManager({
      newId,
      now: () => new Date('2026-12-09T10:00:00Z'),
    });
    const gate = deferred();

    const { status, started } = await startIn(manager, store, async (progress) => {
      expect(progress.learnedIn).toEqual({
        kind: 'scan',
        id: 'scan-1',
        label: 'GitHub scan · 9 Dec, 10:00:00',
        at: '2026-12-09T10:00:00.000Z',
        // The kind of scan, so the wiki can group by Learn method.
        source: 'github',
      });
      progress.update({ repos: 2, services: 2 });
      await gate.promise;
      progress.update({ services_needing_owner: 1 });
    });

    expect(started).toBe(true);
    expect(status).toMatchObject({
      scan_id: 'scan-1',
      state: 'running',
      connector_id: 'gh',
      connector_name: 'GitHub',
      label: 'GitHub scan · 9 Dec, 10:00:00',
      heartbeat_at: '2026-12-09T10:00:00.000Z',
    });
    expect(objects.get('github:gh')?.scans[0]).toMatchObject({ state: 'running' });

    gate.resolve();
    await settle();

    const saved = objects.get('github:gh')!;
    expect(saved.connector_name).toBe('GitHub');
    expect(saved.scans).toHaveLength(1);
    expect(saved.scans[0]).toMatchObject({
      scan_id: 'scan-1',
      state: 'done',
      counts: { repos: 2, services: 2, services_needing_owner: 1 },
      finished_at: '2026-12-09T10:00:00.000Z',
    });
    expect(await manager.getScan('default', store, 'scan-1')).toMatchObject({ state: 'done' });
  });

  it('runs one scan per connector and space, even when two starts arrive together', async () => {
    const { store } = setupScanStatusStore();
    const manager = createScanJobManager({ newId });
    const gate = deferred();
    const run = jest.fn(() => gate.promise);

    const [first, second] = await Promise.all([
      startIn(manager, store, run),
      startIn(manager, store, run),
    ]);
    const third = await startIn(manager, store, run);
    const otherSpace = await startIn(manager, store, run, { spaceId: 's2' });
    const otherConnector = await startIn(manager, store, run, { connectorId: 'gh-2' });

    expect(first.started).toBe(true);
    expect(second).toMatchObject({ started: false, status: { scan_id: first.status.scan_id } });
    expect(third).toMatchObject({ started: false, status: { scan_id: first.status.scan_id } });
    expect(otherSpace.started).toBe(true);
    expect(otherConnector.started).toBe(true);
    expect(run).toHaveBeenCalledTimes(3);

    gate.resolve();
    await settle();
    // Once finished, a new scan may start.
    expect((await startIn(manager, store, async () => {})).started).toBe(true);
  });

  it('does not start over a scan another Kibana node runs with a fresh heartbeat', async () => {
    const { store } = setupScanStatusStore();
    const now = new Date('2026-12-09T10:00:00Z');
    await store.save({
      scan_id: 'elsewhere',
      source: 'github',
      connector_id: 'gh',
      state: 'running',
      counts: { ...EMPTY_SCAN_COUNTS },
      truncated: false,
      started_at: '2026-12-09T09:59:00.000Z',
      heartbeat_at: '2026-12-09T09:59:50.000Z',
    });
    const manager = createScanJobManager({ newId, now: () => now });
    const run = jest.fn(async () => {});

    const result = await startIn(manager, store, run);

    expect(result).toMatchObject({ started: false, status: { scan_id: 'elsewhere' } });
    expect(run).not.toHaveBeenCalled();
  });

  it('reports a running scan with a stale heartbeat as interrupted, and saves it so when a new one starts', async () => {
    const { store, objects } = setupScanStatusStore();
    await store.save({
      scan_id: 'old',
      source: 'github',
      connector_id: 'gh',
      state: 'running',
      counts: { ...EMPTY_SCAN_COUNTS, repos: 4 },
      truncated: false,
      started_at: '2026-12-09T09:00:00.000Z',
      heartbeat_at: '2026-12-09T09:58:00.000Z',
    });
    const manager = createScanJobManager({
      newId,
      now: () => new Date('2026-12-09T10:00:00Z'),
    });

    const listed = await manager.list('default', store);
    expect(listed.connectors[0].latest).toMatchObject({
      scan_id: 'old',
      state: 'interrupted',
      finished_at: '2026-12-09T09:58:00.000Z',
      counts: { repos: 4 },
    });
    expect(listed.any_running).toBe(false);
    expect(listed.any_failed_recently).toBe(true);
    expect(await manager.getScan('default', store, 'old')).toMatchObject({
      state: 'interrupted',
    });
    // Reading writes nothing.
    expect(objects.get('github:gh')!.scans[0].state).toBe('running');

    const { started } = await startIn(manager, store, async () => {});
    await settle();

    expect(started).toBe(true);
    expect(objects.get('github:gh')!.scans.map(({ scan_id: id, state }) => [id, state])).toEqual([
      ['scan-1', 'done'],
      ['old', 'interrupted'],
    ]);
  });

  it('moves the heartbeat while the scan runs, so it is never reported interrupted', async () => {
    const { store, objects } = setupScanStatusStore();
    const manager = createScanJobManager({ newId, heartbeatMs: 10 });
    const gate = deferred();
    await startIn(manager, store, () => gate.promise);
    const first = objects.get('github:gh')!.scans[0].heartbeat_at!;

    await wait(40);

    const later = objects.get('github:gh')!.scans[0];
    expect(later.state).toBe('running');
    expect(Date.parse(later.heartbeat_at!)).toBeGreaterThan(Date.parse(first));
    gate.resolve();
    await settle();
  });

  it('stops a scan whose live map was read and then left unread', async () => {
    const { store } = setupScanStatusStore();
    const manager = createScanJobManager({ newId, heartbeatMs: 10, orphanAfterMs: 30 });
    const gate = deferred();
    const { status } = await startIn(manager, store, () => gate.promise);
    await manager.readFeed({ spaceId: 'default', store, scanIds: [status.scan_id] });

    await wait(80);

    expect((await manager.getScan('default', store, status.scan_id))?.state).toBe('stopped');
    gate.resolve();
    await settle();
  });

  it('leaves a running scan nobody ever read alone, and one that is still being read', async () => {
    const { store } = setupScanStatusStore();
    const manager = createScanJobManager({ newId, heartbeatMs: 10, orphanAfterMs: 30 });
    const gate = deferred();
    const unread = await startIn(manager, store, () => gate.promise);
    const read = await startIn(manager, store, () => gate.promise, { connectorId: 'gh2' });
    for (let i = 0; i < 6; i += 1) {
      await manager.readFeed({ spaceId: 'default', store, scanIds: [read.status.scan_id] });
      await wait(15);
    }

    expect((await manager.getScan('default', store, unread.status.scan_id))?.state).toBe('running');
    expect((await manager.getScan('default', store, read.status.scan_id))?.state).toBe('running');
    gate.resolve();
    await settle();
  });

  it('saves progress through a throttled writer, not once per update', async () => {
    const { store, writes } = setupScanStatusStore();
    const manager = createScanJobManager({ newId, writeIntervalMs: 30 });
    const gate = deferred();
    await startIn(manager, store, async (progress) => {
      for (let i = 1; i <= 200; i++) {
        progress.update({ services: i });
      }
      await gate.promise;
    });
    const afterStart = writes();

    await wait(60);
    // All 200 updates in one write.
    expect(writes() - afterStart).toBe(1);
    expect((await store.get('github', 'gh'))!.scans[0].counts.services).toBe(200);
    gate.resolve();
    await settle();
  });

  it('keeps the last scans of a connector as its history, newest first', async () => {
    const { store, objects } = setupScanStatusStore();
    const manager = createScanJobManager({ newId });
    for (let i = 0; i < MAX_SCAN_HISTORY + 2; i++) {
      await startIn(manager, store, async () => {});
      await settle();
    }

    const saved = objects.get('github:gh')!.scans;
    expect(saved).toHaveLength(MAX_SCAN_HISTORY);
    expect(saved[0].scan_id).toBe(`scan-${MAX_SCAN_HISTORY + 2}`);
    expect(saved.at(-1)!.scan_id).toBe('scan-3');

    const { connectors } = await manager.list('default', store);
    expect(connectors).toHaveLength(1);
    expect(connectors[0]).toMatchObject({
      source: 'github',
      connector_id: 'gh',
      connector_name: 'GitHub',
      latest: { scan_id: `scan-${MAX_SCAN_HISTORY + 2}`, state: 'done' },
    });
    expect(connectors[0].history).toHaveLength(MAX_SCAN_HISTORY - 1);
  });

  it('stops a running scan: the runner sees the signal, and the state is stopped', async () => {
    const { store, objects } = setupScanStatusStore();
    const manager = createScanJobManager({ newId });
    let aborted = false;
    const { status } = await startIn(
      manager,
      store,
      (progress) =>
        new Promise<void>((_resolve, reject) => {
          progress.signal.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('aborted'));
          });
        })
    );

    expect(manager.stop('other-space', status.scan_id)).toBeUndefined();
    const stopped = manager.stop('default', status.scan_id);
    await settle();

    expect(aborted).toBe(true);
    expect(stopped).toMatchObject({ state: 'stopped' });
    expect(objects.get('github:gh')!.scans[0]).toMatchObject({ state: 'stopped' });
    expect(manager.stop('default', status.scan_id)).toBeUndefined();
    // A runner that ignores the stop cannot bring the scan back.
    expect(await manager.getScan('default', store, status.scan_id)).toMatchObject({
      state: 'stopped',
    });
  });

  it('reports a failure with a plain reason, and never the credential in an error', async () => {
    const { store } = setupScanStatusStore();
    const manager = createScanJobManager({ newId });
    const { status } = await startIn(manager, store, async () => {
      throw new Error('PagerDuty answered with HTTP 401');
    });
    await settle();
    expect(await manager.getScan('default', store, status.scan_id)).toMatchObject({
      state: 'failed',
      error: 'Check the API key: the source did not accept it.',
    });

    expect(describeScanError(new Error('boom Bearer abc123secret and ghp_abcdef123456'))).toBe(
      'boom Bearer [hidden] and [hidden]'
    );
  });

  it('marks truncation and notes, and counts each wiki entry once as new or updated', async () => {
    const { store } = setupScanStatusStore();
    const manager = createScanJobManager({ newId });
    const { status } = await startIn(manager, store, async (progress) => {
      progress.markTruncated();
      progress.note('Only 300 repositories were read.');
      progress.note('Only 300 repositories were read.');
      progress.wikiEntry('a', 'created');
      progress.wikiEntry('a', 'updated');
      progress.wikiEntry('b', 'updated');
      progress.wikiEntry('c', 'updated');
    });
    await settle();
    expect(await manager.getScan('default', store, status.scan_id)).toMatchObject({
      state: 'done',
      truncated: true,
      notes: ['Only 300 repositories were read.'],
      counts: { wiki_entries_new: 1, wiki_entries_updated: 2 },
    });
  });

  it('stops a scan that takes too long and fails it', async () => {
    const { store } = setupScanStatusStore();
    const manager = createScanJobManager({ newId, timeoutMs: 10 });
    let aborted = false;
    const { status } = await startIn(
      manager,
      store,
      (progress) =>
        new Promise<void>(() => {
          progress.signal.addEventListener('abort', () => {
            aborted = true;
          });
        })
    );
    await wait(40);
    expect(aborted).toBe(true);
    expect(await manager.getScan('default', store, status.scan_id)).toMatchObject({
      state: 'failed',
      error: expect.stringContaining('took too long'),
    });
  });

  it('lists every connector with whether one is running', async () => {
    const { store } = setupScanStatusStore();
    const manager = createScanJobManager({ newId });
    const gate = deferred();
    await startIn(manager, store, () => gate.promise);
    await startIn(manager, store, async () => {}, { source: 'rootly', connectorId: 'r' });
    await settle();

    const listed = await manager.list('default', store);
    expect(listed.any_running).toBe(true);
    expect(listed.any_failed_recently).toBe(false);
    expect(listed.connectors.map(({ connector_id: id, latest }) => [id, latest.state])).toEqual(
      expect.arrayContaining([
        ['gh', 'running'],
        ['r', 'done'],
      ])
    );
    expect(await manager.latestForSource('default', store, 'rootly')).toMatchObject({
      connector_id: 'r',
    });
    gate.resolve();
    await settle();
  });

  it('feeds the live map from the scan, only for scans of the same space', async () => {
    const { store } = setupScanStatusStore();
    const manager = createScanJobManager({ newId });
    const { status } = await startIn(manager, store, async (progress) => {
      progress.feed({ id: 'team:opex', kind: 'team', name: 'Opex' });
      progress.feed({
        id: 'service:autoops',
        kind: 'service',
        name: 'autoops',
        owner_team_id: 'team:opex',
      });
      progress.update({ teams: 1, services: 1 });
    });
    await settle();

    const page = await manager.readFeed({
      spaceId: 'default',
      store,
      scanIds: [status.scan_id],
    });
    expect(page.nodes.map(({ id }) => id)).toEqual(['team:opex', 'service:autoops']);
    expect(page.scans).toEqual([
      expect.objectContaining({
        scan_id: status.scan_id,
        state: 'done',
        counts: expect.objectContaining({ teams: 1 }),
      }),
    ]);

    const elsewhere = await manager.readFeed({
      spaceId: 'other',
      store,
      scanIds: [status.scan_id],
    });
    expect(elsewhere.nodes).toEqual([]);
  });
});
