/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { TRIAGE_DECISIONS_AI_INDEX_DEST } from '../../../common/step_types/triage_decisions_index';
import { groupByStrictKey, strictKeyTag } from '../../alert_triage/fp_decisions';
import { getTriageStoreFpDecisionsStepDefinition } from './store_fp_decisions_step';

const processSource = (executable: string) => ({
  'kibana.alert.rule.uuid': 'rule-1',
  'kibana.alert.rule.name': 'Rule One',
  'kibana.alert.rule.revision': 3,
  host: { os: { type: 'windows' } },
  process: { executable, code_signature: { subject_name: 'Acme' } },
});

/** `count` alerts per executable: [['a.exe', 3]] gives alerts a.exe-0 .. a.exe-2. */
const alertsOf = (executables: Array<[string, number]>) =>
  executables.flatMap(([executable, count]) =>
    Array.from({ length: count }, (_, index) => ({
      _id: `${executable}-${index}`,
      _source: processSource(executable),
    }))
  );

const hashOf = (executable: string, spaceId = 'default') =>
  groupByStrictKey({
    alerts: [{ id: 'x', doc: processSource(executable) }],
    spaceId,
  }).groups[0].hash;

const setup = ({
  alerts,
  keysWithVerdicts = [],
  enabled = true,
  bulkResponse = { errors: false, items: [] as unknown[] },
  searchFails = false,
  closedAsOther = [],
  closedWithoutReason = [],
  mode = 'shadow',
  runSpace = 'default',
  replacedDecisions = [],
}: {
  alerts: Array<{ _id: string; _source: Record<string, unknown> }>;
  keysWithVerdicts?: string[];
  enabled?: boolean;
  bulkResponse?: { errors: boolean; items: unknown[] };
  searchFails?: boolean;
  /** Ids of alerts an analyst closed with a reason other than false positive. */
  closedAsOther?: string[];
  /** Ids of alerts that are closed with no reason at all. */
  closedWithoutReason?: string[];
  mode?: 'off' | 'shadow' | 'on';
  /** The space of the workflow run. */
  runSpace?: string;
  /** What `mget` finds under the ids about to be written. */
  replacedDecisions?: Array<Record<string, unknown>>;
}) => {
  const callKibanaApi = jest.fn(async ({ body }: { body: { aggs?: unknown; query?: unknown } }) => {
    if (body.aggs) {
      if (searchFails) throw new Error('search failed');
      return {
        body: {
          aggregations: {
            keys: { buckets: keysWithVerdicts.map((exe) => ({ key: strictKeyTag(hashOf(exe)) })) },
          },
        },
      };
    }
    if (JSON.stringify(body.query).includes('workflow_reason')) {
      return {
        body: {
          hits: {
            hits: [
              ...closedAsOther.map((_id) => ({
                _id,
                _source: { 'kibana.alert.workflow_reason': 'true_positive' },
              })),
              ...closedWithoutReason.map((_id) => ({ _id, _source: {} })),
            ],
          },
        },
      };
    }
    return { body: { hits: { hits: alerts } } };
  });
  const bulk = jest.fn(async () => bulkResponse);
  const mget = jest.fn(async () => ({ docs: replacedDecisions }));
  const isContextEngineEnabled = jest.fn(async () => enabled);
  const run = (input: Record<string, unknown>) =>
    getTriageStoreFpDecisionsStepDefinition({
      isContextEngineEnabled,
      getMode: async () => mode,
    }).handler({
      input: {
        outcome: 'approved',
        alert_ids: alerts.map(({ _id }) => _id),
        autonomy: 'manual',
        proposal_id: 'proposal-1',
        investigation_id: 'conversation-1',
        approver: 'analyst',
        ...input,
      },
      contextManager: {
        callKibanaApi,
        getContext: () => ({ workflow: { spaceId: runSpace } }),
        getFakeRequest: () => ({}),
        getScopedEsClient: () => ({ bulk, mget }),
      },
      logger: { warn: jest.fn() },
    } as unknown as StepHandlerContext<unknown, unknown>);
  return { run, callKibanaApi, bulk, mget, isContextEngineEnabled };
};

