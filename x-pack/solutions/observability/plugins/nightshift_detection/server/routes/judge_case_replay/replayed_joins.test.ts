/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type {
  DependencyEdge,
  DependencyEdges,
  IDependencyMap,
} from '../../../common/dependency_map';
import type { DetectionSignal } from '../../../common/detection_signal';
import { MINUTE_MS } from '../../../common/time';
import { replayJoins } from './replayed_joins';

const NOW = Date.UTC(2026, 11, 8, 12, 0);

const signalOf = ({
  title,
  service,
  sourceId = 'src-1',
  minutesAgo = 0,
  status = 'breached',
}: {
  title: string;
  service: string;
  sourceId?: string | null;
  minutesAgo?: number;
  status?: string;
}): DetectionSignal =>
  ({
    status,
    group_hash: `hash-${title}`,
    data: {
      title,
      strategy: 'known_failures',
      entity: { type: 'service', name: service },
      bucket_end: NOW - minutesAgo * MINUTE_MS,
      ...(sourceId === null ? {} : { source_id: sourceId }),
    },
  }) as unknown as DetectionSignal;

const edge = (source: string, target: string): DependencyEdge => ({
  source,
  target,
  kind: 'ki',
  corroborated: false,
  observed_at: NOW,
});

const mapOf = (answers: Record<string, Partial<DependencyEdges>>): IDependencyMap => ({
  edgesOf: async ({ service }) => ({ edges: [], coverage: 'complete', ...answers[service] }),
  neighborhoodOf: jest.fn(),
});

