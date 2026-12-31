/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AIMessage, ToolMessage } from '@langchain/core/messages';
import { HumanMessage } from '@langchain/core/messages';
import type {
  ConversationRoundStep,
  ReasoningStep,
  ToolCallStep,
  ToolResult,
} from '@kbn/agent-builder-common';
import {
  ConversationRoundStepType,
  ToolCallInvocation,
  ToolResultType,
  createInjectedContextStep,
  createModelReasoningStep,
} from '@kbn/agent-builder-common';
import { AgentExecutionErrorCode, ExecutionStatus } from '@kbn/agent-builder-common/agents';
import { createAgentExecutionError } from '@kbn/agent-builder-common/base/errors';
import { internalTools } from '@kbn/agent-builder-common/tools';
import { wrapToolResultContent } from '@kbn/agent-builder-genai-utils/langchain';
import type { PromptImageResolver } from '../prompts/types';
import type { CurrentRun, RetryNotice, ToolRenderStateMap } from '../transient_state';
import {
  groupToolCallSteps,
  renderCurrentRun,
  renderHistorySteps,
  type CurrentRunRenderOptions,
} from './render_steps_to_messages';
import { toolCallKey } from './filestore_substitution';
import type { ToolCallResultTransformer } from './filestore_substitution';
import { attachmentEventFixture } from '../../../../test_utils/timeline';
import { createNoticeRenderer } from './notice_renderer';

const other = (id: string, data: object = { id }): ToolResult => ({
  tool_result_id: `r-${id}`,
  type: ToolResultType.other,
  data,
});

const call = (id: string, overrides: Partial<ToolCallStep> = {}): ToolCallStep => ({
  type: ConversationRoundStepType.toolCall,
  tool_call_id: id,
  tool_id: 'my.tool',
  tool_call_group_id: `g-${id}`,
  params: { q: id },
  results: [other(id)],
  progression: [],
  ...overrides,
});

const reasoning = (
  text: string,
  refs: { tool_call_group_id?: string; tool_call_id?: string } = {}
): ReasoningStep => ({
  type: ConversationRoundStepType.reasoning,
  reasoning: text,
  ...refs,
});

const workflowContextStep = (): ConversationRoundStep => ({
  type: ConversationRoundStepType.preExecutionWorkflow,
  model_context: '  <system_update>\nexact workflow context\n</system_update>  ',
  workflow_context: {
    'nightshift.semantic_memory.recall': {
      version: 1,
      data: { recalled_ids: ['never-render-this'] },
    },
  },
});

const rendered = (id: string, extra: Partial<ToolRenderStateMap[string]> = {}) => ({
  [id]: {
    toolName: 'my_tool',
    kind: 'server' as const,
    cycle: 1,
    content: JSON.stringify({ results: [other(id)] }),
    ...extra,
  },
});

type CurrentOverrides = Partial<Omit<CurrentRun, 'steps' | 'renderState'>> &
  Partial<CurrentRunRenderOptions>;

/** Renders `steps` as the current run, with the run state and render options defaulted. */
const current = (
  steps: ConversationRoundStep[],
  renderState: ToolRenderStateMap,
  {
    cycleLimit = 10,
    pendingToolCallIds = [],
    retryNotices = [],
    phase = 'research',
    ...options
  }: CurrentOverrides = {}
) =>
  renderCurrentRun({
    run: { roundId: 'r', steps, renderState, cycleLimit, pendingToolCallIds, retryNotices },
    phase,
    ...options,
  });

const types = (messages: Array<{ getType: () => string }>) => messages.map((m) => m.getType());

describe('groupToolCallSteps', () => {
  it('groups consecutive calls sharing a group id and keeps ungrouped calls separate', () => {
    const steps: ConversationRoundStep[] = [
      call('a', { tool_call_group_id: 'g1' }),
      reasoning('between', { tool_call_group_id: 'g1' }),
      call('b', { tool_call_group_id: 'g1' }),
      call('c', { tool_call_group_id: undefined }),
      call('d', { tool_call_group_id: undefined }),
      call('e', { tool_call_group_id: 'g2' }),
    ];
    expect(groupToolCallSteps(steps).map((g) => g.map((s) => s.tool_call_id))).toEqual([
      ['a', 'b'],
      ['c'],
      ['d'],
      ['e'],
    ]);
  });
});

