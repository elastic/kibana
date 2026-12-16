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
import type {
  DetectionTriagerRunner,
  TriagerOutcome,
} from '../../agents/detection_triager/detection_triager_runner';
import { fakeReader, foundRows } from '../../test_utils/triager_case';
import type { EvidenceReader } from '../judge_case/evidence_reader';
import { replayStubRunner } from './replay_stub_runner';
import { replayTriage } from './replay_triage';

const NOW = Date.UTC(2026, 11, 8, 12, 0);

const signalOf = ({
  title,
  service,
  entityType = 'service',
  minutesAgo = 0,
  status = 'breached',
}: {
  title: string;
  service: string;
  entityType?: 'service' | 'source';
  minutesAgo?: number;
  status?: string;
}): DetectionSignal =>
  ({
    status,
    group_hash: `hash-${title}`,
    data: {
      title,
      description: `${title}, described.`,
      strategy: 'known_failures',
      entity: { type: entityType, name: service },
      source_id: 'src-1',
      unit: 'count',
      importance: 50,
      evidence_esql: `FROM logs | WHERE title == "${title}"`,
      details: {},
      bucket_start: NOW - (minutesAgo + 1) * MINUTE_MS,
      bucket_end: NOW - minutesAgo * MINUTE_MS,
    },
  }) as unknown as DetectionSignal;

const edge = (source: string, target: string): DependencyEdge => ({
  source,
  target,
  kind: 'ki',
  corroborated: false,
  observed_at: NOW,
});

const mapOf = (answers: Record<string, Partial<DependencyEdges>> = {}): IDependencyMap => ({
  edgesOf: async ({ service }) => ({ edges: [], coverage: 'complete', ...answers[service] }),
  neighborhoodOf: jest.fn(),
});

/** The stub's answer with a join to `eventId`, for the cases that offer it. */
const joining =
  (eventId: string): DetectionTriagerRunner =>
  async (params) => {
    const outcome = await replayStubRunner(params);
    return outcome.status === 'answered'
      ? { ...outcome, answer: { ...outcome.answer, join_event_id: eventId, severity: 'high' } }
      : outcome;
  };

const run = ({
  signals,
  runner = replayStubRunner,
  dependencyMap = mapOf(),
  deterministicAccept,
  abortSignal,
  reader = fakeReader(foundRows([{ message: 'boom' }])),
}: {
  signals: DetectionSignal[];
  runner?: DetectionTriagerRunner;
  dependencyMap?: IDependencyMap;
  deterministicAccept?: boolean;
  abortSignal?: AbortSignal;
  reader?: EvidenceReader;
}) =>
  replayTriage({
    signals,
    runner,
    runnerKind: runner === replayStubRunner ? 'stub' : 'triager',
    reader,
    dependencyMap,
    deterministicAccept,
    logger: loggingSystemMock.createLogger(),
    abortSignal,
  });