describe('replayJoins', () => {
  const logger = loggingSystemMock.createLogger();

  it('lists the candidates first, then why every other signal is not one', async () => {
    const signals = [
      signalOf({ title: 'Checkout errors', service: 'checkout' }),
      signalOf({ title: 'Cart errors', service: 'cart', sourceId: 'src-2' }),
      signalOf({ title: 'Inventory errors', service: 'inventory', minutesAgo: 5 }),
      signalOf({ title: 'Search errors', service: 'search', minutesAgo: 45 }),
      signalOf({ title: 'Payments errors', service: 'payments', minutesAgo: 10 }),
    ];
    const dependencyMap = mapOf({
      checkout: { edges: [edge('checkout', 'payments'), edge('checkout', 'search')] },
    });

    const [first] = await replayJoins({ signals, dependencyMap, logger });

    if ('skipped' in first) {
      throw new Error('the checkout signal should have been replayed');
    }
    expect(first.stand_ins.map(({ title, outcome }) => [title, outcome.kind])).toEqual([
      ['Payments errors', 'candidate'],
      ['Search errors', 'outside_window'],
      ['Inventory errors', 'no_relation'],
      ['Cart errors', 'other_source'],
    ]);
    expect(first.stand_ins[0].outcome).toMatchObject({
      relation: 'ki_edge',
      via: 'payments',
      minutes_apart: 10,
    });
    expect(first.stand_ins[1].outcome).toMatchObject({
      relation: 'ki_edge',
      minutes_apart: 45,
      window_minutes: 30,
    });
    expect(first.topology).toEqual({ status: 'read', coverage: 'complete' });
  });

  // An older signal was processed before a newer one existed, so it can never have joined it.
  it('never offers a signal an event that is newer than it', async () => {
    const signals = [
      signalOf({ title: 'Old checkout errors', service: 'checkout', minutesAgo: 120 }),
      signalOf({ title: 'New payments errors', service: 'payments' }),
    ];
    const dependencyMap = mapOf({
      checkout: { edges: [edge('checkout', 'payments')] },
      payments: { edges: [edge('checkout', 'payments')] },
    });

    const [older, newer] = await replayJoins({ signals, dependencyMap, logger });

    if ('skipped' in older || 'skipped' in newer) {
      throw new Error('both signals should have been replayed');
    }
    expect(older.stand_ins.map(({ outcome }) => outcome.kind)).toEqual(['newer']);
    expect(newer.stand_ins.map(({ outcome }) => outcome.kind)).toEqual(['outside_window']);
  });

  it('tells each stand-in how it compares with its normal, without scoring on it', async () => {
    const signals = [
      signalOf({ title: 'Checkout errors', service: 'checkout' }),
      signalOf({ title: 'Payments errors', service: 'payments', minutesAgo: 5 }),
    ];
    const dependencyMap = mapOf({ checkout: { edges: [edge('checkout', 'payments')] } });

    const [first] = await replayJoins({
      signals,
      comparisons: new Map([['hash-Payments errors', 'within_normal']]),
      dependencyMap,
      logger,
    });

    if ('skipped' in first) {
      throw new Error('the checkout signal should have been replayed');
    }
    expect(first.stand_ins[0]).toMatchObject({
      comparison: 'within_normal',
      outcome: { kind: 'candidate' },
    });
  });

  it('orders two signals of one minute, so only the later series sees the other as an event', async () => {
    const signals = [
      signalOf({ title: 'A checkout errors', service: 'checkout' }),
      signalOf({ title: 'B payments errors', service: 'payments' }),
    ];
    const dependencyMap = mapOf({
      checkout: { edges: [edge('checkout', 'payments')] },
      payments: { edges: [edge('checkout', 'payments')] },
    });

    const [first, second] = await replayJoins({ signals, dependencyMap, logger });

    if ('skipped' in first || 'skipped' in second) {
      throw new Error('both signals should have been replayed');
    }
    expect(first.stand_ins[0].outcome.kind).toBe('newer');
    expect(second.stand_ins[0].outcome).toMatchObject({ kind: 'candidate', minutes_apart: 0 });
  });

  it('skips a signal that is not breached or has no source, and does not use it as an event', async () => {
    const signals = [
      signalOf({ title: 'Checkout errors', service: 'checkout' }),
      signalOf({ title: 'Recovered', service: 'checkout', status: 'recovered' }),
      signalOf({ title: 'No source', service: 'checkout', sourceId: null }),
    ];

    const [first, recovered, noSource] = await replayJoins({
      signals,
      dependencyMap: mapOf({}),
      logger,
    });

    expect(first).toEqual({ topology: { status: 'read', coverage: 'complete' }, stand_ins: [] });
    expect(recovered).toEqual({ skipped: expect.stringContaining('recovered') });
    expect(noSource).toEqual({ skipped: expect.stringContaining('no source') });
  });

  it('still scores the entity relations when the map cannot be read, and logs it', async () => {
    const dependencyMap: IDependencyMap = {
      edgesOf: async () => {
        throw new Error('map down');
      },
      neighborhoodOf: jest.fn(),
    };

    const [first] = await replayJoins({
      signals: [
        signalOf({ title: 'Checkout errors', service: 'checkout' }),
        signalOf({ title: 'Checkout again', service: 'checkout', minutesAgo: 3 }),
      ],
      dependencyMap,
      logger,
    });

    if ('skipped' in first) {
      throw new Error('the checkout signal should have been replayed');
    }
    expect(first.topology).toEqual({ status: 'not_applicable', reason: 'not_read' });
    expect(first.stand_ins[0].outcome).toMatchObject({
      kind: 'candidate',
      relation: 'same_entity',
    });
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('map down'));
  });

  // A feature id is not always a topology node: a linked id the topology lacks is no node.
  it('ignores linked ids the topology does not have, and keeps a service its own name', async () => {
    const linking = (signal: DetectionSignal, linked: string[]): DetectionSignal =>
      ({
        ...signal,
        data: { ...signal.data, details: { linked_feature_ids: linked } },
      }) as unknown as DetectionSignal;
    const sourceEntity = (signal: DetectionSignal): DetectionSignal =>
      ({
        ...signal,
        data: { ...signal.data, entity: { type: 'source', name: 'src-1' } },
      }) as unknown as DetectionSignal;
    const signals = [
      linking(sourceEntity(signalOf({ title: 'Config errors', service: 'x' })), ['db-config']),
      linking(sourceEntity(signalOf({ title: 'Log errors', service: 'y', minutesAgo: 5 })), [
        'log-config',
      ]),
      linking(signalOf({ title: 'Payments errors', service: 'payments', minutesAgo: 8 }), [
        'ledger-config',
      ]),
    ];
    const notInTopology: Partial<DependencyEdges> = { in_topology: false };
    const dependencyMap = mapOf({
      'db-config': notInTopology,
      'log-config': notInTopology,
      'ledger-config': notInTopology,
      payments: { in_topology: true, edges: [] },
    });

    const [config, , payments] = await replayJoins({ signals, dependencyMap, logger });

    if ('skipped' in config || 'skipped' in payments) {
      throw new Error('the signals should have been replayed');
    }
    expect(config.stand_ins[0].outcome).toMatchObject({
      kind: 'candidate',
      relation: 'same_source',
    });
    expect(payments.topology).toMatchObject({ status: 'read', in_topology: true });
  });
});
