/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { MessageRole } from '@kbn/inference-common';
import { createOptimizeModel } from '../lib/create_optimize_model';
import type { RecorderMemory } from './coordinator';
import { FINAL_INSTRUCTION, LIVE_INSTRUCTION, buildRecorderSystemPrompt } from './prompt';
import {
  runFindingsPass,
  toImpactEntities,
  type ExistingRecorderProposal,
  type FindingsPassDeps,
} from './run_pass';

jest.mock('../lib/create_optimize_model', () => ({ createOptimizeModel: jest.fn() }));

const output = {
  summary: 'Checkout errors rose after the 01:00 deploy.',
  verdict: 'The deploy doubled DB latency.',
  severity: 'high',
  impact_summary: 'Checkout failed for 10 minutes.',
  impact_entities: [{ name: 'checkout' }],
  hypotheses: [
    {
      candidate: 'Bad deploy',
      confidence: 0.9,
      status: 'confirmed',
      reason: 'Timing and diff match.',
    },
    { candidate: 'Traffic spike', confidence: 0.1, status: 'dismissed' },
  ],
};

const answerWith = (args: unknown) => ({
  content: '',
  toolCalls: [{ toolCallId: 'x', function: { name: 'structuredOutput', arguments: args } }],
});

describe('runFindingsPass', () => {
  const request = httpServerMock.createKibanaRequest();
  const guard = { signal: new AbortController().signal, claimWrite: jest.fn(() => true) };
  const steps = [] as never[];

  const setup = ({
    answers = [answerWith(output)] as unknown[],
    earlier = [] as never[],
    events = [] as Array<Record<string, unknown>>,
    rounds = [] as unknown[],
    workspace = undefined as unknown,
    proposals = undefined as unknown,
  } = {}) => {
    const writer = {
      setHypotheses: jest.fn().mockResolvedValue(undefined),
      setImpact: jest.fn().mockResolvedValue(undefined),
      getFindings: jest.fn().mockResolvedValue({ hypotheses: [], impactEntities: [] }),
    };
    const patchMetadata = jest.fn().mockResolvedValue(undefined);
    const chatComplete = jest.fn();
    answers.forEach((answer) => chatComplete.mockResolvedValueOnce(answer));
    chatComplete.mockResolvedValue({ content: '' });
    jest
      .mocked(createOptimizeModel)
      .mockResolvedValue({ inferenceClient: { chatComplete } } as never);
    const memory: RecorderMemory = { turns: jest.fn(() => earlier), remember: jest.fn() };
    const deps: FindingsPassDeps = {
      getAgentBuilder: () =>
        ({
          conversations: {
            getScopedClient: async () => ({
              patchMetadata,
              get: async () => ({ template_id: 'investigation', events, rounds }),
            }),
          },
        }) as never,
      getInference: () => ({}) as never,
      getSavedObjects: () => ({}) as never,
      getUiSettings: () => ({}) as never,
      getAgenticInvestigations: () => ({ getFindingsWriter: () => writer }) as never,
      ...(workspace ? { getWorkspace: jest.fn().mockResolvedValue(workspace) } : {}),
      ...(proposals ? { getProposals: () => proposals as never } : {}),
      logger: loggerMock.create(),
    };
    return { deps, writer, patchMetadata, chatComplete, memory };
  };

  const run = (deps: FindingsPassDeps, memory: RecorderMemory, extra = {}) =>
    runFindingsPass(deps, {
      request,
      conversationId: 'c1',
      steps,
      guard,
      memory,
      question: 'Why?',
      ...extra,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    guard.claimWrite.mockReturnValue(true);
  });

  it('asks as a conversation: question, then the live instruction, forcing the answer tool', async () => {
    const { deps, chatComplete, memory } = setup();

    await run(deps, memory);

    const call = chatComplete.mock.calls[0][0];
    expect(call.system).toBe(buildRecorderSystemPrompt({ final: false }));
    expect(call.messages[0]).toMatchObject({ role: MessageRole.User, content: 'Why?' });
    expect(call.messages.at(-1)).toMatchObject({
      role: MessageRole.User,
      content: LIVE_INSTRUCTION,
    });
    expect(call.toolChoice).toEqual({ function: 'structuredOutput' });
    expect(call.cacheControl).toEqual({ type: 'ephemeral', ttl: '5m' });
    expect(call.sessionId).toBe('c1');
    expect(Object.keys(call.tools)).toContain('structuredOutput');
  });

  it('reports the usage of a pass as a findings_recorder background activity', async () => {
    const { deps, memory } = setup();
    const telemetry = { reportBackgroundActivity: jest.fn() };
    const model = await jest.mocked(createOptimizeModel)({} as never);
    jest.mocked(createOptimizeModel).mockImplementation(async ({ modelUsage }) => {
      modelUsage?.addModelProvider(() => ({
        calls: [
          {
            connectorId: 'eis-claude',
            model: 'claude-sonnet',
            tokens: { prompt: 100, completion: 10, total: 110 },
          },
        ],
      }));
      return model;
    });

    await run({ ...deps, telemetry: telemetry as never }, memory);

    expect(telemetry.reportBackgroundActivity).toHaveBeenCalledWith({
      activity: 'findings_recorder',
      outcome: 'success',
      conversation_id: 'c1',
      duration_ms: expect.any(Number),
      connector_id: 'eis-claude',
      model: 'claude-sonnet',
      llm_calls: 1,
      input_tokens: 100,
      output_tokens: 10,
      cached_input_tokens: 0,
      reasoning_tokens: 0,
    });
  });

  it('tells the recorder a user changed the severity, and does not write one', async () => {
    const { deps, patchMetadata, chatComplete, memory } = setup({
      events: [
        {
          type: 'investigation_severity_changed',
          data: { severity: 'low', previous_severity: 'high' },
          actor: { type: 'user', username: 'jane' },
        },
      ],
    });

    await expect(run(deps, memory)).resolves.toBe(true);

    const sent = chatComplete.mock.calls[0][0].messages as Array<{ content: unknown }>;
    const notice = sent.find(
      ({ content }) => typeof content === 'string' && content.includes('(a human) changed')
    );
    expect(notice?.content).toContain('from "high" to "low"');
    expect(notice?.content).toContain('Do not set the severity');
    expect(patchMetadata).toHaveBeenCalledWith('c1', { summary: output.summary });
  });

  it('does not write a severity a user changed while the model was answering', async () => {
    const events: Array<Record<string, unknown>> = [];
    const { deps, patchMetadata, chatComplete, memory } = setup({ events });
    chatComplete.mockReset();
    chatComplete.mockImplementationOnce(async () => {
      events.push({ type: 'investigation_severity_changed', data: { severity: 'low' } });
      return answerWith(output);
    });

    await expect(run(deps, memory)).resolves.toBe(true);

    expect(patchMetadata).toHaveBeenCalledWith('c1', { summary: output.summary });
  });

  it('starts a follow-up round from the stored record, in its own conversation only', async () => {
    const { deps, writer, memory } = setup();
    writer.getFindings.mockResolvedValue({
      impactEntities: [],
      hypotheses: [
        {
          candidate: 'Pool leak',
          confidence: 0.4,
          status: 'investigating',
          reason: 'Not ruled out',
        },
      ],
      impactSummary: 'Checkout is slow',
    });

    await run(deps, memory);

    expect(memory.remember).toHaveBeenCalledWith(
      expect.objectContaining({
        atGroups: 0,
        final: false,
        answer: expect.objectContaining({
          impact_summary: 'Checkout is slow',
          hypotheses: [
            expect.objectContaining({ candidate: 'Pool leak', reason: 'Not ruled out' }),
          ],
        }),
      })
    );
  });

  it('does not seed the recorder when nothing is stored yet', async () => {
    const { deps, memory } = setup();

    await run(deps, memory);

    // Only the record this pass wrote is remembered.
    expect(memory.remember).toHaveBeenCalledTimes(1);
  });

  it("shows the final pass the agent's own answer, so the record cannot drift from it", async () => {
    const { deps, chatComplete, memory } = setup();

    await run(deps, memory, { answer: 'Severity: medium. Root cause: the deploy.' });

    const sent = chatComplete.mock.calls[0][0].messages as Array<{
      role: string;
      content: unknown;
    }>;
    expect(sent.at(-2)).toEqual({
      role: 'assistant',
      content: 'Severity: medium. Root cause: the deploy.',
    });
  });

  it('writes the evidence the recorder read from the conversation', async () => {
    const evidence = {
      description: 'Errors jumped after 01:11.',
      chart: {
        type: 'line' as const,
        title: 'Errors per minute, 01:10 to 01:12 UTC',
        x_axis: { type: 'time' as const },
        y_axis: { unit: 'number' as const },
        series: [
          {
            name: 'errors',
            points: [
              { x: '2026-08-09T01:10:00Z', y: 3 },
              { x: '2026-08-09T01:11:00Z', y: 412 },
            ],
          },
        ],
      },
    };
    const { deps, writer, memory } = setup({
      answers: [
        answerWith({
          ...output,
          impact_evidence: evidence,
          hypotheses: [{ ...output.hypotheses[0], evidence: [evidence] }, output.hypotheses[1]],
        }),
      ],
    });

    await run(deps, memory, { answer: 'Root cause: bad deploy' });

    expect(writer.setImpact).toHaveBeenCalledWith(expect.objectContaining({ evidence }));
    expect(writer.setHypotheses).toHaveBeenCalledWith({
      conversationId: 'c1',
      hypotheses: [expect.objectContaining({ evidence: [evidence] }), output.hypotheses[1]],
    });
  });

  it('starts a follow-up round with the evidence already stored', async () => {
    const { deps, writer, memory } = setup();
    writer.getFindings.mockResolvedValue({
      impactEntities: [],
      hypotheses: [
        {
          candidate: 'Pool leak',
          confidence: 0.4,
          status: 'investigating',
          evidence: [{ description: 'Pool at 100%.' }],
        },
      ],
      impactSummary: 'Checkout is slow',
      impactEvidence: { description: 'Latency doubled.' },
    });

    await run(deps, memory);

    expect(memory.remember).toHaveBeenCalledWith(
      expect.objectContaining({
        answer: expect.objectContaining({
          impact_evidence: { description: 'Latency doubled.' },
          hypotheses: [expect.objectContaining({ evidence: [{ description: 'Pool at 100%.' }] })],
        }),
      })
    );
  });

  it('writes only the summary and the hypotheses from a live pass', async () => {
    const { deps, writer, patchMetadata, memory } = setup();

    await expect(run(deps, memory)).resolves.toBe(true);

    // The severity, verdict and impact the model sent are left for the final pass.
    expect(patchMetadata).toHaveBeenCalledWith('c1', { summary: output.summary });
    expect(writer.setHypotheses).toHaveBeenCalledWith({
      conversationId: 'c1',
      hypotheses: output.hypotheses,
    });
    expect(writer.setImpact).not.toHaveBeenCalled();
  });

  it('leaves the hypotheses of a follow-up to the final pass, and still refreshes the summary', async () => {
    const { deps, writer, patchMetadata, memory } = setup({ rounds: [{}] });

    await expect(run(deps, memory)).resolves.toBe(true);

    expect(patchMetadata).toHaveBeenCalledWith('c1', { summary: output.summary });
    expect(writer.setHypotheses).not.toHaveBeenCalled();
  });

  it('still writes the hypotheses of a follow-up from the final pass', async () => {
    const { deps, writer, memory } = setup({ rounds: [{}] });

    await run(deps, memory, { answer: 'Done.' });

    expect(writer.setHypotheses).toHaveBeenCalled();
  });

  describe('ownership', () => {
    const team = (slug: string, services: Array<[string, 'confirmed' | 'suggested']>) => ({
      slug,
      name: slug.toUpperCase(),
      status: 'confirmed',
      aliases: [],
      history: [],
      services: services.map(([name, status]) => ({ name, status })),
    });

    /** A recorder whose conversation holds `metadata` and whose ownership records are `teams`. */
    const withOwnership = ({
      metadata = {},
      teams = [team('payments', [['checkout', 'confirmed']])],
      answers,
      alertTags = ['apm', 'service.name:shipping'],
    }: {
      metadata?: Record<string, unknown>;
      teams?: unknown[];
      answers?: unknown[];
      alertTags?: string[];
    } = {}) => {
      const base = setup(answers ? { answers } : {});
      const patches: Array<Record<string, unknown>> = [];
      const ownership = {
        listTeams: jest.fn().mockResolvedValue(teams),
        upsertTeam: jest.fn().mockImplementation(async (_r, _slug, input) => ({
          ...team('new', []),
          slug: 'new',
          name: input.name,
        })),
        setServiceOwner: jest.fn().mockResolvedValue({}),
        observe: jest.fn().mockResolvedValue({ status: 'suggested' }),
      };
      base.deps.getOwnership = () => ownership as never;
      base.deps.getAgentBuilder = () =>
        ({
          conversations: {
            getScopedClient: async () => ({
              patchMetadata: jest.fn().mockImplementation(async (_id, patch) => {
                patches.push(patch);
              }),
              get: async () => ({ template_id: 'investigation', events: [], rounds: [], metadata }),
            }),
          },
        }) as never;
      base.deps.getAgenticInvestigations = () =>
        ({
          getFindingsWriter: () => ({
            getFindings: jest.fn().mockResolvedValue({ hypotheses: [], impactEntities: [] }),
            setHypotheses: jest.fn().mockResolvedValue(undefined),
            setImpact: jest.fn().mockResolvedValue(undefined),
          }),
          getSubjectsClient: () => ({
            listByConversationIds: jest
              .fn()
              .mockResolvedValue([{ snapshot: { rule_tags: alertTags } }]),
          }),
        }) as never;
      return { ...base, patches, ownership };
    };

    it('records the alerted service first and the team that owns it', async () => {
      const { deps, memory, patches } = withOwnership({
        teams: [team('platform', [['shipping', 'confirmed']])],
      });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      expect(patches).toContainEqual(
        expect.objectContaining({
          services: ['shipping', 'checkout'],
          team: 'platform',
          team_status: 'confirmed',
        })
      );
    });

    it('never changes a team a person chose', async () => {
      const { deps, memory, patches } = withOwnership({
        metadata: { team: 'sre', team_set_by_person: true },
        teams: [team('platform', [['shipping', 'confirmed']])],
      });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      expect(patches.some((patch) => 'team' in patch)).toBe(false);
    });

    it('does not write ownership from a live pass', async () => {
      const { deps, memory, patches, ownership } = withOwnership();

      await run(deps, memory);

      expect(ownership.listTeams).not.toHaveBeenCalled();
      expect(patches.every((patch) => !('services' in patch))).toBe(true);
    });

    it('turns ownership the agent learned into a suggestion, not a confirmed owner', async () => {
      const { deps, memory, ownership } = withOwnership({
        answers: [
          answerWith({
            ...output,
            ownership: [
              { service: 'eis-serve', team: 'Inference Team', evidence: 'PagerDuty service EIS' },
            ],
          }),
        ] as unknown[],
        teams: [],
      });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      // An observation from the investigation, which never accepts anything.
      expect(ownership.observe).toHaveBeenCalledWith(request, {
        entity: 'service',
        name: 'eis-serve',
        field: 'owner',
        value: 'Inference Team',
        source: 'investigation',
        evidence: 'PagerDuty service EIS',
        evidence_source: 'pagerduty',
        summary: 'PagerDuty service EIS',
      });
      expect(ownership.upsertTeam).not.toHaveBeenCalled();
      expect(ownership.setServiceOwner).not.toHaveBeenCalled();
    });

    it('keeps the link to the file the owner was read in', async () => {
      const { deps, memory, ownership } = withOwnership({
        answers: [
          answerWith({
            ...output,
            ownership: [
              {
                service: 'agentless-controller',
                team: 'managed-inputs',
                evidence: 'catalog-info.yaml in elastic/agentless-controller',
              },
            ],
          }),
        ] as unknown[],
        teams: [],
      });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      // No link was given, but the file and repository are named, so the file is linked.
      expect(ownership.observe).toHaveBeenCalledWith(
        request,
        expect.objectContaining({
          value: 'managed-inputs',
          evidence_source: 'github',
          url: 'https://github.com/elastic/agentless-controller/blob/HEAD/catalog-info.yaml',
        })
      );
    });

    it('reports the services on its Services line as seen, not as owned', async () => {
      const { deps, memory, ownership } = withOwnership({
        answers: [
          answerWith({ ...output, services: ['Ingress-Proxy, Fleet-Server'] }),
        ] as unknown[],
        teams: [],
      });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      expect(ownership.observe).toHaveBeenCalledWith(request, {
        entity: 'service',
        name: 'ingress-proxy',
        source: 'investigation',
      });
      expect(ownership.observe).toHaveBeenCalledWith(request, {
        entity: 'service',
        name: 'fleet-server',
        source: 'investigation',
      });
    });

    it('offers the team of the cause service as a handover without switching', async () => {
      const { deps, memory, patches } = withOwnership({
        answers: [answerWith({ ...output, cause_service: 'ingress-proxy' })] as unknown[],
        metadata: { team: 'platform' },
        teams: [
          team('platform', [['shipping', 'confirmed']]),
          team('control-plane-hosted', [['ingress-proxy', 'confirmed']]),
        ],
      });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      expect(patches).toContainEqual({
        handover_team: 'control-plane-hosted',
        handover_service: 'ingress-proxy',
      });
      expect(patches.some((patch) => patch.team === 'control-plane-hosted')).toBe(false);
    });

    it('offers no hand-off when the cause service only has a suggested owner', async () => {
      const { deps, memory, patches } = withOwnership({
        answers: [answerWith({ ...output, cause_service: 'ingress-proxy' })] as unknown[],
        metadata: { team: 'platform' },
        teams: [
          team('platform', [['shipping', 'confirmed']]),
          team('control-plane-hosted', [['ingress-proxy', 'suggested']]),
        ],
      });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      expect(patches.some((patch) => 'handover_team' in patch)).toBe(false);
    });

    it('routes only on the alerted service; owners of what the agent found are affected', async () => {
      const { deps, memory, patches } = withOwnership({
        answers: [answerWith({ ...output, services: ['checkout'] })] as unknown[],
        metadata: {},
        teams: [
          team('platform', [['shipping', 'confirmed']]),
          team('payments', [['checkout', 'confirmed']]),
        ],
      });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      const ownership = patches.find((patch) => 'team_roles' in patch)!;
      expect(ownership).toMatchObject({ team: 'platform', affected_teams: ['payments'] });
    });
  });

  it('writes the summary, severity, verdict, hypotheses and impact from the final pass', async () => {
    const { deps, writer, patchMetadata, memory } = setup();

    await expect(run(deps, memory, { answer: 'Root cause: bad deploy' })).resolves.toBe(true);

    expect(patchMetadata).toHaveBeenCalledWith('c1', {
      summary: output.summary,
      severity: 'high',
      verdict: output.verdict,
    });
    expect(writer.setHypotheses).toHaveBeenCalledWith({
      conversationId: 'c1',
      hypotheses: output.hypotheses,
    });
    // One entity is not the entity form, so the list is cleared and the summary stands alone.
    expect(writer.setImpact).toHaveBeenCalledWith({
      conversationId: 'c1',
      summary: output.impact_summary,
      entities: [],
    });
  });

  it('asks a live pass for the live schema and a final pass for the full one', async () => {
    const live = setup();
    await run(live.deps, live.memory);
    const final = setup();
    await run(final.deps, final.memory, { answer: 'Root cause: bad deploy' });

    const schemaOf = (chatComplete: jest.Mock) =>
      chatComplete.mock.calls[0][0].tools.structuredOutput.schema.properties;
    expect(Object.keys(schemaOf(live.chatComplete))).toEqual(['summary', 'hypotheses']);
    expect(Object.keys(schemaOf(final.chatComplete))).toEqual(
      expect.arrayContaining(['verdict', 'severity', 'impact_summary', 'impact_entities'])
    );
  });

  it('describes the answer tool by what it records, not generically', async () => {
    // The generic description ("respond in structured data") made Claude Sonnet 5.5 return nothing
    // to every live pass: with one that says what is recorded it answers.
    const live = setup();
    await run(live.deps, live.memory);
    const final = setup();
    await run(final.deps, final.memory, { answer: 'Root cause: bad deploy' });

    const descriptionOf = (chatComplete: jest.Mock) =>
      chatComplete.mock.calls[0][0].tools.structuredOutput.description;
    expect(descriptionOf(live.chatComplete)).toBe(
      'Record the summary and the hypotheses of the investigation so far.'
    );
    expect(descriptionOf(final.chatComplete)).toContain('final findings');
    for (const description of [live, final].map(({ chatComplete }) =>
      descriptionOf(chatComplete)
    )) {
      expect(description).not.toContain('structured data');
    }
  });

  it('keeps stored hypothesis evidence through a live pass, which carries none', async () => {
    const stored = { description: 'Pool at 100%.' };
    const { deps, writer, memory } = setup({
      answers: [
        answerWith({
          ...output,
          hypotheses: [{ ...output.hypotheses[0], evidence: [{ description: 'ignored' }] }],
        }),
      ],
    });
    writer.getFindings.mockResolvedValue({
      hypotheses: [{ ...output.hypotheses[0], evidence: [stored] }],
      impactEntities: [],
    });

    await run(deps, memory);

    expect(writer.setHypotheses).toHaveBeenCalledWith({
      conversationId: 'c1',
      hypotheses: [expect.objectContaining({ candidate: 'Bad deploy', evidence: [stored] })],
    });
  });

  it('keeps the stored entities and evidence when a pass leaves them out', async () => {
    const { impact_entities: _omitted, ...withoutEntities } = output;
    const { deps, writer, memory } = setup({ answers: [answerWith(withoutEntities)] });

    await run(deps, memory, { answer: 'Root cause: bad deploy' });

    const [params] = writer.setImpact.mock.calls[0];
    expect(params).not.toHaveProperty('entities');
    expect(params).not.toHaveProperty('evidence');
  });

  it('clears the stored entities when a pass sends an empty list', async () => {
    const { deps, writer, memory } = setup({
      answers: [answerWith({ ...output, impact_entities: [] })],
    });

    await run(deps, memory, { answer: 'Root cause: bad deploy' });

    expect(writer.setImpact).toHaveBeenCalledWith(expect.objectContaining({ entities: [] }));
  });

  it('removes the stored impact evidence when a pass retracts it with null', async () => {
    const { deps, writer, memory } = setup({
      answers: [answerWith({ ...output, impact_evidence: null })],
    });

    await run(deps, memory, { answer: 'Root cause: bad deploy' });

    expect(writer.setImpact).toHaveBeenCalledWith(expect.objectContaining({ evidence: null }));
  });

  it('retracts the impact evidence on the final pass even when the summary is not restated', async () => {
    const { impact_summary: _summary, impact_entities: _entities, ...withoutImpact } = output;
    const { deps, writer, memory } = setup({
      answers: [answerWith({ ...withoutImpact, impact_evidence: null })],
    });

    await run(deps, memory, { answer: 'Root cause: bad deploy' });

    const [params] = writer.setImpact.mock.calls[0];
    expect(params).toEqual({ conversationId: 'c1', evidence: null });
    expect(params).not.toHaveProperty('summary');
  });

  it('writes no impact from a final pass that carries no impact field', async () => {
    const { impact_summary: _summary, impact_entities: _entities, ...withoutImpact } = output;
    const { deps, writer, memory } = setup({ answers: [answerWith(withoutImpact)] });

    await run(deps, memory, { answer: 'Root cause: bad deploy' });

    expect(writer.setImpact).not.toHaveBeenCalled();
  });

  it('gives an entity with a long name an id within the store limit', async () => {
    const longName = 'x'.repeat(400);
    const { deps, writer, memory } = setup({
      answers: [
        answerWith({ ...output, impact_entities: [{ name: longName }, { name: 'checkout' }] }),
      ],
    });

    await run(deps, memory, { answer: 'Root cause: bad deploy' });

    const [{ entities }] = writer.setImpact.mock.calls[0];
    expect(entities[0].name).toBe(longName);
    expect(entities[0].id.length).toBeLessThanOrEqual(256);
    expect(entities[1]).toEqual({ id: 'checkout', name: 'checkout' });
  });

  it("asks for the model of the investigation's connector", async () => {
    const { deps, memory } = setup();

    await run(deps, memory, { connectorId: 'custom-connector' });

    expect(createOptimizeModel).toHaveBeenCalledWith(
      expect.objectContaining({ roundConnectorId: 'custom-connector' })
    );
  });

  it('writes each entity with its own evidence', async () => {
    const evidence = { description: 'Checkout error rate rose to 40%.' };
    const { deps, writer, memory } = setup({
      answers: [
        answerWith({
          ...output,
          impact_entities: [{ name: 'checkout', evidence }, { name: 'payments' }],
        }),
      ],
    });

    await run(deps, memory, { answer: 'Root cause: bad deploy' });

    const [{ entities }] = writer.setImpact.mock.calls[0];
    expect(entities).toEqual([
      { id: 'checkout', name: 'checkout', evidence },
      { id: 'payments', name: 'payments' },
    ]);
  });

  it('keeps the stored evidence of an entity the model lists again without any', async () => {
    const stored = { description: 'Payments timeouts began at 01:12.' };
    const { deps, writer, memory } = setup({
      answers: [
        answerWith({ ...output, impact_entities: [{ name: 'checkout' }, { name: 'payments' }] }),
      ],
    });
    writer.getFindings.mockResolvedValue({
      hypotheses: [],
      impactEntities: [{ id: 'payments', name: 'payments', evidence: stored }],
    });

    await run(deps, memory, { answer: 'Root cause: bad deploy' });

    const [{ entities }] = writer.setImpact.mock.calls[0];
    expect(entities).toEqual([
      { id: 'checkout', name: 'checkout' },
      { id: 'payments', name: 'payments', evidence: stored },
    ]);
  });

  it('starts a follow-up round with the stored entities and their evidence', async () => {
    const { deps, writer, memory } = setup();
    writer.getFindings.mockResolvedValue({
      hypotheses: [{ candidate: 'Pool leak', confidence: 0.4, status: 'investigating' }],
      impactSummary: 'Checkout is slow',
      impactEntities: [
        { id: 'checkout', name: 'Checkout', type: 'service', evidence: { description: 'Slow.' } },
        { id: 'db' },
      ],
    });

    await run(deps, memory);

    expect(memory.remember).toHaveBeenCalledWith(
      expect.objectContaining({
        answer: expect.objectContaining({
          impact_entities: [
            { name: 'Checkout', type: 'service', evidence: { description: 'Slow.' } },
            { name: 'db' },
          ],
        }),
      })
    );
  });

  it('does nothing, quietly, outside an investigation conversation (ask mode)', async () => {
    const { deps, writer, patchMetadata, chatComplete, memory } = setup();
    // Ask mode: the conversation has no investigation template.
    jest.spyOn(deps, 'getAgentBuilder').mockReturnValue({
      conversations: {
        getScopedClient: async () => ({ patchMetadata, get: async () => ({ events: [] }) }),
      },
    } as never);

    await expect(run(deps, memory, { answer: 'Done.' })).resolves.toBe(false);

    expect(createOptimizeModel).not.toHaveBeenCalled();
    expect(chatComplete).not.toHaveBeenCalled();
    expect(patchMetadata).not.toHaveBeenCalled();
    expect(writer.setHypotheses).not.toHaveBeenCalled();
    expect(deps.logger.warn).not.toHaveBeenCalled();
  });

  it('does nothing, quietly, when the conversation cannot be found', async () => {
    const { deps, writer, chatComplete, memory } = setup();
    jest.spyOn(deps, 'getAgentBuilder').mockReturnValue({
      conversations: {
        getScopedClient: async () => ({
          get: async () => {
            throw new Error('Conversation c1 not found');
          },
        }),
      },
    } as never);

    await expect(run(deps, memory)).resolves.toBe(false);

    expect(chatComplete).not.toHaveBeenCalled();
    expect(writer.setHypotheses).not.toHaveBeenCalled();
    expect(deps.logger.warn).not.toHaveBeenCalled();
  });

  describe('proposals', () => {
    const existingProposal = (overrides: Partial<ExistingRecorderProposal> = {}) => ({
      id: 'p-1',
      title: 'Restore the missing secrets',
      comment: 'Re-create the four secret ids.',
      status: 'pending' as const,
      impact: 'low',
      confidence: 'high',
      ...overrides,
    });
    const proposed = (items: ExistingRecorderProposal[] = [], actions: unknown[] = []) => ({
      list: jest.fn().mockResolvedValue(items),
      listActions: jest.fn().mockResolvedValue(actions),
      propose: jest.fn().mockResolvedValue(undefined),
      revise: jest.fn().mockResolvedValue(true),
    });
    const finalWith = (proposals: unknown[]) => [answerWith({ ...output, proposals })];
    const sentMessages = (chatComplete: jest.Mock) =>
      JSON.stringify(chatComplete.mock.calls[0][0].messages);
    const openIssue = {
      workflowId: 'wf-open-issue',
      name: 'Open GitHub issue',
      approvalPolicy: 'always-gate',
      inputSchema: { properties: { actionInput: { type: 'object' } } },
    };
    const withProposals = {
      ...output,
      proposals: [
        {
          title: 'Restore the missing secrets',
          comment: 'Re-create the four secret ids.',
          impact: 'low',
          confidence: 'high',
        },
        { title: 'Roll back the image', comment: 'Roll back to git-8c16d082da2c.' },
      ],
    };

    it('proposes the actions on the final pass', async () => {
      const proposals = proposed();
      const { deps, memory } = setup({ answers: [answerWith(withProposals)], proposals });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      expect(proposals.propose).toHaveBeenCalledTimes(2);
      expect(proposals.propose).toHaveBeenCalledWith({
        request,
        conversationId: 'c1',
        proposal: {
          title: 'Restore the missing secrets',
          comment: 'Re-create the four secret ids.',
          impact: 'low',
          confidence: 'high',
        },
      });
    });

    it('lists the action workflows in the final prompt only', async () => {
      const proposals = proposed([], [openIssue]);
      const live = setup({ answers: [answerWith(withProposals)], proposals });
      await run(live.deps, live.memory);
      expect(proposals.listActions).not.toHaveBeenCalled();

      const final = setup({ answers: [answerWith(withProposals)], proposals });
      await run(final.deps, final.memory, { answer: 'Root cause: bad deploy' });

      expect(proposals.listActions).toHaveBeenCalledWith({ request });
      const { system } = final.chatComplete.mock.calls[0][0];
      expect(system).toBe(
        buildRecorderSystemPrompt({ final: true, actions: [openIssue as never] })
      );
      expect(system).toContain('wf-open-issue');
    });

    it('keeps the final prompt unchanged when the space has no action workflows', async () => {
      const proposals = proposed();
      const { deps, chatComplete, memory } = setup({
        answers: [answerWith(withProposals)],
        proposals,
      });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      expect(chatComplete.mock.calls[0][0].system).toBe(buildRecorderSystemPrompt({ final: true }));
    });

    it('runs only a listed action workflow, and does not write one naming an unlisted workflow', async () => {
      const proposals = proposed([], [openIssue]);
      const withActions = {
        ...output,
        proposals: [
          {
            title: 'Open an issue',
            comment: 'File the regression.',
            action_workflow_id: 'wf-open-issue',
            action_input: { repo: 'checkout' },
          },
          {
            title: 'Restart the pods',
            comment: 'Restart them.',
            action_workflow_id: 'wf-not-listed',
            action_input: { namespace: 'prod' },
          },
        ],
      };
      const { deps, memory } = setup({ answers: [answerWith(withActions)], proposals });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      expect(proposals.propose).toHaveBeenCalledWith({
        request,
        conversationId: 'c1',
        proposal: {
          title: 'Open an issue',
          comment: 'File the regression.',
          action_workflow_id: 'wf-open-issue',
          action_input: { repo: 'checkout' },
        },
      });
      expect(proposals.propose).toHaveBeenCalledTimes(1);
      expect(deps.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('action workflow [wf-not-listed] is not offered')
      );
    });

    it('proposes the rest when one proposal cannot be written', async () => {
      const proposals = proposed();
      proposals.propose.mockRejectedValueOnce(new Error('boom'));
      const { deps, memory } = setup({ answers: [answerWith(withProposals)], proposals });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      expect(proposals.propose).toHaveBeenCalledTimes(2);
      expect(deps.logger.warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
    });

    it('never reads or writes proposals from a live pass', async () => {
      const proposals = proposed();
      const { deps, memory } = setup({ answers: [answerWith(withProposals)], proposals });

      await run(deps, memory);

      expect(proposals.list).not.toHaveBeenCalled();
      expect(proposals.propose).not.toHaveBeenCalled();
      expect(proposals.revise).not.toHaveBeenCalled();
    });

    it('neither proposes nor revises again an open proposal it repeats, however it is worded', async () => {
      const proposals = proposed([existingProposal({ title: '  restore the MISSING secrets ' })]);
      const { deps, memory } = setup({ answers: [answerWith(withProposals)], proposals });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      expect(proposals.revise).not.toHaveBeenCalled();
      expect(proposals.propose).toHaveBeenCalledTimes(1);
      expect(proposals.propose).toHaveBeenCalledWith(
        expect.objectContaining({
          proposal: expect.objectContaining({ title: 'Roll back the image' }),
        })
      );
    });

    it('proposes a repeated title once', async () => {
      const proposals = proposed();
      const twice = {
        ...output,
        proposals: [withProposals.proposals[0], withProposals.proposals[0]],
      };
      const { deps, memory } = setup({ answers: [answerWith(twice)], proposals });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      expect(proposals.propose).toHaveBeenCalledTimes(1);
    });

    it('keeps writing the rest of the record when a proposal cannot be created', async () => {
      const proposals = proposed();
      proposals.propose.mockRejectedValue(new Error('Workflows are not available'));
      const { deps, writer, memory } = setup({ answers: [answerWith(withProposals)], proposals });

      await expect(run(deps, memory, { answer: 'Root cause: bad deploy' })).resolves.toBe(true);

      expect(writer.setImpact).toHaveBeenCalled();
      expect(deps.logger.warn).toHaveBeenCalledWith(expect.stringContaining('proposals'));
    });

    it('writes no proposals when the plugin is not there', async () => {
      const { deps, writer, memory } = setup({ answers: [answerWith(withProposals)] });

      await expect(run(deps, memory, { answer: 'Root cause: bad deploy' })).resolves.toBe(true);

      expect(writer.setImpact).toHaveBeenCalled();
    });

    it('keeps proposals out of the stored record a follow-up starts from', async () => {
      const proposals = proposed([existingProposal()]);
      const { deps, writer, memory } = setup({ proposals });
      writer.getFindings.mockResolvedValue({
        hypotheses: [{ candidate: 'Bad deploy', confidence: 0.8, status: 'confirmed' }],
        impactEntities: [],
      });

      await run(deps, memory);

      const [[{ answer }]] = jest.mocked(memory.remember).mock.calls;
      expect(answer).not.toHaveProperty('proposals');
    });

    it('supersedes an open proposal in place when supersedes names its handle', async () => {
      const proposals = proposed([
        existingProposal({
          id: 'p-s3',
          title: 'Add retry and backoff for S3 SlowDown',
          comment: 'Retry 503 SlowDown responses with exponential backoff.',
        }),
      ]);
      const refined = {
        supersedes: 'P1',
        title: 'Add retry/backoff and error mapping for S3 SlowDown',
        comment: 'Retry 503 SlowDown with backoff and map unrecoverable S3 errors cleanly.',
        impact: 'low',
        confidence: 'high',
      };
      const { deps, chatComplete, memory } = setup({ answers: finalWith([refined]), proposals });

      await run(deps, memory, { answer: 'Root cause: S3 SlowDown without error mapping' });

      const sent = sentMessages(chatComplete);
      expect(sent).toContain('P1: Add retry and backoff for S3 SlowDown');
      expect(sent).toContain('Retry 503 SlowDown responses with exponential backoff.');
      expect(sent).toContain('1 of 5 open slots used');
      expect(proposals.propose).not.toHaveBeenCalled();
      expect(proposals.revise).toHaveBeenCalledTimes(1);
      expect(proposals.revise).toHaveBeenCalledWith({
        request,
        proposalId: 'p-s3',
        proposal: refined,
      });
    });

    it("shows an open proposal's whole comment, since a revision replaces all of it", async () => {
      const long = `${'Step. '.repeat(300)}Owner: Sam, due Friday.`;
      const proposals = proposed([existingProposal({ comment: long })]);
      const { deps, chatComplete, memory } = setup({ answers: finalWith([]), proposals });

      await run(deps, memory, { answer: 'Done.' });

      expect(long.length).toBeGreaterThan(1_000);
      expect(sentMessages(chatComplete)).toContain('Owner: Sam, due Friday.');
    });

    it('resolves supersedes by handle in any case, or by id', async () => {
      const proposals = proposed([
        existingProposal({ id: 'p-a', title: 'First action', comment: 'a' }),
        existingProposal({ id: 'p-b', title: 'Second action', comment: 'b' }),
      ]);
      const { deps, memory } = setup({
        answers: finalWith([
          { supersedes: ' p1 ', title: 'First action', comment: 'a, refined' },
          { supersedes: 'p-b', title: 'Second action', comment: 'b, refined' },
        ]),
        proposals,
      });

      await run(deps, memory, { answer: 'Refined.' });

      expect(proposals.revise.mock.calls.map(([{ proposalId }]) => proposalId)).toEqual([
        'p-a',
        'p-b',
      ]);
    });

    it('skips revise when the superseding proposal changes nothing', async () => {
      const proposals = proposed([existingProposal()]);
      const { deps, memory } = setup({
        answers: finalWith([
          {
            supersedes: 'P1',
            title: 'Restore the missing secrets',
            comment: 'Re-create   the four secret ids.',
          },
        ]),
        proposals,
      });

      await run(deps, memory, { answer: 'No change.' });

      expect(proposals.revise).not.toHaveBeenCalled();
      expect(proposals.propose).not.toHaveBeenCalled();
    });

    it('revises in place when the model keeps an open title and updates its comment', async () => {
      const proposals = proposed([
        existingProposal({ comment: 'Check which secrets are missing.' }),
      ]);
      const { deps, memory } = setup({ answers: [answerWith(withProposals)], proposals });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      expect(proposals.revise).toHaveBeenCalledWith({
        request,
        proposalId: 'p-1',
        proposal: withProposals.proposals[0],
      });
      expect(proposals.propose).toHaveBeenCalledTimes(1);
    });

    it('shows closed proposals as read-only history, labelled by what happened to them', async () => {
      const proposals = proposed([
        existingProposal({ id: 'p-applied', status: 'no_action', decision: 'approved' }),
        existingProposal({
          id: 'p-declined',
          title: 'Scale the pool',
          status: 'no_action',
          decision: 'dismissed',
        }),
        existingProposal({
          id: 'p-failed',
          title: 'Open an issue',
          status: 'failed',
          decision: 'approved',
        }),
        existingProposal({
          id: 'p-running',
          title: 'Restart the pods',
          status: 'executing',
          decision: 'approved',
        }),
        existingProposal({
          id: 'p-late',
          title: 'Flush the cache',
          expiresAt: '2000-01-01T00:00:00.000Z',
        }),
        existingProposal({
          id: 'p-deciding',
          title: 'Disable the flag',
          gateReleasedAt: '2026-11-23T00:00:00.000Z',
        }),
      ]);
      const { deps, chatComplete, memory } = setup({ answers: finalWith([]), proposals });

      await run(deps, memory, { answer: 'Done.' });

      const sent = sentMessages(chatComplete);
      expect(sent).toContain('[applied] Restore the missing secrets');
      expect(sent).toContain('[declined] Scale the pool');
      expect(sent).toContain('[failed] Open an issue');
      expect(sent).toContain('[running] Restart the pods');
      expect(sent).toContain('[expired] Flush the cache');
      expect(sent).toContain('[being decided] Disable the flag');
      expect(sent).not.toContain('P1:');
    });

    it('never re-proposes, revises or falls through to creating for a closed proposal', async () => {
      const proposals = proposed([
        existingProposal({ id: 'p-closed', status: 'no_action', decision: 'approved' }),
      ]);
      const { deps, memory } = setup({
        answers: finalWith([
          { supersedes: 'p-closed', title: 'Restore every secret', comment: 'Updated.' },
          { title: 'Restore the missing secrets', comment: 'Again.' },
          withProposals.proposals[1],
        ]),
        proposals,
      });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      expect(proposals.revise).not.toHaveBeenCalled();
      expect(proposals.propose).toHaveBeenCalledTimes(1);
      expect(proposals.propose).toHaveBeenCalledWith(
        expect.objectContaining({
          proposal: expect.objectContaining({ title: 'Roll back the image' }),
        })
      );
      expect(deps.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('supersedes [p-closed], which is not an open proposal')
      );
    });

    it('does not create a proposal whose supersedes names no open proposal', async () => {
      const proposals = proposed([existingProposal()]);
      const { deps, memory } = setup({
        answers: finalWith([{ supersedes: 'P9', title: 'Restore every secret', comment: 'x' }]),
        proposals,
      });

      await run(deps, memory, { answer: 'Done.' });

      expect(proposals.propose).not.toHaveBeenCalled();
      expect(proposals.revise).not.toHaveBeenCalled();
      expect(deps.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('"Restore every secret": supersedes [P9]')
      );
    });

    it("refuses a revision that would take another proposal's title, but keeps its own", async () => {
      const proposals = proposed([
        existingProposal({ id: 'p-a', title: 'First action', comment: 'a' }),
        existingProposal({ id: 'p-b', title: 'Second action', comment: 'b' }),
        existingProposal({
          id: 'p-done',
          title: 'Done action',
          status: 'no_action',
          decision: 'approved',
        }),
      ]);
      const { deps, memory } = setup({
        answers: finalWith([
          { supersedes: 'P1', title: 'second ACTION', comment: 'clash with an open one' },
          { supersedes: 'P2', title: 'Done action', comment: 'clash with a closed one' },
        ]),
        proposals,
      });

      await run(deps, memory, { answer: 'Done.' });

      expect(proposals.revise).not.toHaveBeenCalled();
      expect(proposals.propose).not.toHaveBeenCalled();
      expect(deps.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('another proposal already has this title')
      );
    });

    it('updates one open proposal once per pass, and does not create the second update', async () => {
      const proposals = proposed([existingProposal()]);
      const { deps, memory } = setup({
        answers: finalWith([
          { supersedes: 'P1', title: 'Restore the secrets', comment: 'first' },
          { supersedes: 'P1', title: 'Restore all the secrets', comment: 'second' },
        ]),
        proposals,
      });

      await run(deps, memory, { answer: 'Done.' });

      expect(proposals.revise).toHaveBeenCalledTimes(1);
      expect(proposals.propose).not.toHaveBeenCalled();
    });

    it('does not rename an open proposal to the title of one created earlier in the pass', async () => {
      const proposals = proposed([existingProposal()]);
      const { deps, memory } = setup({
        answers: finalWith([
          { title: 'Rotate the keys', comment: 'new' },
          { supersedes: 'P1', title: 'Rotate the keys', comment: 'clash' },
        ]),
        proposals,
      });

      await run(deps, memory, { answer: 'Done.' });

      expect(proposals.propose).toHaveBeenCalledTimes(1);
      expect(proposals.revise).not.toHaveBeenCalled();
    });

    it('caps new open proposals at five, still revises in place, and logs what it drops', async () => {
      const openFive = Array.from({ length: 5 }, (_, i) =>
        existingProposal({ id: `p-${i + 1}`, title: `Open action ${i + 1}`, comment: `Step ${i}` })
      );
      const proposals = proposed(openFive);
      const { deps, chatComplete, memory } = setup({
        answers: finalWith([
          { supersedes: 'P2', title: 'Open action 2 (refined)', comment: 'Refined step 2.' },
          { title: 'Sixth brand-new action', comment: 'Would exceed the five-open cap.' },
        ]),
        proposals,
      });

      await run(deps, memory, { answer: 'Root cause: bad deploy' });

      expect(sentMessages(chatComplete)).toContain(
        '5 of 5 open slots used, so no new action can be added: supersede one only to refine that same action, and leave a different action out'
      );
      expect(proposals.revise).toHaveBeenCalledTimes(1);
      expect(proposals.revise).toHaveBeenCalledWith(expect.objectContaining({ proposalId: 'p-2' }));
      expect(proposals.propose).not.toHaveBeenCalled();
      expect(deps.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('"Sixth brand-new action": 5 proposals are already open')
      );
    });

    it('logs the drop on an investigation already past the cap', async () => {
      const openSeven = Array.from({ length: 7 }, (_, i) =>
        existingProposal({ id: `p-${i + 1}`, title: `Open action ${i + 1}`, comment: `Step ${i}` })
      );
      const proposals = proposed(openSeven);
      const { deps, memory } = setup({
        answers: finalWith([
          { title: 'Fix the checkout-api alert escalation policy', comment: 'Route it to SRE.' },
        ]),
        proposals,
      });

      await run(deps, memory, { answer: 'Done.' });

      expect(proposals.propose).not.toHaveBeenCalled();
      expect(deps.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          '"Fix the checkout-api alert escalation policy": 7 proposals are already open, the most an investigation holds is 5'
        )
      );
    });

    it('does not spend an open slot on a proposal that could not be created', async () => {
      const proposals = proposed(
        Array.from({ length: 4 }, (_, i) =>
          existingProposal({ id: `p-${i}`, title: `Open action ${i}`, comment: `Step ${i}` })
        )
      );
      proposals.propose.mockRejectedValueOnce(new Error('actionInput does not satisfy'));
      const { deps, memory } = setup({
        answers: finalWith([
          { title: 'Rejected action', comment: 'Invalid input.' },
          { title: 'Valid fifth action', comment: 'Fits.' },
        ]),
        proposals,
      });

      await run(deps, memory, { answer: 'Done.' });

      expect(proposals.propose).toHaveBeenCalledTimes(2);
      expect(proposals.propose).toHaveBeenLastCalledWith(
        expect.objectContaining({
          proposal: expect.objectContaining({ title: 'Valid fifth action' }),
        })
      );
    });

    it('does not count a proposal past its deadline as open', async () => {
      const proposals = proposed([
        ...Array.from({ length: 4 }, (_, i) =>
          existingProposal({ id: `p-${i}`, title: `Open action ${i}`, comment: `Step ${i}` })
        ),
        existingProposal({ id: 'p-late', title: 'Late', expiresAt: '2000-01-01T00:00:00.000Z' }),
      ]);
      const { deps, memory } = setup({
        answers: finalWith([{ title: 'A fifth open action', comment: 'Fits.' }]),
        proposals,
      });

      await run(deps, memory, { answer: 'Done.' });

      expect(proposals.propose).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['by handle', { supersedes: 'P1' }],
      ['by title', {}],
    ])('leaves a proposal a person revised during the pass alone, %s', async (_, ref) => {
      const shown = existingProposal({ id: 'p-shown', comment: 'Old text.' });
      const theirs = existingProposal({ id: 'p-theirs', comment: 'Old text. Owner: Sam.' });
      const proposals = proposed();
      proposals.list.mockResolvedValueOnce([shown]).mockResolvedValueOnce([theirs]);
      const { deps, memory } = setup({
        answers: finalWith([
          { ...ref, title: 'Restore the missing secrets', comment: 'Model text.' },
        ]),
        proposals,
      });

      await run(deps, memory, { answer: 'Done.' });

      expect(proposals.revise).not.toHaveBeenCalled();
      expect(proposals.propose).not.toHaveBeenCalled();
      expect(deps.logger.info).toHaveBeenCalledWith(
        expect.stringContaining('a person revised or decided it during the pass')
      );
    });

    it('logs, without failing, a revise that lost to a person between the re-read and the write', async () => {
      const proposals = proposed([existingProposal()]);
      proposals.revise.mockResolvedValue(false);
      const { deps, memory } = setup({
        answers: finalWith([{ supersedes: 'P1', title: 'Restore the secrets', comment: 'New.' }]),
        proposals,
      });

      await expect(run(deps, memory, { answer: 'Done.' })).resolves.toBe(true);

      expect(deps.logger.info).toHaveBeenCalledWith(
        expect.stringContaining('"Restore the missing secrets"')
      );
      expect(deps.logger.warn).not.toHaveBeenCalled();
    });

    it('updates a to-do marked as not applied during the pass instead of treating it as closed', async () => {
      const applied = existingProposal({ id: 'p-old', status: 'no_action', decision: 'approved' });
      const reopened = existingProposal({ id: 'p-reopened' });
      const proposals = proposed();
      proposals.list.mockResolvedValueOnce([applied]).mockResolvedValueOnce([reopened]);
      const { deps, memory } = setup({
        answers: finalWith([{ title: 'Restore the missing secrets', comment: 'Updated steps.' }]),
        proposals,
      });

      await run(deps, memory, { answer: 'Done.' });

      expect(proposals.revise).toHaveBeenCalledWith(
        expect.objectContaining({ proposalId: 'p-reopened' })
      );
      expect(proposals.propose).not.toHaveBeenCalled();
    });

    describe('with action workflows', () => {
      const gated = existingProposal({
        id: 'p-gated',
        title: 'Roll back orders',
        comment: 'Roll back the orders service.',
        actionWorkflowId: 'wf-open-issue',
        actionInput: { repo: 'checkout', env: 'staging' },
      });

      it("shows an open proposal's workflow and input", async () => {
        const proposals = proposed([gated], [openIssue]);
        const { deps, chatComplete, memory } = setup({ answers: finalWith([]), proposals });

        await run(deps, memory, { answer: 'Done.' });

        const sent = sentMessages(chatComplete);
        expect(sent).toContain('action_workflow_id: wf-open-issue');
        expect(sent).toContain('action_input: {\\"repo\\":\\"checkout\\",\\"env\\":\\"staging\\"}');
      });

      it('revises a change to the input alone', async () => {
        const proposals = proposed([gated], [openIssue]);
        const change = {
          supersedes: 'P1',
          title: gated.title,
          comment: gated.comment,
          action_workflow_id: 'wf-open-issue',
          action_input: { env: 'prod' },
        };
        const { deps, memory } = setup({ answers: finalWith([change]), proposals });

        await run(deps, memory, { answer: 'Done.' });

        expect(proposals.revise).toHaveBeenCalledWith({
          request,
          proposalId: 'p-gated',
          proposal: change,
        });
      });

      it('skips an input that matches what is stored', async () => {
        const proposals = proposed([gated], [openIssue]);
        const { deps, memory } = setup({
          answers: finalWith([
            {
              supersedes: 'P1',
              title: gated.title,
              comment: gated.comment,
              action_workflow_id: 'wf-open-issue',
              action_input: { env: 'staging' },
            },
          ]),
          proposals,
        });

        await run(deps, memory, { answer: 'Done.' });

        expect(proposals.revise).not.toHaveBeenCalled();
      });

      it('refuses to switch a proposal to another workflow or give a to-do one', async () => {
        const otherWorkflow = { ...openIssue, workflowId: 'wf-other' };
        const proposals = proposed([gated, existingProposal()], [openIssue, otherWorkflow]);
        const { deps, memory } = setup({
          answers: finalWith([
            {
              supersedes: 'P1',
              title: gated.title,
              comment: 'Other workflow.',
              action_workflow_id: 'wf-other',
              action_input: {},
            },
            {
              supersedes: 'P2',
              title: 'Restore the missing secrets',
              comment: 'Now with a workflow.',
              action_workflow_id: 'wf-open-issue',
              action_input: {},
            },
          ]),
          proposals,
        });

        await run(deps, memory, { answer: 'Done.' });

        expect(proposals.revise).not.toHaveBeenCalled();
        expect(proposals.propose).not.toHaveBeenCalled();
        const [[warning]] = jest.mocked(deps.logger.warn).mock.calls;
        expect(warning).toContain('it runs action workflow [wf-open-issue], not [wf-other]');
        expect(warning).toContain('a to-do cannot gain action workflow [wf-open-issue]');
      });

      it('does not revise into a workflow the catalog no longer lists', async () => {
        const proposals = proposed([gated], []);
        const { deps, memory } = setup({
          answers: finalWith([
            {
              supersedes: 'P1',
              title: gated.title,
              comment: 'New.',
              action_workflow_id: 'wf-open-issue',
              action_input: {},
            },
          ]),
          proposals,
        });

        await run(deps, memory, { answer: 'Done.' });

        expect(proposals.revise).not.toHaveBeenCalled();
        expect(deps.logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('action workflow [wf-open-issue] is not offered')
        );
      });
    });
  });

  it('keeps its answer in the conversation for the next pass', async () => {
    const { deps, memory } = setup();

    await run(deps, memory);

    expect(memory.remember).toHaveBeenCalledWith({
      atGroups: 0,
      final: false,
      answer: expect.objectContaining({ summary: output.summary }),
    });
  });

  it('replays its earlier answers when asked again', async () => {
    const earlier = [
      { atGroups: 0, final: false, answer: { summary: 'early', hypotheses: [] } },
    ] as never[];
    const { deps, chatComplete, memory } = setup({ earlier });

    await run(deps, memory);

    const sent = chatComplete.mock.calls[0][0].messages;
    expect(
      sent.some(
        (m: { toolCalls?: Array<{ function: { name: string } }> }) =>
          m.toolCalls?.[0].function.name === 'structuredOutput'
      )
    ).toBe(true);
  });

  it('adds the verdict on the final pass and asks the final question', async () => {
    const { deps, patchMetadata, chatComplete, memory } = setup();

    await run(deps, memory, { answer: 'Root cause: deploy' });

    expect(patchMetadata).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ verdict: output.verdict })
    );
    expect(chatComplete.mock.calls[0][0].messages.at(-1)).toMatchObject({
      content: FINAL_INSTRUCTION,
    });
  });

  it('asks again when the structured answer is unusable, and writes the second', async () => {
    const { deps, chatComplete, patchMetadata, memory } = setup({
      answers: [{ content: 'sorry' }, answerWith(output)],
    });

    await expect(run(deps, memory)).resolves.toBe(true);

    expect(chatComplete).toHaveBeenCalledTimes(2);
    expect(patchMetadata).toHaveBeenCalled();
  });

  it("falls back to the agent's answer as verdict and summary when no attempt is usable", async () => {
    const { deps, writer, patchMetadata, memory } = setup({
      answers: [{ content: 'a' }, { content: 'b' }],
    });

    await run(deps, memory, { answer: 'Root cause: deploy' });

    expect(patchMetadata).toHaveBeenCalledWith('c1', {
      summary: 'Root cause: deploy',
      verdict: 'Root cause: deploy',
    });
    expect(writer.setHypotheses).not.toHaveBeenCalled();
    expect(memory.remember).not.toHaveBeenCalled();
  });

  it('writes nothing from a live pass with no usable answer', async () => {
    const { deps, patchMetadata, memory } = setup({
      answers: [{ content: 'a' }, { content: 'b' }],
    });

    await expect(run(deps, memory)).resolves.toBe(false);
    expect(patchMetadata).not.toHaveBeenCalled();
  });

  it('writes nothing, and remembers nothing, when a newer pass owns the investigation', async () => {
    guard.claimWrite.mockReturnValue(false);
    const { deps, writer, patchMetadata, memory } = setup();

    await expect(run(deps, memory)).resolves.toBe(false);
    expect(patchMetadata).not.toHaveBeenCalled();
    expect(writer.setHypotheses).not.toHaveBeenCalled();
    expect(memory.remember).not.toHaveBeenCalled();
  });

  it('keeps writing the other records when one write fails', async () => {
    const { deps, writer, patchMetadata, memory } = setup();
    writer.setHypotheses.mockRejectedValue(new Error('conflict'));

    await expect(run(deps, memory, { answer: 'Root cause: bad deploy' })).resolves.toBe(true);
    expect(patchMetadata).toHaveBeenCalled();
    expect(writer.setImpact).toHaveBeenCalled();
    expect(deps.logger.warn).toHaveBeenCalledWith(expect.stringContaining('hypotheses'));
  });

  it('does nothing when the plugins it writes through are missing', async () => {
    const { deps, memory } = setup();

    await expect(run({ ...deps, getAgenticInvestigations: () => undefined }, memory)).resolves.toBe(
      false
    );
  });
});