const written = (bulk: jest.Mock) =>
  (bulk.mock.calls[0] as unknown as [{ operations: Array<Record<string, any>> }])[0].operations;

describe('triage store decisions step', () => {
  it('leaves alerts an analyst closed as a true positive out of the evidence', async () => {
    const { run, bulk } = setup({
      alerts: alertsOf([['a.exe', 3]]),
      closedAsOther: ['a.exe-0'],
    });

    const { output } = await run({});

    expect(output).toEqual(expect.objectContaining({ keys_below_minimum: 1, written: 0 }));
    expect(bulk).not.toHaveBeenCalled();
  });

  it('blocks a pattern when one of its alerts was closed as a true positive, whatever the other evidence', async () => {
    const { run, bulk } = setup({
      alerts: alertsOf([['a.exe', 4]]),
      closedAsOther: ['a.exe-0'],
    });

    const { output } = await run({});

    expect(output).toEqual(
      expect.objectContaining({ keys_with_other_verdicts: 1, written: 0, skip_reason: 'none' })
    );
    expect(bulk).not.toHaveBeenCalled();
  });

  it('reports a key below the minimum, not "no strict keys", when all its alerts were closed with no reason', async () => {
    const { run, bulk } = setup({
      alerts: alertsOf([['a.exe', 3]]),
      closedWithoutReason: ['a.exe-0', 'a.exe-1', 'a.exe-2'],
    });

    const { output } = await run({});

    expect(output).toEqual(
      expect.objectContaining({ skip_reason: 'none', keys_seen: 1, keys_below_minimum: 1 })
    );
    expect(bulk).not.toHaveBeenCalled();
  });

  it('does not count an alert closed with no reason as evidence of a false positive', async () => {
    const { run, bulk } = setup({
      alerts: alertsOf([['a.exe', 3]]),
      closedWithoutReason: ['a.exe-0'],
    });

    const { output } = await run({});

    expect(output).toEqual(expect.objectContaining({ keys_below_minimum: 1, written: 0 }));
    expect(bulk).not.toHaveBeenCalled();
  });

  it('does not block a pattern for an alert closed with no reason, when the rest is enough evidence', async () => {
    const { run, bulk } = setup({
      alerts: alertsOf([['a.exe', 4]]),
      closedWithoutReason: ['a.exe-0'],
    });

    const { output } = await run({});

    expect(output).toEqual(expect.objectContaining({ keys_with_other_verdicts: 0, written: 1 }));
    expect(bulk).toHaveBeenCalled();
  });

  it('does not look at close reasons for a dismissal, which needs no evidence', async () => {
    const { run, bulk, callKibanaApi } = setup({
      alerts: alertsOf([['a.exe', 1]]),
      closedAsOther: ['a.exe-0'],
    });

    await run({ outcome: 'dismissed' });

    expect(JSON.stringify(callKibanaApi.mock.calls)).not.toContain('workflow_reason');
    expect(bulk).toHaveBeenCalled();
  });

  it('stores one decision per exact pattern with enough approved alerts, under an id from the key', async () => {
    const { run, bulk } = setup({
      alerts: alertsOf([
        ['a.exe', 3],
        ['b.exe', 2],
      ]),
    });

    const { output } = await run({});

    expect(output).toEqual(
      expect.objectContaining({
        skip_reason: 'none',
        written: 1,
        keys_seen: 2,
        keys_below_minimum: 1,
      })
    );
    const [action, doc] = written(bulk);
    expect(action.index).toEqual({
      _index: TRIAGE_DECISIONS_AI_INDEX_DEST.value,
      _id: `fp-decision-${hashOf('a.exe')}`,
    });
    expect(doc).toEqual(
      expect.objectContaining({
        type: 'security.fp_decision',
        id: `fp-decision-${hashOf('a.exe')}`,
        // Without it Context Engine shows the decision (conditions, approver) in every space.
        permissions: { kibana: { privileges: [{ space: 'default' }] } },
      })
    );
  });

  it("scopes the decision to the run's own space, so no run can write one for another space", async () => {
    const { run, bulk } = setup({ alerts: alertsOf([['a.exe', 3]]), runSpace: 'team' });

    await run({});

    const [action, doc] = written(bulk);
    expect(hashOf('a.exe', 'team')).not.toBe(hashOf('a.exe'));
    expect(action.index._id).toBe(`fp-decision-${hashOf('a.exe', 'team')}`);
    expect(doc.permissions).toEqual({ kibana: { privileges: [{ space: 'team' }] } });
    expect(doc.attributes.space_id).toBe('team');
  });

  it('stores no approval when an alert of the proposal cannot be read, since it may be a true positive', async () => {
    const alerts = alertsOf([['a.exe', 3]]);
    const { run, bulk } = setup({ alerts });

    const { output } = await run({ alert_ids: [...alerts.map(({ _id }) => _id), 'unread'] });

    expect(output).toEqual(expect.objectContaining({ skip_reason: 'alerts_missing', written: 0 }));
    expect(bulk).not.toHaveBeenCalled();
  });

  it('still stores a dismissal when an alert cannot be read, because a dismissal needs no evidence', async () => {
    const alerts = alertsOf([['a.exe', 1]]);
    const { run, bulk } = setup({ alerts });

    const { output } = await run({
      outcome: 'dismissed',
      alert_ids: [...alerts.map(({ _id }) => _id), 'unread'],
    });

    expect(output).toEqual(expect.objectContaining({ skip_reason: 'none', written: 1 }));
    expect(bulk).toHaveBeenCalledTimes(1);
  });

  it('stores nothing for a key that has an earlier true positive or inconclusive alert', async () => {
    const { run, bulk } = setup({
      alerts: alertsOf([
        ['a.exe', 3],
        ['b.exe', 3],
      ]),
      keysWithVerdicts: ['a.exe'],
    });

    const { output } = await run({});

    expect(output).toEqual(expect.objectContaining({ written: 1, keys_with_other_verdicts: 1 }));
    expect(written(bulk)[0].index._id).toBe(`fp-decision-${hashOf('b.exe')}`);
  });

  it('looks up the verdicts of only the keys that are big enough', async () => {
    const { run, callKibanaApi } = setup({
      alerts: alertsOf([
        ['a.exe', 3],
        ['b.exe', 1],
      ]),
    });

    await run({});

    const lookup = callKibanaApi.mock.calls.find(([{ body }]) => body.aggs)![0].body;
    expect(JSON.stringify(lookup.query)).toContain(strictKeyTag(hashOf('a.exe')));
    expect(JSON.stringify(lookup.query)).not.toContain(strictKeyTag(hashOf('b.exe')));
  });

  it('writes nothing when the verdict lookup fails, instead of guessing', async () => {
    const { run, bulk } = setup({ alerts: alertsOf([['a.exe', 3]]), searchFails: true });

    const { output } = await run({});

    expect(output).toEqual(expect.objectContaining({ skip_reason: 'storage_failure', written: 0 }));
    expect(bulk).not.toHaveBeenCalled();
  });

  it('stores nothing for a supervised approval, which nobody looked at', async () => {
    const { run, bulk, callKibanaApi } = setup({ alerts: alertsOf([['a.exe', 3]]) });

    const { output } = await run({ autonomy: 'supervised' });

    expect(output).toEqual(expect.objectContaining({ skip_reason: 'supervised', written: 0 }));
    expect(bulk).not.toHaveBeenCalled();
    expect(callKibanaApi).not.toHaveBeenCalled();
  });

  it('stores nothing while the flag is off, so off means no decision work at all', async () => {
    // Customers can turn AlertZero and Context Engine on. Until the follow-ups that `on` needs
    // have landed, the flag defaults to `off`, and that must also stop decisions being written.
    const { run, bulk, callKibanaApi, isContextEngineEnabled } = setup({
      alerts: alertsOf([['a.exe', 3]]),
      mode: 'off',
    });

    const { output } = await run({});

    expect(output).toEqual(expect.objectContaining({ skip_reason: 'off', written: 0 }));
    expect(bulk).not.toHaveBeenCalled();
    expect(callKibanaApi).not.toHaveBeenCalled();
    expect(isContextEngineEnabled).not.toHaveBeenCalled();
  });

  it.each(['shadow', 'on'] as const)('stores decisions in %s', async (mode) => {
    const { run, bulk } = setup({ alerts: alertsOf([['a.exe', 3]]), mode });

    await run({});

    expect(bulk).toHaveBeenCalledTimes(1);
  });

  it('stores nothing while the Context Engine is off, without reading any alert', async () => {
    const { run, bulk, callKibanaApi } = setup({
      alerts: alertsOf([['a.exe', 3]]),
      enabled: false,
    });

    const { output } = await run({});

    expect(output).toEqual(expect.objectContaining({ skip_reason: 'disabled' }));
    expect(bulk).not.toHaveBeenCalled();
    expect(callKibanaApi).not.toHaveBeenCalled();
  });

  it('does not fail the run when the setting cannot be read', async () => {
    const { run, isContextEngineEnabled } = setup({ alerts: alertsOf([['a.exe', 3]]) });
    isContextEngineEnabled.mockRejectedValueOnce(new Error('saved objects down'));

    const { output } = await run({});

    expect(output).toEqual(expect.objectContaining({ skip_reason: 'storage_failure' }));
  });

  it('reports denied when the worker may not write the index', async () => {
    const forbidden = { errors: true, items: [{ index: { status: 403, error: { type: 'x' } } }] };
    const { run } = setup({ alerts: alertsOf([['a.exe', 3]]), bulkResponse: forbidden });

    const { output } = await run({});

    expect(output).toEqual(
      expect.objectContaining({ skip_reason: 'denied', written: 0, failed: 1 })
    );
  });

  it.each([429, 503])(
    'reports a storage failure when every write fails with %i',
    async (status) => {
      const failing = { errors: true, items: [{ index: { status, error: { type: 'x' } } }] };
      const { run } = setup({ alerts: alertsOf([['a.exe', 3]]), bulkResponse: failing });

      const { output } = await run({});

      expect(output).toEqual(
        expect.objectContaining({ skip_reason: 'storage_failure', written: 0, failed: 1 })
      );
    }
  );

  it('keeps the memory link of the decision a re-approval replaces, and reports what it wrote', async () => {
    const id = `fp-decision-${hashOf('a.exe')}`;
    const { run, bulk } = setup({
      alerts: alertsOf([['a.exe', 3]]),
      replacedDecisions: [
        {
          _id: id,
          found: true,
          _source: { attributes: { memory_id: 'memory-1', memory_user_id: 'service_account:x' } },
        },
      ],
    });

    const { output } = await run({});

    expect(output).toEqual(expect.objectContaining({ written: 1, decision_ids: [id] }));
    expect(written(bulk)[1].attributes).toEqual(
      expect.objectContaining({
        memory_id: 'memory-1',
        memory_user_id: 'service_account:x',
        proposal_id: 'proposal-1',
      })
    );
  });

  it('writes a decision with no memory link when the one it replaces has none', async () => {
    const { run, bulk } = setup({ alerts: alertsOf([['a.exe', 3]]) });

    await run({});

    expect(written(bulk)[1].attributes).not.toHaveProperty('memory_id');
    expect(written(bulk)[1].attributes.approvals).toEqual([
      expect.objectContaining({
        investigation_id: 'conversation-1',
        proposal_id: 'proposal-1',
        approver: 'analyst',
        alert_count: 3,
      }),
    ]);
  });

  describe('the approvals a re-approval keeps', () => {
    const id = `fp-decision-${hashOf('a.exe')}`;
    const inForce = (attributes: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
      _id: id,
      found: true,
      _source: {
        type: 'security.fp_decision',
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        attributes: { decision: 'false_positive', ...attributes },
        ...extra,
      },
    });
    const earlier = {
      investigation_id: 'conversation-0',
      proposal_id: 'proposal-0',
      approver: 'analyst',
      decided_at: '2026-12-01T00:00:00.000Z',
      alert_count: 6,
    };

    it('appends the new approval to those the replaced decision kept', async () => {
      const { run, bulk } = setup({
        alerts: alertsOf([['a.exe', 3]]),
        replacedDecisions: [inForce({ approvals: [earlier] })],
      });

      await run({});

      expect(written(bulk)[1].attributes.approvals).toEqual([
        earlier,
        expect.objectContaining({ investigation_id: 'conversation-1', alert_count: 3 }),
      ]);
    });

    it('counts a replaced decision stored without approvals as its own one approval', async () => {
      const { run, bulk } = setup({
        alerts: alertsOf([['a.exe', 3]]),
        replacedDecisions: [inForce(earlier)],
      });

      await run({});

      expect(
        written(bulk)[1].attributes.approvals.map(
          ({ investigation_id: investigationId }: { investigation_id: string }) => investigationId
        )
      ).toEqual(['conversation-0', 'conversation-1']);
    });

    it.each([
      ['revoked', { governance: { lifecycle: { status: 'deleted' } } }],
      ['expired', { expires_at: '2026-01-01T00:00:00.000Z' }],
    ])('starts over when the replaced decision was %s', async (_, extra) => {
      const { run, bulk } = setup({
        alerts: alertsOf([['a.exe', 3]]),
        replacedDecisions: [inForce({ approvals: [earlier] }, extra)],
      });

      await run({});

      expect(written(bulk)[1].attributes.approvals).toEqual([
        expect.objectContaining({ investigation_id: 'conversation-1' }),
      ]);
    });

    it('keeps no approvals on a dismissal', async () => {
      const { run, bulk } = setup({ alerts: alertsOf([['a.exe', 3]]) });

      await run({ outcome: 'dismissed' });

      expect(written(bulk)[1].attributes).not.toHaveProperty('approvals');
    });
  });

  it('counts the decisions that failed and those that were stored', async () => {
    const partial = {
      errors: true,
      items: [{ index: { status: 201 } }, { index: { status: 500, error: { type: 'x' } } }],
    };
    const { run, bulk } = setup({
      alerts: alertsOf([
        ['a.exe', 3],
        ['b.exe', 3],
      ]),
      bulkResponse: partial,
    });

    const { output } = await run({});

    expect(output).toEqual(
      expect.objectContaining({
        skip_reason: 'none',
        written: 1,
        failed: 1,
        decision_ids: [written(bulk)[0].index._id],
      })
    );
  });

  it('stores no decision for alerts with no strict key', async () => {
    const cloud = Array.from({ length: 4 }, (_, index) => ({
      _id: `c-${index}`,
      _source: { 'kibana.alert.rule.uuid': 'cloud-rule', user: { name: 'u' } },
    }));
    const { run, bulk } = setup({ alerts: cloud });

    const { output } = await run({});

    expect(output).toEqual(
      expect.objectContaining({ skip_reason: 'no_strict_keys', alerts_without_strict_key: 4 })
    );
    expect(bulk).not.toHaveBeenCalled();
  });

  it('stores a dismissed pattern as do-not-propose, with no minimum and no verdict lookup', async () => {
    const { run, bulk, callKibanaApi } = setup({ alerts: alertsOf([['a.exe', 1]]) });

    const { output } = await run({ outcome: 'dismissed' });

    expect(output).toEqual(expect.objectContaining({ written: 1 }));
    expect(written(bulk)[0].index._id).toBe(`fp-dismissal-${hashOf('a.exe')}`);
    expect(written(bulk)[1].attributes.decision).toBe('do_not_propose');
    expect(callKibanaApi.mock.calls.some(([{ body }]) => body.aggs)).toBe(false);
  });
});