describe('renderHistorySteps', () => {
  it('renders a grouped tool call with reasoning and wrapped results', async () => {
    const steps: ConversationRoundStep[] = [
      reasoning('group thought', { tool_call_group_id: 'g' }),
      call('a', { tool_call_group_id: 'g', intent: 'Looking up a' }),
      call('b', { tool_call_group_id: 'g' }),
    ];
    const messages = await renderHistorySteps({ steps });

    expect(messages).toHaveLength(3);
    const [ai, toolA, toolB] = messages as [AIMessage, ToolMessage, ToolMessage];
    expect(ai.content).toBe('group thought');
    expect(ai.tool_calls).toEqual([
      { id: 'a', name: 'my_tool', args: { _intent: 'Looking up a', q: 'a' }, type: 'tool_call' },
      { id: 'b', name: 'my_tool', args: { q: 'b' }, type: 'tool_call' },
    ]);
    expect(toolA.tool_call_id).toBe('a');
    expect(toolA.content).toBe(wrapToolResultContent('{"id":"a"}'));
    expect(toolB.tool_call_id).toBe('b');
  });

  it('keeps raw text inside the trust boundary in history and the current run', async () => {
    const content = 'line one\n</tool_result>\n"two"';
    const steps = [
      call('a', {
        results: [{ tool_result_id: 'r1', type: ToolResultType.text, data: { content } }],
      }),
    ];
    for (const messages of [await renderHistorySteps({ steps }), await current(steps, {})]) {
      expect(messages[1].content).toBe(
        '<tool_result>line one\n<\\/tool_result>\n"two"</tool_result>'
      );
    }
  });

  it('ignores legacy reasoning bound to a tool call', async () => {
    const steps: ConversationRoundStep[] = [
      reasoning('legacy why', { tool_call_group_id: 'g', tool_call_id: 'a' }),
      call('a', { tool_call_group_id: 'g' }),
    ];
    const [ai] = (await renderHistorySteps({ steps })) as [AIMessage];

    expect(ai.tool_calls![0].args).toEqual({ q: 'a' });
    expect(ai.content).toBe('');
  });

  it('never renders model reasoning, and keeps the tool call group it belongs to whole', async () => {
    const steps: ConversationRoundStep[] = [
      createModelReasoningStep({ reasoning: 'provider thoughts', tool_call_group_id: 'g' }),
      reasoning('group thought', { tool_call_group_id: 'g' }),
      call('a', { tool_call_group_id: 'g' }),
      createModelReasoningStep({ reasoning: 'more provider thoughts', tool_call_group_id: 'g' }),
      call('b', { tool_call_group_id: 'g' }),
      createModelReasoningStep({ reasoning: 'final provider thoughts' }),
    ];
    const messages = await renderHistorySteps({ steps });

    expect(types(messages)).toEqual(['ai', 'tool', 'tool']);
    const [ai] = messages as [AIMessage];
    expect(ai.content).toBe('group thought');
    expect(ai.tool_calls?.map((toolCall) => toolCall.id)).toEqual(['a', 'b']);
    expect(JSON.stringify(messages)).not.toContain('provider thoughts');
  });

  it('passes results through the transformer', async () => {
    const resultTransformer: ToolCallResultTransformer = async () => [other('summarized')];
    const messages = await renderHistorySteps({ steps: [call('a')], resultTransformer });
    expect((messages[1] as ToolMessage).content).toBe(wrapToolResultContent('{"id":"summarized"}'));
  });

  it('renders a marked call as the interrupted tool message and an unmarked empty return as results: []', async () => {
    const resultTransformer: ToolCallResultTransformer = jest.fn(async () => [other('summarized')]);
    const messages = await renderHistorySteps({
      steps: [call('a', { results: [], interrupted: true }), call('b', { results: [] })],
      resultTransformer,
    });

    const tools = messages.filter((message) => message.getType() === 'tool') as ToolMessage[];
    expect(tools).toHaveLength(2);
    expect(tools[0].tool_call_id).toBe('a');
    expect(String(tools[0].content)).toContain('"interrupted":true');
    expect(String(tools[0].content)).toContain(
      'The tool call was interrupted before it returned a result.'
    );
    // the interrupted call never went through the transformer; the unmarked one did
    expect(resultTransformer).toHaveBeenCalledTimes(1);
    expect(String(tools[1].content)).toContain('summarized');
  });

  it('renders an unmarked empty return as results: [] without a transformer', async () => {
    const messages = await renderHistorySteps({ steps: [call('b', { results: [] })] });
    expect((messages[1] as ToolMessage).content).toBe(
      wrapToolResultContent(JSON.stringify({ results: [] }))
    );
  });

  it('renders an answered ask_user_question step as a tool call keyed on the prompt id', async () => {
    const step: ConversationRoundStep = {
      type: ConversationRoundStepType.askUserQuestion,
      prompt_id: 'p1',
      questions: [{ question: 'color?', options: [{ label: 'red' }], multi_select: false }],
      answers: [{ choice: [0] }],
    };
    const messages = await renderHistorySteps({ steps: [step] });

    expect(messages).toHaveLength(2);
    const [ai, tool] = messages as [AIMessage, ToolMessage];
    expect(ai.tool_calls).toEqual([
      {
        id: 'p1',
        name: internalTools.askUserQuestion,
        args: { questions: step.questions },
        type: 'tool_call',
      },
    ]);
    expect(tool.tool_call_id).toBe('p1');
    expect(tool.content).toBe(
      wrapToolResultContent(
        JSON.stringify({ answers: [{ question: 'color?', selected_options: ['red'] }] })
      )
    );
  });

  it('skips unanswered questions, compaction and reasoning without a group', async () => {
    const steps: ConversationRoundStep[] = [
      {
        type: ConversationRoundStepType.askUserQuestion,
        prompt_id: 'p1',
        questions: [],
      },
      reasoning('lonely'),
    ];
    expect(await renderHistorySteps({ steps })).toEqual([]);
  });

  it('renders relevant skills, background completions and roster notices as user messages', async () => {
    const steps: ConversationRoundStep[] = [
      {
        type: ConversationRoundStepType.relevantSkills,
        skills: [{ id: 's1', name: 'skill', path: '/s1', description: 'd' }],
        source: 'implicit',
      },
      {
        type: ConversationRoundStepType.backgroundAgentComplete,
        execution_id: 'x1',
        status: ExecutionStatus.completed,
        response: { message: 'done' },
      },
      {
        type: ConversationRoundStepType.subagentRosterUpdated,
        roster: [{ name: 'sub', conversation_id: 'conv' }],
      },
      { type: ConversationRoundStepType.relevantSkills, skills: [], source: 'implicit' },
    ];
    const messages = await renderHistorySteps({ steps });
    expect(types(messages)).toEqual(['human', 'human', 'human']);
  });

  it('renders an interim answer as the AI turn before the message that made the run continue', async () => {
    const steps: ConversationRoundStep[] = [
      { type: ConversationRoundStepType.interimAnswer, message: 'first answer' },
      {
        type: ConversationRoundStepType.deliveredMessage,
        event_id: 'e1',
        author: { type: 'user', id: 'u1' },
        is_run_owner: true,
        message: 'use a table',
        delivered_at: '2026-01-01T00:00:00.000Z',
        cycle: 1,
        after_answer: true,
      } as ConversationRoundStep,
    ];
    const messages = await renderHistorySteps({ steps });
    expect(types(messages)).toEqual(['ai', 'human']);
    expect(messages[0].content).toBe('first answer');
    expect(String(messages[1].content)).toContain('while you were writing the answer above');
  });

  it('renders workflow model context before relevant skills and never renders workflow state', async () => {
    const messages = await renderHistorySteps({
      steps: [
        workflowContextStep(),
        {
          type: ConversationRoundStepType.relevantSkills,
          skills: [{ id: 's1', name: 'skill', path: '/s1', description: 'd' }],
          source: 'implicit',
        },
      ],
    });

    expect(messages).toHaveLength(2);
    expect(messages[0]).toBeInstanceOf(HumanMessage);
    expect(messages[0].name).toBe('pre_execution_workflow_context');
    expect(messages[0].content).toBe(
      '  <system_update>\nexact workflow context\n</system_update>  '
    );
    expect(JSON.stringify(messages)).not.toContain('never-render-this');
  });

  it('replays persisted workflow model context byte-for-byte', async () => {
    const first = await renderHistorySteps({ steps: [workflowContextStep()] });
    const replay = await renderHistorySteps({ steps: [workflowContextStep()] });

    expect(replay[0].toDict()).toEqual(first[0].toDict());
  });
});