describe('runFindingsPass with workspace files', () => {
  const request = httpServerMock.createKibanaRequest();
  const guard = { signal: new AbortController().signal, claimWrite: jest.fn(() => true) };
  const long = 'x'.repeat(3_000);
  const stepsWithLongResult = [
    {
      type: 'tool_call',
      tool_id: 'nightshift_sandbox_bash',
      tool_call_id: 'tc1',
      tool_call_group_id: 'g1',
      params: { command: 'curl metrics' },
      results: [{ type: 'other', data: { stdout: long } }],
    },
  ] as never[];

  const workspace = () => ({
    writeResults: jest.fn().mockResolvedValue(undefined),
    readFile: jest.fn().mockResolvedValue('t,value\n01:10,3\n01:11,412'),
  });
  const readCall = (id: string, path: string) => ({
    content: '',
    toolCalls: [{ toolCallId: id, function: { name: 'recorder_read_file', arguments: { path } } }],
  });

  const setupFiles = (answers: unknown[], ws = workspace()) => {
    const writer = {
      setHypotheses: jest.fn().mockResolvedValue(undefined),
      setImpact: jest.fn().mockResolvedValue(undefined),
      getFindings: jest.fn().mockResolvedValue({ hypotheses: [], impactEntities: [] }),
    };
    const chatComplete = jest.fn();
    answers.forEach((answer) => chatComplete.mockResolvedValueOnce(answer));
    chatComplete.mockResolvedValue({ content: '' });
    jest
      .mocked(createOptimizeModel)
      .mockResolvedValue({ inferenceClient: { chatComplete } } as never);
    const memory: RecorderMemory = { turns: jest.fn(() => []), remember: jest.fn() };
    const getWorkspace = jest.fn().mockResolvedValue(ws);
    const deps: FindingsPassDeps = {
      getAgentBuilder: () =>
        ({
          conversations: {
            getScopedClient: async () => ({
              patchMetadata: jest.fn().mockResolvedValue(undefined),
              get: async () => ({ template_id: 'investigation', events: [] }),
            }),
          },
        }) as never,
      getInference: () => ({}) as never,
      getSavedObjects: () => ({}) as never,
      getUiSettings: () => ({}) as never,
      getAgenticInvestigations: () => ({ getFindingsWriter: () => writer }) as never,
      getWorkspace,
      logger: loggerMock.create(),
    };
    const run = (extra = {}) =>
      runFindingsPass(deps, {
        request,
        conversationId: 'c1',
        steps: stepsWithLongResult,
        guard,
        memory,
        question: 'Why?',
        answer: 'Root cause: bad deploy',
        ...extra,
      });
    return { run, ws, chatComplete, writer, getWorkspace, deps };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    guard.claimWrite.mockReturnValue(true);
  });

  it('writes the full text of a clipped result and tells the recorder where it is', async () => {
    const { run, ws, chatComplete } = setupFiles([answerWith(output)]);

    await run();

    expect(ws.writeResults).toHaveBeenCalledWith([
      expect.objectContaining({
        path: '/workspace/.recorder/results/001-nightshift_sandbox_bash.txt',
        content: long,
      }),
    ]);
    const sent = JSON.stringify(chatComplete.mock.calls[0][0].messages);
    expect(sent).toContain(
      'full output in /workspace/.recorder/results/001-nightshift_sandbox_bash.txt'
    );
  });

  it('lets the final pass read a file, then answer with what it read', async () => {
    const record = { ...output, impact_evidence: { description: 'Errors went from 3 to 412.' } };
    const { run, ws, chatComplete, writer } = setupFiles([
      readCall('r1', '/workspace/.recorder/results/001-nightshift_sandbox_bash.txt'),
      answerWith(record),
    ]);

    await expect(run()).resolves.toBe(true);

    expect(ws.readFile).toHaveBeenCalledWith({
      path: '/workspace/.recorder/results/001-nightshift_sandbox_bash.txt',
      offset: undefined,
      length: undefined,
    });
    // The second call sees the file's text as the tool's result.
    expect(JSON.stringify(chatComplete.mock.calls[1][0].messages)).toContain('01:11,412');
    const first = chatComplete.mock.calls[0][0];
    expect(first.toolChoice).toBe('auto');
    expect(first.tools).toHaveProperty('recorder_read_file');
    expect(first.tools).not.toHaveProperty('recorder_list_files');
    expect(first.tools).not.toHaveProperty('recorder_write_file');
    expect(writer.setImpact).toHaveBeenCalledWith(
      expect.objectContaining({ evidence: { description: 'Errors went from 3 to 412.' } })
    );
  });

  it('gives a live pass no workspace and no file tools', async () => {
    const { run, getWorkspace, chatComplete } = setupFiles([answerWith(output)]);

    await run({ answer: undefined });

    expect(getWorkspace).not.toHaveBeenCalled();
    expect(chatComplete.mock.calls[0][0].tools).not.toHaveProperty('recorder_read_file');
  });

  it('forces the answer on the last round', async () => {
    const reads = Array.from({ length: 9 }, (_, i) => readCall(`r${i}`, '/workspace/a.txt'));
    const { run, chatComplete } = setupFiles([...reads, answerWith(output)]);

    await run();

    const choices = chatComplete.mock.calls.map(([call]) => call.toolChoice);
    expect(choices).toHaveLength(10);
    expect(choices.slice(0, 9).every((choice) => choice === 'auto')).toBe(true);
    expect(choices[9]).toEqual({ function: 'structuredOutput' });
  });

  it('answers a read it cannot make with an error, and keeps going', async () => {
    const { run, ws } = setupFiles([readCall('r1', '/etc/passwd'), answerWith(output)]);
    ws.readFile.mockResolvedValue('Error: Only paths under /workspace can be read.');

    await expect(run()).resolves.toBe(true);
  });

  it('gives each kind of pass its own system prompt, each asking for structured output', () => {
    const live = buildRecorderSystemPrompt({ final: false });
    const finalPlain = buildRecorderSystemPrompt({ final: true });
    const finalFiles = buildRecorderSystemPrompt({ final: true, files: true });

    // A live pass is not told about the fields it does not write, or the files it cannot read.
    expect(live).toContain('hypotheses');
    for (const only of ['impact', 'severity', 'verdict', 'recorder_read_file']) {
      expect(live).not.toContain(only);
    }
    expect(finalPlain).toContain('impact');
    expect(finalPlain).not.toContain('recorder_read_file');
    expect(finalFiles).toContain('recorder_read_file');
    for (const prompt of [live, finalPlain, finalFiles]) {
      expect(prompt).toContain('structuredOutput');
    }
  });

  it('asks for the same summary and hypothesis style in every pass, and the rest in the final one', () => {
    const live = buildRecorderSystemPrompt({ final: false });
    const final = buildRecorderSystemPrompt({ final: true });

    for (const prompt of [live, final]) {
      expect(prompt).toContain('At most 60 words of Markdown');
      expect(prompt).toContain('noun phrase of at most eight words');
      expect(prompt).toContain('**Tested:**');
      expect(prompt).toContain('**Result:**');
      expect(prompt).toContain('**Settled by:**');
      expect(prompt).toContain('never "I checked..."');
    }
    expect(final).toContain('At most 70 words of Markdown');
    expect(final).toContain('Cause not confirmed:');
    expect(final).toContain('at most 45 words in all');
    expect(live).not.toContain('Cause not confirmed:');
    expect(live).not.toContain('45 words');
  });

  it('asks for a chart on the impact and on each entity whenever the conversation holds a series', () => {
    const final = buildRecorderSystemPrompt({ final: true });
    const finalFiles = buildRecorderSystemPrompt({ final: true, files: true });

    for (const prompt of [final, finalFiles]) {
      expect(prompt).toContain('always include a chart for the impact and for each listed entity');
      expect(prompt).toContain('a series of three or more points');
      expect(prompt).toContain('one per listed entity');
      expect(prompt).toContain('Check every listed entity against the conversation');
      expect(prompt).toContain('an entity gets its own chart even when the same series is also');
      expect(prompt).toContain('When no impact was found');
      expect(prompt).toContain('a chart of one or two points is never drawn');
      // Never fabricate points: a chart still comes only from numbers in the conversation.
      expect(prompt).toContain('never estimate, extend or invent a point');
    }
    expect(buildRecorderSystemPrompt({ final: false })).not.toContain('chart');
  });

  it('asks for every time in the Markdown fields as a time tag, in every pass', () => {
    const live = buildRecorderSystemPrompt({ final: false });
    const final = buildRecorderSystemPrompt({ final: true });
    const tag = '<time datetime="2026-08-09T14:02:00Z"></time>';

    for (const prompt of [live, final]) {
      expect(prompt).toContain('## Times');
      expect(prompt).toContain(tag);
      expect(prompt).toContain('Never write a bare time such as 14:02Z or 14:02 UTC');
      expect(prompt).toContain('a window is two tags');
      expect(prompt).toContain(
        "never put 'today', 'yesterday', 'this morning' or a date next to a tag"
      );
      expect(prompt).toContain('Keep the tag out of every value that is plain text');
      // The examples and the time-window rule use tags, not bare UTC times.
      expect(prompt).toContain(
        'as a start tag and an end tag: <time datetime="2026-08-09T06:00:00Z"></time> to <time datetime="2026-08-09T09:00:00Z"></time>'
      );
      expect(prompt.replace('such as 14:02Z or 14:02 UTC', '')).not.toMatch(
        /(?<![\d:])\d{2}:\d{2}Z/
      );
    }
    expect(live).toContain('In the summary and every hypothesis reason');
    expect(final).toContain('In the summary, the verdict, the impact and every hypothesis reason');
  });

  it('sends the prompt that matches the pass', async () => {
    const files = setupFiles([answerWith(output)]);
    await files.run();
    const live = setupFiles([answerWith(output)]);
    await live.run({ answer: undefined });

    expect(files.chatComplete.mock.calls[0][0].system).toBe(
      buildRecorderSystemPrompt({ final: true, files: true })
    );
    expect(live.chatComplete.mock.calls[0][0].system).toBe(
      buildRecorderSystemPrompt({ final: false })
    );
  });

  it('falls back to one call without files when the model never answers with them', async () => {
    const { run, chatComplete, writer } = setupFiles([
      { content: 'I have what I need.', toolCalls: [] },
      answerWith(output),
    ]);

    await expect(run()).resolves.toBe(true);

    const fallback = chatComplete.mock.calls[1][0];
    expect(fallback.tools).not.toHaveProperty('recorder_read_file');
    expect(fallback.toolChoice).toEqual({ function: 'structuredOutput' });
    // The replay no longer points at files it cannot be given.
    expect(JSON.stringify(fallback.messages)).not.toContain('full output in');
    expect(writer.setImpact).toHaveBeenCalled();
  });

  it('answers without files when there is no workspace', async () => {
    const { run, deps, chatComplete } = setupFiles([answerWith(output)]);
    (deps.getWorkspace as jest.Mock).mockRejectedValue(new Error('sandbox is not configured'));

    await expect(run()).resolves.toBe(true);

    expect(chatComplete).toHaveBeenCalledTimes(1);
    expect(chatComplete.mock.calls[0][0].tools).not.toHaveProperty('recorder_read_file');
    expect(deps.logger.warn).toHaveBeenCalledWith(expect.stringContaining('no workspace'));
  });
});