describe('replayTriage', () => {
  it('opens an event at the floor for a signal with no candidates, asking the stub once', async () => {
    const runner = jest.fn(replayStubRunner);

    const replay = await run({
      signals: [signalOf({ title: 'Checkout errors', service: 'checkout' })],
      runner,
    });

    expect(runner).toHaveBeenCalledTimes(1);
    expect(runner.mock.calls[0][0].judgeCase.kind).toBe('new_event');
    expect(replay.events).toEqual([
      expect.objectContaining({
        event_id: 'hash-Checkout errors',
        title: 'Checkout errors',
        severity: 'medium',
        members: [{ group_hash: 'hash-Checkout errors', title: 'Checkout errors' }],
      }),
    ]);
    expect(replay.counts).toMatchObject({ signals: 1, runner_calls: 1, events: 1, unscored: 0 });
  });

  it('keeps the highest severity an event was given when a later join answers lower', async () => {
    const severities = ['high', 'low'] as const;
    let joins = 0;
    const runner: DetectionTriagerRunner = async (params) => {
      const [candidate] = params.judgeCase.candidates ?? [];
      const outcome = await replayStubRunner(params);
      if (!candidate || outcome.status !== 'answered') return outcome;
      const severity = severities[joins];
      joins += 1;
      return {
        ...outcome,
        answer: { ...outcome.answer, join_event_id: candidate.event.id, severity, title: severity },
      };
    };

    const replay = await run({
      runner,
      signals: [
        signalOf({ title: 'Checkout errors', service: 'checkout', minutesAgo: 10 }),
        signalOf({ title: 'Checkout latency', service: 'checkout', minutesAgo: 5 }),
        signalOf({ title: 'Checkout timeouts', service: 'checkout' }),
      ],
    });

    expect(replay.events).toHaveLength(1);
    expect(replay.events[0]).toMatchObject({ severity: 'high', title: 'low' });
  });

  it("keeps the event's hypothesis for later join cases when a join answer gives none", async () => {
    const shown: Array<string | undefined> = [];
    const runner: DetectionTriagerRunner = async (params) => {
      const [candidate] = params.judgeCase.candidates ?? [];
      const outcome = await replayStubRunner(params);
      if (outcome.status !== 'answered') return outcome;
      if (!candidate) {
        return {
          ...outcome,
          answer: { ...outcome.answer, symptom_hypothesis: 'Checkout is down.' },
        };
      }
      shown.push(candidate.event.symptom_hypothesis);
      return { ...outcome, answer: { ...outcome.answer, join_event_id: candidate.event.id } };
    };

    await run({
      runner,
      signals: [
        signalOf({ title: 'Checkout errors', service: 'checkout', minutesAgo: 10 }),
        signalOf({ title: 'Checkout latency', service: 'checkout', minutesAgo: 5 }),
        signalOf({ title: 'Checkout timeouts', service: 'checkout' }),
      ],
    });

    expect(shown).toEqual(['Checkout is down.', 'Checkout is down.']);
  });

  it("keeps each service's strongest role across an event's answers, with the newest confidence", async () => {
    const answers = [
      {
        confidence: 0.9,
        affected: [
          ['payments', 'origin'],
          ['checkout', 'unknown'],
        ],
      },
      {
        confidence: 0.6,
        affected: [
          ['payments', 'affected'],
          ['checkout', 'affected'],
        ],
      },
    ] as const;
    let calls = 0;
    const runner: DetectionTriagerRunner = async (params) => {
      const [candidate] = params.judgeCase.candidates ?? [];
      const outcome = await replayStubRunner(params);
      if (outcome.status !== 'answered') return outcome;
      const { confidence, affected } = answers[calls];
      calls += 1;
      return {
        ...outcome,
        answer: {
          ...outcome.answer,
          ...(candidate ? { join_event_id: candidate.event.id } : {}),
          confidence,
          impact: {
            affected: affected.map(([name, role]) => ({
              name,
              kind: 'service',
              role,
              evidence_ids: [],
            })),
            gaps: [],
          },
        },
      };
    };
    const detected = signalOf({ title: 'Checkout errors', service: 'checkout', minutesAgo: 5 });
    detected.data.details = { detection_id: 'detection-1' };

    const replay = await run({
      runner,
      signals: [detected, signalOf({ title: 'Checkout latency', service: 'checkout' })],
    });

    expect(replay.events).toHaveLength(1);
    expect(replay.events[0]).toMatchObject({
      confidence: 0.6,
      affected: [
        { name: 'payments', kind: 'service', role: 'origin' },
        { name: 'checkout', kind: 'service', role: 'affected' },
      ],
      members: [
        { group_hash: 'hash-Checkout errors', detection_id: 'detection-1' },
        { group_hash: 'hash-Checkout latency' },
      ],
    });
    expect(replay.events[0].members[1]).not.toHaveProperty('detection_id');
  });

  it('sums the model usage of every runner call, and reports zeros for the stub', async () => {
    const callUsage = {
      llm_calls: 1,
      input_tokens: 800,
      output_tokens: 40,
      cached_input_tokens: 0,
    };
    const runner: DetectionTriagerRunner = async (params) => ({
      ...(await replayStubRunner(params)),
      usage: callUsage,
    });
    const signals = [
      signalOf({ title: 'Checkout errors', service: 'checkout' }),
      signalOf({ title: 'Payments errors', service: 'payments' }),
    ];

    expect((await run({ runner, signals })).usage).toEqual({
      llm_calls: 2,
      input_tokens: 1_600,
      output_tokens: 80,
      cached_input_tokens: 0,
    });
    expect((await run({ signals })).usage).toEqual({
      llm_calls: 0,
      input_tokens: 0,
      output_tokens: 0,
      cached_input_tokens: 0,
    });
  });

  it('returns nothing for no signals and skips signals that are not breached', async () => {
    expect((await run({ signals: [] })).counts).toMatchObject({ signals: 0, events: 0 });

    const replay = await run({
      signals: [
        signalOf({ title: 'Checkout recovered', service: 'checkout', status: 'recovered' }),
      ],
    });

    expect(replay.counts).toMatchObject({ skipped: 1, runner_calls: 0, events: 0 });
  });

  it('asks the triager about a related signal, joins it, and shows the next signal that event', async () => {
    const seen: Array<{ kind: string; members: number | undefined }> = [];
    const runner: DetectionTriagerRunner = async (params) => {
      const { judgeCase } = params;
      const [candidate] = judgeCase.candidates ?? [];
      seen.push({ kind: judgeCase.kind, members: candidate?.event.members.length });
      return candidate ? joining(candidate.event.id)(params) : replayStubRunner(params);
    };

    const replay = await run({
      runner,
      signals: [
        signalOf({ title: 'Checkout errors', service: 'checkout', minutesAgo: 10 }),
        signalOf({ title: 'Checkout latency', service: 'checkout', minutesAgo: 5 }),
        signalOf({ title: 'Checkout timeouts', service: 'checkout' }),
      ],
    });

    expect(seen).toEqual([
      { kind: 'new_event', members: undefined },
      { kind: 'join', members: 1 },
      { kind: 'join', members: 2 },
    ]);
    expect(replay.events).toHaveLength(1);
    expect(replay.events[0]).toMatchObject({ severity: 'high' });
    expect(replay.events[0].members.map(({ title }) => title)).toEqual([
      'Checkout errors',
      'Checkout latency',
      'Checkout timeouts',
    ]);
    expect(replay.counts).toMatchObject({
      runner_calls: 3,
      joined: 2,
      joined_deterministically: 0,
    });
    // One decision per runner call: what the case offered and the join the answer chose.
    expect(
      replay.decisions.map(({ kind, status, candidates, join_event_id: joinEventId }) => ({
        kind,
        status,
        candidates: candidates.map(({ event_id: eventId }) => eventId),
        joinEventId,
      }))
    ).toEqual([
      { kind: 'new_event', status: 'answered', candidates: [], joinEventId: undefined },
      {
        kind: 'join',
        status: 'answered',
        candidates: ['hash-Checkout errors'],
        joinEventId: 'hash-Checkout errors',
      },
      {
        kind: 'join',
        status: 'answered',
        candidates: ['hash-Checkout errors'],
        joinEventId: 'hash-Checkout errors',
      },
    ]);
    expect(replay.decisions[1].verdicts?.length).toBeGreaterThan(0);
  });

  it('lets an accepted candidate join with no triager call when acceptance is on', async () => {
    const runner = jest.fn(replayStubRunner);

    const replay = await run({
      deterministicAccept: true,
      runner,
      signals: [
        signalOf({ title: 'Checkout errors', service: 'checkout', minutesAgo: 5 }),
        signalOf({ title: 'Checkout latency', service: 'checkout' }),
      ],
    });

    expect(runner).toHaveBeenCalledTimes(1);
    expect(replay.events).toHaveLength(1);
    expect(replay.counts).toMatchObject({
      runner_calls: 1,
      joined_deterministically: 1,
      joined: 0,
    });
  });

  it('says in the result whether the stub or a triager answered', async () => {
    const signals = [signalOf({ title: 'Checkout errors', service: 'checkout' })];

    expect((await run({ signals })).runner).toBe('stub');
    expect((await run({ signals, runner: joining('none') })).runner).toBe('triager');
  });

  it('keeps the age of an event when the series that opened it breaches again', async () => {
    const kinds: string[] = [];
    const runner: DetectionTriagerRunner = async (params) => {
      kinds.push(params.judgeCase.kind);
      return replayStubRunner(params);
    };

    // The opener is 400 minutes old, past the 6 hour age limit, when its series continues; if
    // continuing restarted the age, the next signal of the service would be offered the event.
    const replay = await run({
      runner,
      signals: [
        signalOf({ title: 'Checkout errors', service: 'checkout', minutesAgo: 400 }),
        signalOf({ title: 'Checkout errors', service: 'checkout' }),
        signalOf({ title: 'Checkout latency', service: 'checkout' }),
      ],
    });

    expect(replay.counts).toMatchObject({ continued: 1, events: 2 });
    expect(kinds).toStrictEqual(['new_event', 'new_event']);
  });

  it('stops when the caller is gone, instead of recording an event per signal left', async () => {
    const runner = jest.fn(replayStubRunner);
    const controller = new AbortController();
    controller.abort();

    const replay = await run({
      runner,
      abortSignal: controller.signal,
      signals: [signalOf({ title: 'Checkout errors', service: 'checkout' })],
    });

    expect(runner).not.toHaveBeenCalled();
    expect(replay.events).toStrictEqual([]);
    expect(replay.counts).toMatchObject({ signals: 1, runner_calls: 0, unscored: 0 });
  });

  it('continues the event of a series it already holds, with no case', async () => {
    const runner = jest.fn(replayStubRunner);
    const first = signalOf({ title: 'Checkout errors', service: 'checkout', minutesAgo: 5 });

    const replay = await run({ runner, signals: [first, first] });

    expect(runner).toHaveBeenCalledTimes(1);
    expect(replay.counts).toMatchObject({ continued: 1, events: 1 });
  });

  it('tells the triager how many related events the ask left out', async () => {
    const omitted: Array<number | undefined> = [];
    const runner: DetectionTriagerRunner = async (params) => {
      omitted.push(params.judgeCase.omitted_candidates);
      return replayStubRunner(params);
    };

    await run({
      runner,
      dependencyMap: mapOf({ x: { edges: [edge('x', 'y'), edge('x', 'z')] } }),
      signals: [
        signalOf({ title: 'X errors', service: 'x', minutesAgo: 9 }),
        signalOf({ title: 'Source errors', service: 'src-1', entityType: 'source', minutesAgo: 8 }),
        signalOf({ title: 'Y errors', service: 'y', minutesAgo: 7 }),
        signalOf({ title: 'Z errors', service: 'z', minutesAgo: 6 }),
        signalOf({ title: 'X latency', service: 'x' }),
      ],
    });

    // Four candidates (same entity, source-wide, two edges); the ask keeps three.
    expect(omitted.at(-1)).toBe(1);
  });

  it('opens no event for a refuted signal and counts it', async () => {
    const refuted: DetectionTriagerRunner = async (params) => {
      const outcome = await replayStubRunner(params);
      return { ...outcome, status: 'refuted' } as TriagerOutcome;
    };

    const replay = await run({
      runner: refuted,
      signals: [signalOf({ title: 'Checkout errors', service: 'checkout' })],
    });

    expect(replay.events).toEqual([]);
    expect(replay.counts).toMatchObject({ refuted: 1, unscored: 0, events: 0 });
    // A refuted case still shows in the decisions, with the answer that refuted it.
    expect(replay.decisions).toHaveLength(1);
    expect(replay.decisions[0]).toMatchObject({ status: 'refuted', kind: 'new_event' });
    expect(replay.decisions[0].verdicts?.length).toBeGreaterThan(0);
  });

  it.each([
    ['invalid', { status: 'invalid', reason: 'cited unknown evidence', instructions_version: '1' }],
    ['failed', { status: 'failed', reason: 'timed out' }],
  ] as const)(
    'counts the %s answer unscored, keeps the signal in its own flagged event and carries on',
    async (status, outcome) => {
      const runner: DetectionTriagerRunner = jest
        .fn<ReturnType<DetectionTriagerRunner>, Parameters<DetectionTriagerRunner>>()
        .mockResolvedValueOnce(outcome)
        .mockImplementation(replayStubRunner);

      const replay = await run({
        runner,
        signals: [
          signalOf({ title: 'Checkout errors', service: 'checkout', minutesAgo: 5 }),
          signalOf({ title: 'Cart errors', service: 'cart' }),
        ],
      });

      expect(replay.unscored).toEqual([
        {
          group_hash: 'hash-Checkout errors',
          title: 'Checkout errors',
          status,
          reason: outcome.reason,
        },
      ]);
      expect(replay.events).toHaveLength(2);
      expect(replay.events[0]).toMatchObject({ severity: 'medium', unscored: outcome.reason });
      expect(replay.events[1].unscored).toBeUndefined();
      expect(replay.counts).toMatchObject({ unscored: 1, runner_calls: 2 });
      expect(replay.decisions.map(({ status: decided, reason }) => ({ decided, reason }))).toEqual([
        { decided: status, reason: outcome.reason },
        { decided: 'answered', reason: undefined },
      ]);
    }
  );

  it('counts a case that cannot be built unscored, with no runner call, and keeps its signal in a flagged event', async () => {
    const runner = jest.fn(replayStubRunner);
    const reader: EvidenceReader = {
      ...fakeReader(foundRows([])),
      read: async () => {
        throw new Error('reader broke');
      },
    };

    const replay = await run({
      runner,
      reader,
      signals: [signalOf({ title: 'Checkout errors', service: 'checkout' })],
    });

    expect(runner).not.toHaveBeenCalled();
    expect(replay.unscored).toEqual([
      expect.objectContaining({
        status: 'case_failed',
        reason: expect.stringContaining('reader broke'),
      }),
    ]);
    expect(replay.events).toEqual([
      expect.objectContaining({ severity: 'medium', unscored: expect.any(String) }),
    ]);
    expect(replay.decisions).toEqual([]);
    expect(replay.counts).toMatchObject({ unscored: 1, runner_calls: 0 });
  });

  it('reports a join whose only relation was the shared source, and a signal the topology lacks', async () => {
    const dependencyMap: IDependencyMap = {
      edgesOf: async ({ service }) => ({
        edges: [],
        coverage: 'complete',
        in_topology: service !== 'ghost',
      }),
      neighborhoodOf: jest.fn(),
    };
    const runner: DetectionTriagerRunner = async (params) => {
      const [candidate] = params.judgeCase.candidates ?? [];
      return candidate ? joining(candidate.event.id)(params) : replayStubRunner(params);
    };

    const replay = await run({
      runner,
      dependencyMap,
      signals: [
        signalOf({ title: 'Source errors', service: 'src-1', entityType: 'source', minutesAgo: 5 }),
        signalOf({ title: 'Source slowdown', service: 'src-1', entityType: 'source' }),
        signalOf({ title: 'Ghost errors', service: 'ghost' }),
      ],
    });

    expect(replay.gaps.joined_without_topology).toEqual([
      expect.objectContaining({ title: 'Source slowdown', event_id: 'hash-Source errors' }),
    ]);
    expect(replay.gaps.not_in_topology.map(({ title }) => title)).toEqual(['Ghost errors']);
  });
});
