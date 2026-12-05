/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContextEnginePluginStart } from '@kbn/context-engine-plugin/server';
import { SessionMemoryNotFoundError } from '@kbn/context-engine-plugin/server';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { getPocForgetTriageDecisionMemoryStepDefinition } from './forget_triage_decision_memory_step';
import { getPocRememberTriageDecisionsStepDefinition } from './remember_triage_decisions_step';

const OWNER = 'service_account:kibana/alertzero_alert_triage';

const decisionSource = (attributes: Record<string, unknown> = {}) => ({
  id: 'fp-decision-1',
  type: 'security.fp_decision',
  expires_at: new Date(Date.now() + 86_400_000).toISOString(),
  attributes: {
    decision: 'false_positive',
    space_id: 'default',
    key_hash: '1',
    rule_id: 'rule-1',
    rule_revision: 1,
    rule_name: 'Rule',
    condition: ['process.executable=c:\\a.exe'],
    alert_count: 3,
    decided_at: '2026-12-01T00:00:00.000Z',
    proposal_id: 'proposal-1',
    investigation_id: 'investigation-1',
    ...attributes,
  },
});

const setup = ({
  source = decisionSource(),
  remember = jest.fn(async ({ id }: { id?: string }) => ({ id: id ?? 'new-memory' })),
  forget = jest.fn(async ({ ids }: { ids: string[] }) =>
    ids.map((id) => ({ id, outcome: 'forgotten' }))
  ),
}: {
  source?: Record<string, unknown>;
  remember?: jest.Mock;
  forget?: jest.Mock;
} = {}) => {
  const es = {
    get: jest.fn(async () => ({ _source: source })),
    search: jest.fn(async () => ({
      hits: { hits: [{ _id: 'a1', _source: { 'process.executable': 'C:\\a.exe' } }] },
    })),
    update: jest.fn(async () => ({})),
  };
  const contextEngine = {
    getSessionMemoryClient: () => ({ remember, forget }),
  } as unknown as ContextEnginePluginStart;
  const contextManager = {
    getFakeRequest: () => ({}),
    getContext: () => ({ workflow: { spaceId: 'default' } }),
    getScopedEsClient: () => es,
    callKibanaApi: jest.fn(async () => ({ body: { notes: [] } })),
  };
  const context = (input: Record<string, unknown>) =>
    ({ input, contextManager, logger: { warn: jest.fn() } }) as unknown as StepHandlerContext<
      unknown,
      unknown
    >;
  const rememberStep = getPocRememberTriageDecisionsStepDefinition({
    getContextEngine: () => contextEngine,
    resolveMemoryOwner: async () => OWNER,
  });
  const forgetStep = getPocForgetTriageDecisionMemoryStepDefinition({
    getContextEngine: () => contextEngine,
  });
  return {
    es,
    remember,
    forget,
    runRemember: () =>
      rememberStep.handler(
        context({
          decision_ids: ['fp-decision-1'],
          ai_index_ids: ['security-shared-memory-capture'],
        })
      ),
    runForget: () => forgetStep.handler(context({ decision_id: 'fp-decision-1' })),
  };
};

describe('POC triage decision memory steps', () => {
  it('writes a new memory for a decision with none, and records it and its owner on the decision', async () => {
    const { runRemember, remember, es } = setup();

    const { output } = await runRemember();

    expect(output).toEqual({
      memories: [{ decision_id: 'fp-decision-1', memory_id: 'new-memory', revised: false }],
      skipped: [],
    });
    expect(remember).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'investigation-1',
        aiIndexIds: ['security-shared-memory-capture'],
        attributes: expect.objectContaining({ decision_id: 'fp-decision-1' }),
      })
    );
    expect(remember.mock.calls[0][0]).not.toHaveProperty('id');
    expect(es.update).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'fp-decision-1',
        doc: { attributes: { memory_id: 'new-memory', memory_user_id: OWNER } },
      })
    );
  });

  it('revises the memory a re-approved decision already links to, and leaves the decision alone', async () => {
    const { runRemember, remember, es } = setup({
      source: decisionSource({ memory_id: 'memory-1', memory_user_id: OWNER }),
    });

    const { output } = await runRemember();

    expect(remember).toHaveBeenCalledWith(expect.objectContaining({ id: 'memory-1' }));
    expect(output?.memories).toEqual([
      { decision_id: 'fp-decision-1', memory_id: 'memory-1', revised: true },
    ]);
    expect(es.update).not.toHaveBeenCalled();
  });

  it('writes a new memory when the linked one was forgotten', async () => {
    const remember = jest.fn(async ({ id }: { id?: string }) => {
      if (id) throw new SessionMemoryNotFoundError(id);
      return { id: 'new-memory' };
    });
    const { runRemember, es } = setup({
      source: decisionSource({ memory_id: 'memory-1', memory_user_id: OWNER }),
      remember,
    });

    const { output } = await runRemember();

    expect(remember).toHaveBeenCalledTimes(2);
    expect(output?.memories[0]).toEqual(expect.objectContaining({ memory_id: 'new-memory' }));
    expect(es.update).toHaveBeenCalled();
  });

  it('skips a revoked decision', async () => {
    const { runRemember, remember } = setup({
      source: { ...decisionSource(), governance: { lifecycle: { status: 'deleted' } } },
    });

    const { output } = await runRemember();

    expect(output?.skipped).toEqual([{ decision_id: 'fp-decision-1', reason: 'not_active' }]);
    expect(remember).not.toHaveBeenCalled();
  });

  it("forgets the decision's memory on behalf of its owner", async () => {
    const { runForget, forget } = setup({
      source: decisionSource({ memory_id: 'memory-1', memory_user_id: OWNER }),
    });

    const { output } = await runForget();

    expect(forget).toHaveBeenCalledWith({ userId: OWNER, ids: ['memory-1'] });
    expect(output).toEqual({ outcome: 'forgotten', memory_id: 'memory-1' });
  });

  it('reports a decision with no memory', async () => {
    const { runForget, forget } = setup();

    const { output } = await runForget();

    expect(output).toEqual({ outcome: 'no_memory' });
    expect(forget).not.toHaveBeenCalled();
  });
});
