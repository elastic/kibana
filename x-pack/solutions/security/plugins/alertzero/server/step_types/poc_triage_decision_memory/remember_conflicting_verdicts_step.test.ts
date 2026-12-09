/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContextEnginePluginStart } from '@kbn/context-engine-plugin/server';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { decisionId } from '../../alert_triage/fp_decisions';
import { hashKey } from '../../alert_triage/key_tags';
import { buildPatternKeys } from '../../alert_triage/pattern_key';
import { getPocRememberConflictingVerdictsStepDefinition } from './remember_conflicting_verdicts_step';

const alertSource = {
  'kibana.alert.rule.uuid': 'rule-1',
  'kibana.alert.rule.revision': 1,
  'event.category': ['process'],
  'host.os.type': 'windows',
  'process.executable': 'C:\\Acme\\update.exe',
  'process.code_signature.subject_name': 'Acme',
  'process.parent.executable': 'C:\\Windows\\System32\\services.exe',
  'process.command_line': 'update.exe --run payload',
};
const DECISION_ID = decisionId(
  'false_positive',
  hashKey('default', buildPatternKeys(alertSource).strict as string)
);

const decision = (overrides: Record<string, unknown> = {}) => ({
  id: DECISION_ID,
  type: 'security.fp_decision',
  expires_at: new Date(Date.now() + 86_400_000).toISOString(),
  attributes: {
    decision: 'false_positive',
    space_id: 'default',
    rule_id: 'rule-1',
    rule_revision: 1,
    rule_name: 'Rule',
    condition: ['process.executable=c:\\acme\\update.exe'],
    alert_count: 6,
    decided_at: '2026-12-01T00:00:00.000Z',
    proposal_id: 'proposal-1',
    investigation_id: 'investigation-1',
  },
  ...overrides,
});

const setup = ({ stored = decision() }: { stored?: Record<string, unknown> | null } = {}) => {
  const remember = jest.fn(async () => ({ id: 'new-memory' }));
  const es = {
    search: jest.fn(async () => ({ hits: { hits: [{ _id: 'a1', _source: alertSource }] } })),
    mget: jest.fn(async ({ ids }: { ids: string[] }) => ({
      docs: ids.map((id) =>
        stored && id === DECISION_ID
          ? { _id: id, found: true, _source: stored }
          : { _id: id, found: false }
      ),
    })),
  };
  const contextEngine = {
    getSessionMemoryClient: () => ({ remember }),
  } as unknown as ContextEnginePluginStart;
  const contextManager = {
    getFakeRequest: () => ({}),
    getContext: () => ({ workflow: { spaceId: 'default' } }),
    getScopedEsClient: () => es,
  };
  const step = getPocRememberConflictingVerdictsStepDefinition({
    getContextEngine: () => contextEngine,
  });
  const run = (classification = 'true_positive') =>
    step.handler({
      input: {
        verdicts: [
          {
            alert_id: 'a1',
            classification,
            confidence_score: 0.95,
            rationale: 'Gate C: encoded PowerShell.',
            contributing_factors: ['Encoded PowerShell'],
          },
        ],
        investigation_id: 'investigation-2',
        ai_index_ids: ['security-shared-memory-contradiction-linked'],
      },
      contextManager,
      logger: { warn: jest.fn() },
    } as unknown as StepHandlerContext<unknown, unknown>);
  return { run, remember, es };
};

describe('POC conflicting verdict memory step', () => {
  it('writes one memory for the active approved decision whose exact pattern a true positive matches', async () => {
    const { run, remember } = setup();

    const { output } = await run();

    expect(output).toEqual({
      memories: [{ decision_id: DECISION_ID, memory_id: 'new-memory', alert_ids: ['a1'] }],
      alerts_without_decision: 0,
      failed: [],
    });
    expect(remember).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'investigation-2',
        aiIndexIds: ['security-shared-memory-contradiction-linked'],
        attributes: expect.objectContaining({
          source: 'alertzero.alert_triage.conflicting_verdict',
          decision_id: DECISION_ID,
          alert_ids: 'a1',
        }),
      })
    );
    expect(remember.mock.calls[0]).not.toHaveProperty('0.id');
  });

  it('writes nothing for a pattern with no decision, or a revoked one', async () => {
    for (const stored of [null, decision({ governance: { lifecycle: { status: 'deleted' } } })]) {
      const { run, remember } = setup({ stored });

      const { output } = await run();

      expect(output).toEqual({ memories: [], alerts_without_decision: 1, failed: [] });
      expect(remember).not.toHaveBeenCalled();
    }
  });

  it('reads nothing when no verdict is a true positive', async () => {
    const { run, es } = setup();

    const { output } = await run('false_positive');

    expect(output).toEqual({ memories: [], alerts_without_decision: 0, failed: [] });
    expect(es.search).not.toHaveBeenCalled();
  });
});