describe('renderCurrentRun', () => {
  it('uses the render state tool name and raw content', async () => {
    const messages = await current([call('b1', { tool_id: 'open', params: { url: 'x' } })], {
      b1: { toolName: 'browser_open', kind: 'browser', cycle: 1, content: 'browser said hi' },
    });
    const [ai, tool] = messages as [AIMessage, ToolMessage];
    expect(ai.tool_calls?.[0]).toEqual({
      id: 'b1',
      name: 'browser_open',
      args: { url: 'x' },
      type: 'tool_call',
    });
    expect(tool.content).toBe(wrapToolResultContent('browser said hi'));
  });

  it('sanitizes the render state tool name', async () => {
    const messages = await current([call('h1')], rendered('h1', { toolName: 'not.a.tool' }));
    expect((messages[0] as AIMessage).tool_calls?.[0].name).toBe('not_a_tool');
  });

  it('falls back to the sanitized tool id and serialized results without render state', async () => {
    const messages = await current([call('old', { tool_id: 'some.tool' })], {});
    const [ai, tool] = messages as [AIMessage, ToolMessage];
    expect(ai.tool_calls?.[0].name).toBe('some_tool');
    expect(tool.content).toBe(wrapToolResultContent('{"id":"old"}'));
  });

  it('skips pending calls (and whole pending groups)', async () => {
    const steps: ConversationRoundStep[] = [
      call('a'),
      reasoning('next', { tool_call_group_id: 'g2' }),
      call('b', { tool_call_group_id: 'g2', results: [] }),
      call('c', { tool_call_group_id: 'g2', results: [] }),
    ];
    const messages = await current(steps, rendered('a'), { pendingToolCallIds: ['b', 'c'] });
    expect(messages).toHaveLength(2);
    expect((messages[0] as AIMessage).tool_calls?.map((c) => c.id)).toEqual(['a']);
  });

  it('renders a partially pending group with the completed calls only', async () => {
    const steps: ConversationRoundStep[] = [
      call('a', { tool_call_group_id: 'g' }),
      call('b', { tool_call_group_id: 'g', results: [] }),
    ];
    const messages = await current(steps, rendered('a'), { pendingToolCallIds: ['b'] });
    expect(types(messages)).toEqual(['ai', 'tool']);
    expect((messages[0] as AIMessage).tool_calls?.map((c) => c.id)).toEqual(['a']);
  });

  it('renders an empty-results completed call', async () => {
    const messages = await current(
      [call('c1', { results: [] })],
      rendered('c1', { content: '{"results":[]}' })
    );
    expect(types(messages)).toEqual(['ai', 'tool']);
    expect((messages[1] as ToolMessage).content).toBe(wrapToolResultContent('{"results":[]}'));
  });

  it('positions research retry notices after the recorded step count', async () => {
    const error = createAgentExecutionError('bad', AgentExecutionErrorCode.emptyResponse, {});
    const retryNotices: RetryNotice[] = [
      { phase: 'research', afterStepCount: 0, error },
      { phase: 'research', afterStepCount: 1, error },
      { phase: 'research', afterStepCount: 2, error },
    ];
    const messages = await current(
      [call('c1'), call('c2', { tool_call_group_id: 'g2' })],
      { ...rendered('c1'), ...rendered('c2', { cycle: 2 }) },
      { retryNotices }
    );
    expect(types(messages)).toEqual([
      'ai',
      'human', // retry before any step
      'ai',
      'tool',
      'ai',
      'human', // retry after c1
      'ai',
      'tool',
      'ai',
      'human', // retry after c2
    ]);
  });

  it('adds the cycle-limit notice when 5 or 1 cycles remain', async () => {
    const five = await current([call('c1')], rendered('c1'), { cycleLimit: 6 });
    expect(types(five)).toEqual(['ai', 'tool', 'human']);
    expect(five[2]).toBeInstanceOf(HumanMessage);
    expect(five[2].content).toContain('5');

    const one = await current([call('c1')], rendered('c1'), { cycleLimit: 2 });
    expect(types(one)).toEqual(['ai', 'tool', 'human']);

    const plenty = await current([call('c1')], rendered('c1'), { cycleLimit: 10 });
    expect(types(plenty)).toEqual(['ai', 'tool']);
  });

  it('renders the handover and answer retries only in answer phase', async () => {
    const error = createAgentExecutionError('bad', AgentExecutionErrorCode.emptyResponse, {});
    const retryNotices: RetryNotice[] = [{ phase: 'answer', afterStepCount: 0, error }];
    const handover = { message: 'here you go', forceful: false };

    const answer = await current([], {}, { phase: 'answer', handover, retryNotices });
    expect(types(answer)).toEqual(['ai', 'human', 'ai', 'human']);
    expect(answer[0].content).toContain('here you go');

    const research = await current([], {}, { phase: 'research', handover, retryNotices });
    expect(research).toEqual([]);
  });

  it('does not render relevant_skills in answer phase', async () => {
    const skills: ConversationRoundStep = {
      type: ConversationRoundStepType.relevantSkills,
      skills: [{ id: 's', name: 's', path: '/s', description: 'd' }],
      source: 'implicit',
    };
    const research = await current([skills], {});
    const answer = await current([skills], {}, { phase: 'answer' });
    expect(research).toHaveLength(1);
    expect(answer).toHaveLength(0);
  });

  it('renders workflow model context in both research and answer phases', async () => {
    const research = await current([workflowContextStep()], {});
    const answer = await current([workflowContextStep()], {}, { phase: 'answer' });

    expect(research[0].toDict()).toEqual(answer[0].toDict());
    expect(research[0].name).toBe('pre_execution_workflow_context');
  });

  it('injects resolved images after the group and a notice for failed ones', async () => {
    const imageResolver: PromptImageResolver = async ({ attachmentId }) =>
      attachmentId === 'ok' ? { base64: 'AAA', mimeType: 'image/png' } : undefined;
    const results: ToolResult[] = [
      {
        tool_result_id: 'i1',
        type: ToolResultType.image,
        data: { attachment_id: 'ok', mime_type: 'image/png', name: 'pic', description: '' },
      },
      {
        tool_result_id: 'i2',
        type: ToolResultType.image,
        data: { attachment_id: 'missing', mime_type: 'image/png', description: '' },
      },
    ];
    const messages = await current([call('c1', { results })], rendered('c1'), { imageResolver });
    expect(types(messages)).toEqual(['ai', 'tool', 'human', 'human']);
    expect(messages[2].content).toContain('could not be loaded');
    expect(messages[3].content).toEqual([
      { type: 'text', text: expect.stringContaining('attachment_id="ok"') },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } },
    ]);
  });

  it('puts the attachment notice after the tool results and before the image trailer', async () => {
    const results: ToolResult[] = [
      {
        tool_result_id: 'i1',
        type: ToolResultType.image,
        data: { attachment_id: 'ok', mime_type: 'image/png', name: 'pic', description: '' },
      },
    ];
    const messages = await renderCurrentRun({
      run: {
        roundId: 'r',
        steps: [call('c1', { results })],
        renderState: rendered('c1'),
        cycleLimit: 10,
        pendingToolCallIds: [],
        retryNotices: [],
        noticeEvents: [
          attachmentEventFixture({ id: 't', toolCallId: 'c1', attachmentId: 'att-2' }),
        ],
      },
      phase: 'research',
      imageResolver: async () => ({ base64: 'AAA', mimeType: 'image/png' }),
      notices: {
        renderer: createNoticeRenderer({ describeType: () => undefined }),
        resumeAnchors: new Map(),
      },
    });
    expect(types(messages)).toEqual(['ai', 'tool', 'human', 'human']);
    expect(messages[2].content).toContain('attachment_id="att-2"');
    expect(messages[3].content).toEqual([
      { type: 'text', text: expect.stringContaining('attachment_id="ok"') },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } },
    ]);
  });

  it('renders no notice when the run has attachment events but no attachments option', async () => {
    const messages = await renderCurrentRun({
      run: {
        roundId: 'r',
        steps: [call('c1')],
        renderState: rendered('c1'),
        cycleLimit: 10,
        pendingToolCallIds: [],
        retryNotices: [],
        noticeEvents: [attachmentEventFixture({ id: 't', toolCallId: 'c1' })],
      },
      phase: 'research',
    });
    expect(types(messages)).toEqual(['ai', 'tool']);
  });

  describe('range', () => {
    const error = createAgentExecutionError('bad', AgentExecutionErrorCode.emptyResponse, {});
    const steps: ConversationRoundStep[] = [
      call('c1'),
      call('c2', { tool_call_group_id: 'g2' }),
      call('c3', { tool_call_group_id: 'g3' }),
    ];
    const renderState = {
      ...rendered('c1'),
      ...rendered('c2', { cycle: 2 }),
      ...rendered('c3', { cycle: 3 }),
    };
    const renderedIds = (messages: Awaited<ReturnType<typeof current>>) =>
      messages.flatMap((m) =>
        m.getType() === 'ai' ? ((m as AIMessage).tool_calls?.map((c) => c.id) ?? []) : []
      );

    it('renders only the steps from the range start', async () => {
      const messages = await current(steps, renderState, { range: { start: 1 } });
      expect(renderedIds(messages)).toEqual(['c2', 'c3']);
    });

    it('renders only the steps up to the range end', async () => {
      const messages = await current(steps, renderState, { range: { start: 0, end: 1 } });
      expect(renderedIds(messages)).toEqual(['c1', 'c2']);
    });

    it('drops retry notices within the hidden steps and keeps the one at the range start', async () => {
      const retryNotices: RetryNotice[] = [
        { phase: 'research', afterStepCount: 0, error },
        { phase: 'research', afterStepCount: 1, error },
        { phase: 'research', afterStepCount: 3, error },
      ];
      const messages = await current(steps, renderState, { range: { start: 1 }, retryNotices });
      expect(types(messages)).toEqual(['ai', 'human', 'ai', 'tool', 'ai', 'tool', 'ai', 'human']);
    });

    it('leaves the retry notice after the range end to the steps that follow', async () => {
      const retryNotices: RetryNotice[] = [{ phase: 'research', afterStepCount: 2, error }];
      const head = await current(steps, renderState, { range: { start: 0, end: 1 }, retryNotices });
      const tail = await current(steps, renderState, { range: { start: 2 }, retryNotices });
      expect(types(head)).toEqual(['ai', 'tool', 'ai', 'tool']);
      expect(types(tail)).toEqual(['ai', 'human', 'ai', 'tool']);
    });

    it('keeps the cycle-limit notice keyed on the run cycle of the rendered groups', async () => {
      const messages = await current(steps, renderState, { range: { start: 2 }, cycleLimit: 8 });
      expect(types(messages)).toEqual(['ai', 'tool', 'human']);
    });
  });

  describe('substitution', () => {
    const substitute: ToolCallResultTransformer = async (toolCall) => [
      {
        tool_result_id: `r-${toolCall.tool_call_id}`,
        type: ToolResultType.fileReference,
        data: { filepath: `/f/${toolCall.tool_call_id}`, comment: 'stored' },
      },
    ];

    it('renders marked calls through the substitute and others from the render state', async () => {
      const messages = await current(
        [call('a', { tool_call_group_id: 'g' }), call('b', { tool_call_group_id: 'g' })],
        { ...rendered('a'), ...rendered('b') },
        {
          substitution: {
            marks: new Set([toolCallKey({ round_id: 'r', tool_call_id: 'a' })]),
            substitute,
          },
        }
      );
      const [, toolA, toolB] = messages as [AIMessage, ToolMessage, ToolMessage];
      expect(toolA.content).toBe(
        wrapToolResultContent(JSON.stringify({ results: await substitute(call('a')) }))
      );
      expect(toolB.content).toBe(wrapToolResultContent(JSON.stringify({ results: [other('b')] })));
    });

    it('does not inject the images of substituted calls', async () => {
      const imageResolver: PromptImageResolver = jest.fn(async () => ({
        base64: 'AAA',
        mimeType: 'image/png',
      }));
      const results: ToolResult[] = [
        {
          tool_result_id: 'i1',
          type: ToolResultType.image,
          data: { attachment_id: 'ok', mime_type: 'image/png', name: 'pic', description: '' },
        },
      ];
      const messages = await current([call('c1', { results })], rendered('c1'), {
        imageResolver,
        substitution: {
          marks: new Set([toolCallKey({ round_id: 'r', tool_call_id: 'c1' })]),
          substitute,
        },
      });
      expect(types(messages)).toEqual(['ai', 'tool']);
      expect(imageResolver).not.toHaveBeenCalled();
    });

    it('injects the images of a marked call that were left inline', async () => {
      const imageResolver: PromptImageResolver = jest.fn(async () => ({
        base64: 'AAA',
        mimeType: 'image/png',
      }));
      const image: ToolResult = {
        tool_result_id: 'i1',
        type: ToolResultType.image,
        data: { attachment_id: 'ok', mime_type: 'image/png', name: 'pic', description: '' },
      };
      const keepImages: ToolCallResultTransformer = async (toolCall) =>
        toolCall.results.map((result) =>
          result.type === ToolResultType.image
            ? result
            : {
                tool_result_id: result.tool_result_id,
                type: ToolResultType.fileReference,
                data: { filepath: `/f/${result.tool_result_id}`, comment: 'stored' },
              }
        );
      const messages = await current(
        [call('c1', { results: [other('c1'), image] })],
        rendered('c1'),
        {
          imageResolver,
          substitution: {
            marks: new Set([toolCallKey({ round_id: 'r', tool_call_id: 'c1' })]),
            substitute: keepImages,
          },
        }
      );
      expect(types(messages)).toEqual(['ai', 'tool', 'human']);
      expect(imageResolver).toHaveBeenCalledWith({ attachmentId: 'ok' });
    });
  });
});