describe('toImpactEntities', () => {
  it('prefers the evidence the model sent over the stored evidence', () => {
    const sent = { description: 'New.' };
    expect(
      toImpactEntities(
        [{ name: 'checkout', evidence: sent }],
        [{ id: 'checkout', evidence: { description: 'Old.' } }]
      )
    ).toEqual([{ id: 'checkout', name: 'checkout', evidence: sent }]);
  });

  it('keeps the stored id, type and evidence of an entity listed again by its name', () => {
    const evidence = { description: 'Errors rose.' };
    expect(
      toImpactEntities(
        [{ name: 'checkout' }],
        [{ id: 'service:checkout', name: 'checkout', type: 'service', evidence }]
      )
    ).toEqual([{ id: 'service:checkout', name: 'checkout', type: 'service', evidence }]);
  });

  it('keeps the Knowledge Indicator and source an entity was stored with', () => {
    expect(
      toImpactEntities(
        [{ name: 'checkout' }],
        [{ id: 'checkout', name: 'checkout', featureId: 'feature-1', streamName: 'logs.checkout' }]
      )
    ).toEqual([
      { id: 'checkout', name: 'checkout', featureId: 'feature-1', streamName: 'logs.checkout' },
    ]);
  });

  it('does not carry evidence over to an entity that was not stored', () => {
    expect(
      toImpactEntities([{ name: 'new' }], [{ id: 'other', evidence: { description: 'x' } }])
    ).toEqual([{ id: 'new', name: 'new' }]);
  });
});
