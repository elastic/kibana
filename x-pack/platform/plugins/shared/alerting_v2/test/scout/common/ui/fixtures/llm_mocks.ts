/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeRegExp, findLast, findLastIndex } from 'lodash';
import type { LlmProxy, LLMMessage } from '@kbn/ftr-llm-proxy';
import { createToolCallMessage } from '@kbn/ftr-llm-proxy';

const TITLE_GENERATION_PROMPT = 'You are a title-generation utility';

type ProxyMessages = Array<{ role: string; content?: unknown }>;

/** Whether the model request is the conversation title generation, not the agent's own turn. */
export const isTitleGenerationRequest = (messages: ProxyMessages) =>
  String(messages.find((m) => m.role === 'system')?.content ?? '').includes(
    TITLE_GENERATION_PROMPT
  );

/**
 * Whether the model request answers tool results. When a tool call changes attachments, Agent
 * Builder follows its results with a user message describing the changes.
 */
const isToolResultRequest = (messages: ProxyMessages) => {
  const lastToolIndex = findLastIndex(messages, ({ role }) => role === 'tool');
  return (
    lastToolIndex !== -1 && messages.slice(lastToolIndex + 1).every(({ role }) => role === 'user')
  );
};

const interceptToolResult = (
  proxy: LlmProxy,
  name: string,
  responseMock: (messages: ProxyMessages) => LLMMessage,
  when: (messages: ProxyMessages) => boolean = () => true
) => {
  void proxy
    .intercept({
      name,
      when: ({ messages }) =>
        !isTitleGenerationRequest(messages) && isToolResultRequest(messages) && when(messages),
      responseMock: ({ messages }) => responseMock(messages),
    })
    .completeAfterIntercept();
};

/**
 * Whether the request carries the dynamic tool's definition: in the `load_skill` result that
 * unlocked it, or after the attachment event that made it available. Tool results are
 * JSON-encoded, so quotes may be escaped.
 */
const describesDynamicTool = (messages: ProxyMessages, toolId: string) => {
  const definition = new RegExp(`\\\\?"tool_id\\\\?"\\s*:\\s*\\\\?"${escapeRegExp(toolId)}\\\\?"`);
  return messages.some(({ content }) =>
    definition.test(typeof content === 'string' ? content : JSON.stringify(content ?? ''))
  );
};

/** LLM-facing tool name: Agent Builder replaces `.` with `_` in tool ids. */
export const toLlmToolName = (toolId: string) => toolId.replaceAll('.', '_');

const EXECUTE_DYNAMIC_TOOL = 'execute_dynamic_tool';

/**
 * A call to a dynamic tool, which the model reaches through `execute_dynamic_tool`. The tools a
 * skill unlocks and the tools bound to an attachment are dynamic: their definitions arrive in the
 * conversation rather than in the tool list, and `tool_id` is the tool's id as the definition
 * gives it, not its LLM-facing name.
 */
export const createDynamicToolCallMessage = (toolId: string, params: Record<string, unknown>) =>
  createToolCallMessage(EXECUTE_DYNAMIC_TOOL, { tool_id: toolId, params });

export const mockTitleGeneration = (proxy: LlmProxy, title: string) => {
  void proxy
    .intercept({
      name: 'set_title',
      when: ({ messages }) => isTitleGenerationRequest(messages),
      responseMock: createToolCallMessage('set_title', { title }),
    })
    .completeAfterIntercept();
};

/** Answers the user's message with a plain text reply, so a spec that only opens a chat can finish the round. */
export const mockAgentAnswer = (proxy: LlmProxy, answer: string) => {
  void proxy.interceptors.userMessage({
    name: 'agent:answer',
    when: ({ messages }) => !isTitleGenerationRequest(messages),
    response: answer,
  });
};

/**
 * Answers the user's message by loading an Agent Builder skill, which unlocks its inline tools as
 * dynamic tools (see `mockDynamicToolResultCall`).
 */
export const mockLoadSkill = (proxy: LlmProxy, skill: string) => {
  void proxy.interceptors.userMessage({
    name: `agent:load_skill:${skill}`,
    when: ({ messages }) => !isTitleGenerationRequest(messages),
    response: createToolCallMessage('load_skill', { skill }),
  });
};

/** Answers the next tool result with a native tool call. */
export const mockToolResultCall = (
  proxy: LlmProxy,
  interceptorName: string,
  toolName: string,
  toolArg: Record<string, unknown>
) => {
  interceptToolResult(proxy, interceptorName, () => createToolCallMessage(toolName, toolArg));
};

/**
 * Answers the next tool result with a dynamic tool call, as to a tool a loaded skill unlocked, once
 * the model has been given the tool's definition: a call scripted before that would pass with the
 * tool registered but undescribed.
 */
export const mockDynamicToolResultCall = (
  proxy: LlmProxy,
  interceptorName: string,
  toolId: string,
  params: Record<string, unknown>
) => {
  interceptToolResult(
    proxy,
    interceptorName,
    () => createDynamicToolCallMessage(toolId, params),
    (messages) => describesDynamicTool(messages, toolId)
  );
};

const ATTACHED_ID_PATTERN = /\\?"attachment_id\\?"\s*:\s*\\?"([^"\\]+)/;

/**
 * Answers the next tool result with a dynamic tool call that edits the attachment an `attach_*`
 * tool just returned. The attachment id is generated by the server, so it is read from
 * `data.attachment_id` on that tool result and passed as `attachmentIdArg`.
 */
export const mockDynamicToolResultCallOnAttachment = (
  proxy: LlmProxy,
  interceptorName: string,
  toolId: string,
  attachmentIdArg: string,
  params: Record<string, unknown>
) => {
  interceptToolResult(
    proxy,
    interceptorName,
    (messages) => {
      const toolResult = String(findLast(messages, ({ role }) => role === 'tool')?.content ?? '');
      const [, attachmentId] = toolResult.match(ATTACHED_ID_PATTERN) ?? [];
      return createDynamicToolCallMessage(toolId, { ...params, [attachmentIdArg]: attachmentId });
    },
    (messages) => describesDynamicTool(messages, toolId)
  );
};

/**
 * Ends the round with `answer` followed by a `<render_attachment>` tag for `version`. The
 * attachment id is generated by the server, so it is read from `data.<attachmentKey>.id` on the
 * preceding tool result. Without an id the answer is sent without the tag, so the spec fails on
 * the missing card.
 */
export const mockFinalAnswerRenderingAttachment = (
  proxy: LlmProxy,
  answer: string,
  attachmentKey: string,
  version = 1
) => {
  const attachmentIdPattern = new RegExp(
    `\\\\?"${attachmentKey}\\\\?"\\s*:\\s*\\{\\s*\\\\?"id\\\\?"\\s*:\\s*\\\\?"([^"\\\\]+)`
  );
  interceptToolResult(proxy, `agent:final_answer:${attachmentKey}`, (messages) => {
    const toolResult = String(findLast(messages, ({ role }) => role === 'tool')?.content ?? '');
    const [, attachmentId] = toolResult.match(attachmentIdPattern) ?? [];
    return attachmentId
      ? `${answer}\n\n<render_attachment id="${attachmentId}" version="${version}" />`
      : answer;
  });
};
