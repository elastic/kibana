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
import { JOIN_DECISION_SETTINGS } from '../../lib/triage/joins/constants';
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

  // Also the reject rules of #2075: a name mention alone (Inventory's title names checkout) relates
  // nothing, and a KI edge that is not corroborated (every edge here) and too far apart (Search) is
  // not a candidate.
  it('lists the candidates first, then why every other signal is not one', async () => {
    const signals = [
      signalOf({ title: 'Checkout errors', service: 'checkout' }),
      signalOf({ title: 'Cart errors', service: 'cart', sourceId: 'src-2' }),
      signalOf({ title: 'Inventory calls to checkout fail', service: 'inventory', minutesAgo: 5 }),
      signalOf({ title: 'Search errors', service: 'search', minutesAgo: 45 }),
      signalOf({ title: 'Payments errors', service: 'payments', minutesAgo: 10 }),
    ];
    const dependencyMap = mapOf({
      checkout: { edges: [edge('checkout', 'payments'), edge('checkout', 'search')] },
    });

    const [first] = await replayJoins({ signals, nodes: new Map(), dependencyMap, logger });

    if ('skipped' in first) {
      throw new Error('the checkout signal should have been replayed');
    }
    expect(first.stand_ins.map(({ title, outcome }) => [title, outcome.kind])).toEqual([
      ['Payments errors', 'candidate'],
      ['Search errors', 'outside_window'],
      ['Inventory calls to checkout fail', 'no_relation'],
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

  it('says a dependency that too many services share is why a signal is not a candidate', async () => {
    const signals = [
      signalOf({ title: 'Red errors', service: 'red' }),
      signalOf({ title: 'Blue errors', service: 'blue', minutesAgo: 5 }),
    ];
    const callers = ['red', 'blue', ...Array.from({ length: 9 }, (_, index) => `caller-${index}`)];
    const edges = callers.map((caller) => edge(caller, 'store'));

    const [red] = await replayJoins({
      signals,
      nodes: new Map(),
      dependencyMap: mapOf({ red: { edges }, blue: { edges } }),
      logger,
    });

    if ('skipped' in red) {
      throw new Error('the red signal should have been replayed');
    }
    expect(red.candidates).toEqual([]);
    expect(red.stand_ins[0].outcome).toMatchObject({
      kind: 'over_fan_in',
      relation: 'shared_dependency',
      via: 'store',
      minutes_apart: 5,
      max_fan_in: 10,
    });
    expect(red.debug_decision).toEqual({ decision: 'new', rule: 'no_candidates' });
  });

  it('asks about a shared node that too many services depend on, and returns the settings it decided with', async () => {
    const signals = [
      signalOf({ title: 'Gateway errors', service: 'gateway' }),
      signalOf({ title: 'Checkout errors', service: 'checkout', minutesAgo: 5 }),
    ];
    const callers = Array.from({ length: 11 }, (_, index) => edge(`caller-${index}`, 'gateway'));
    const nodes = new Map([['hash-Checkout errors', ['gateway']]]);

    const [gateway] = await replayJoins({
      signals,
      nodes,
      dependencyMap: mapOf({ gateway: { edges: callers } }),
      logger,
    });

    if ('skipped' in gateway) {
      throw new Error('the gateway signal should have been replayed');
    }
    expect(gateway.stand_ins[0].outcome).toMatchObject({
      kind: 'candidate',
      relation: 'shared_node',
      via: 'gateway',
      minutes_apart: 5,
    });
    expect(gateway.debug_decision).toMatchObject({ decision: 'ask', rule: 'uncertain' });
    expect(gateway.debug_decision_settings).toEqual(JOIN_DECISION_SETTINGS);
  });

  it('names the relation scoring would use for a signal outside its window', async () => {
    const signals = [
      signalOf({ title: 'Gateway errors', service: 'gateway' }),
      signalOf({ title: 'Checkout errors', service: 'checkout', minutesAgo: 90 }),
    ];
    const callers = Array.from({ length: 11 }, (_, index) => edge(`caller-${index}`, 'gateway'));
    const nodes = new Map([['hash-Checkout errors', ['gateway']]]);

    const [gateway] = await replayJoins({
      signals,
      nodes,
      dependencyMap: mapOf({ gateway: { edges: callers } }),
      logger,
    });

    if ('skipped' in gateway) {
      throw new Error('the gateway signal should have been replayed');
    }
    expect(gateway.stand_ins[0].outcome).toMatchObject({
      kind: 'outside_window',
      relation: 'shared_node',
      via: 'gateway',
    });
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

    const [older, newer] = await replayJoins({ signals, nodes: new Map(), dependencyMap, logger });

    if ('skipped' in older || 'skipped' in newer) {
      throw new Error('both signals should have been replayed');
    }
    expect(older.stand_ins.map(({ outcome }) => outcome.kind)).toEqual(['newer']);
    expect(newer.stand_ins.map(({ outcome }) => outcome.kind)).toEqual(['outside_window']);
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

    const [first, second] = await replayJoins({ signals, nodes: new Map(), dependencyMap, logger });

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
      nodes: new Map(),
      dependencyMap: mapOf({}),
      logger,
    });

    expect(first).toEqual({
      topology: { status: 'read', coverage: 'complete' },
      candidates: [],
      debug_decision: { decision: 'new', rule: 'no_candidates' },
      debug_decision_settings: JOIN_DECISION_SETTINGS,
      stand_ins: [],
    });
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
      nodes: new Map(),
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
});