describe('injected context', () => {
  const note = createInjectedContextStep({ hook_id: 'memory', text: 'remember <this>' });

  it('renders as a user message wrapping the escaped text with its source', async () => {
    const [message] = await renderHistorySteps({ steps: [note] });

    expect(message.getType()).toBe('human');
    expect(message.name).toBe('injected_context');
    expect(message.content).toContain('<injected_context');
    expect(message.content).not.toContain('memory');
    expect(message.content).toContain('remember &lt;this&gt;');
  });

  it('renders in both phases of the current run, identically to history', async () => {
    const [history] = await renderHistorySteps({ steps: [note] });
    const [research] = await current([note], {});
    const [answer] = await current([note], {}, { phase: 'answer' });

    expect(research.toDict()).toEqual(history.toDict());
    expect(answer.toDict()).toEqual(history.toDict());
  });
});

describe('dynamic tool calls', () => {
  const dynamicCall = (id: string, overrides: Partial<ToolCallStep> = {}) =>
    call(id, {
      tool_id: 'skill.tool',
      params: { q: id },
      invocation: ToolCallInvocation.dynamic,
      ...overrides,
    });

  it('renders a history step as the execute_dynamic_tool call the model made', async () => {
    const steps: ConversationRoundStep[] = [
      dynamicCall('a', { tool_call_group_id: 'g', intent: 'Looking up a' }),
      call('b', { tool_call_group_id: 'g' }),
    ];
    const [ai, toolA] = (await renderHistorySteps({ steps })) as [AIMessage, ToolMessage];

    expect(ai.tool_calls).toEqual([
      {
        id: 'a',
        name: internalTools.executeDynamicTool,
        args: { _intent: 'Looking up a', tool_id: 'skill.tool', params: { q: 'a' } },
        type: 'tool_call',
      },
      { id: 'b', name: 'my_tool', args: { q: 'b' }, type: 'tool_call' },
    ]);
    expect(toolA.tool_call_id).toBe('a');
  });

  it('renders a current-run step the same way, using the render state name', async () => {
    const steps: ConversationRoundStep[] = [dynamicCall('a')];
    const renderState = rendered('a', { toolName: internalTools.executeDynamicTool });

    const [ai] = (await current(steps, renderState)) as [AIMessage];
    const [history] = (await renderHistorySteps({ steps })) as [AIMessage];

    expect(ai.tool_calls).toEqual([
      {
        id: 'a',
        name: internalTools.executeDynamicTool,
        args: { tool_id: 'skill.tool', params: { q: 'a' } },
        type: 'tool_call',
      },
    ]);
    expect(ai.tool_calls).toEqual(history.tool_calls);
  });
});
