/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { get } from 'lodash';
import type { NormalisedGroup } from './types';

/**
 * A record of one of the importer-written indices (Google ADK, Claude Desktop, Codex): the source's
 * own document, read as it is. Each reader below keeps its own idea of what the fields mean.
 */
export interface SourceDocument {
  readonly id?: string;
  readonly index?: string;
  readonly source: Record<string, unknown>;
}

const str = (doc: SourceDocument, path: string): string | undefined => {
  const value = get(doc.source, path);
  const single = Array.isArray(value) ? value[0] : value;
  return typeof single === 'string' && single !== '' ? single : undefined;
};

const isMock = (docs: readonly SourceDocument[]): boolean =>
  docs.some((doc) => (get(doc.source, 'tags') as string[] | undefined)?.includes('poc-mock'));

const sessionDoc = (docs: readonly SourceDocument[]): SourceDocument | undefined =>
  docs.find((doc) => str(doc, 'event.action') === 'session');

const toolCalls = (docs: readonly SourceDocument[]) =>
  docs.filter((doc) => str(doc, 'event.action') === 'tool_call');

/** The distinct tool calls the records name, by call ID. A native completion and a model call for one tool are separate records, so the call ID is the unit. */
const observedTools = (docs: readonly SourceDocument[]) => {
  const calls = new Map<string, string>();
  toolCalls(docs).forEach((doc, index) => {
    const name = str(doc, 'tool.name');
    if (name) calls.set(str(doc, 'tool.call.id') ?? `no-id-${index}`, name);
  });
  return { count: calls.size, names: [...new Set(calls.values())] };
};

const promptFacts = (docs: readonly SourceDocument[]) => {
  const prompts = get(sessionDoc(docs)?.source ?? {}, 'content.prompts') as
    | Array<{ text?: string }>
    | undefined;
  return prompts && prompts.length > 0
    ? { count: prompts.length, first: prompts.find(({ text }) => !!text)?.text }
    : undefined;
};

const times = (docs: readonly SourceDocument[]) => {
  const session = sessionDoc(docs);
  const stamps = docs
    .map((doc) => str(doc, '@timestamp'))
    .filter((v): v is string => !!v)
    .sort();
  return {
    start: (session && str(session, 'session.start')) ?? stamps[0],
    end: (session && str(session, 'session.last_seen')) ?? stamps[stamps.length - 1],
  };
};

const root = (docs: readonly SourceDocument[]) => {
  const first = sessionDoc(docs) ?? docs[0];
  return first?.id && first.index ? { index: first.index, id: first.id } : undefined;
};

/**
 * Google ADK: one agent run per session. The requester is the Google account that called the run,
 * which the application verified, so the caller is authenticated. The runtime service account is a
 * different actor, and the run's own agent ID is the hash the importer makes of the project and service.
 */
export const normaliseGoogleAdkRun = (
  docs: readonly SourceDocument[]
): NormalisedGroup | undefined => {
  const first = docs[0];
  const nativeId = first && str(first, 'session.id');
  const { start, end } = times(docs);
  if (!nativeId || !start) return undefined;
  const requester = str(first, 'google_adk.requester.email') ?? str(first, 'user.name');
  const prompts = promptFacts(docs);
  const tools = observedTools(docs);
  const tenantId = str(first, 'google_adk.project_id');
  const runtimeAccount = str(first, 'google_adk.runtime.email');
  const deployment = sessionDoc(docs) ?? first;
  const service = str(deployment, 'google_adk.service_name');
  const hostedService =
    service &&
    str(deployment, 'google_adk.runtime.provenance') === 'cloud_run_metadata_service_identity'
      ? service
      : undefined;
  const model = str(first, 'model');
  return {
    source: 'google_adk',
    kind: 'agent_run',
    toolName: 'google_adk',
    nativeId,
    rootRef: root(docs),
    facts: {
      start,
      ...(end && { end }),
      ...(requester && { requesterEmail: requester }),
      // Only a requester the application verified is an authenticated one.
      ...(requester &&
        get(first.source, 'google_adk.requester.authenticated') === true && {
          requesterAuthenticated: true,
        }),
      ...(runtimeAccount && { runtimeAccount }),
      ...(hostedService && { hostedService }),
      ...(tenantId && { tenantId }),
      ...(str(first, 'agent.id') && { agentId: str(first, 'agent.id') }),
      ...(prompts && {
        prompts: prompts.count,
        ...(prompts.first && { firstPrompt: prompts.first }),
      }),
      toolCalls: tools.count,
      ...(tools.names.length > 0 && { toolNames: tools.names }),
      ...(model && { models: [model] }),
      ...(isMock(docs) && { mock: true }),
    },
  };
};

/**
 * Claude Desktop's MCP bridge: one connection per session. The bridge observes the MCP boundary, not
 * the chat, so it has no prompt and no requester, and neither is written. The only account it knows
 * is the local OS account of the machine.
 */
export const normaliseClaudeDesktopConnection = (
  docs: readonly SourceDocument[]
): NormalisedGroup | undefined => {
  const first = docs[0];
  const nativeId = first && str(first, 'session.id');
  const { start, end } = times(docs);
  if (!nativeId || !start) return undefined;
  const tools = observedTools(docs);
  const local = str(first, 'owner.name');
  return {
    source: 'claude_desktop',
    kind: 'mcp_connection',
    toolName: 'claude_desktop',
    nativeId,
    rootRef: root(docs),
    facts: {
      start,
      ...(end && { end }),
      ...(str(first, 'agent.id') && { agentId: str(first, 'agent.id') }),
      ...(local && { localAccount: local }),
      toolCalls: tools.count,
      ...(tools.names.length > 0 && { toolNames: tools.names }),
      ...(isMock(docs) && { mock: true }),
    },
  };
};

/**
 * Codex: one local session (a rollout thread). It has no requester. The creator of the session is a
 * different actor and never stands in for one. Prompts exist only where content capture is on.
 */
export const normaliseCodexSession = (
  docs: readonly SourceDocument[]
): NormalisedGroup | undefined => {
  const first = docs[0];
  const nativeId = first && str(first, 'session.id');
  const { start, end } = times(docs);
  if (!nativeId || !start) return undefined;
  const prompts = promptFacts(docs);
  const tools = observedTools(docs);
  const local = str(first, 'owner.name');
  const creator = str(first, 'creator.id');
  const model = str(first, 'model');
  return {
    source: 'codex',
    kind: 'conversation',
    toolName: 'codex',
    nativeId,
    rootRef: root(docs),
    facts: {
      start,
      ...(end && { end }),
      ...(str(first, 'agent.id') && { agentId: str(first, 'agent.id') }),
      ...(local && { localAccount: local }),
      ...(creator && { creator }),
      ...(prompts && {
        prompts: prompts.count,
        ...(prompts.first && { firstPrompt: prompts.first }),
      }),
      toolCalls: tools.count,
      ...(tools.names.length > 0 && { toolNames: tools.names }),
      ...(model && { models: [model] }),
      ...(isMock(docs) && { mock: true }),
    },
  };
};

/**
 * Agent Builder's traces: spans of one invocation share a trace. The group is a conversation when the
 * trace carries a conversation ID and an agent run otherwise. The requester is on the CHAIN span only,
 * and only when tracing is set to include the user. A default trace has a hash, which is not an account.
 * The tools are the tool spans that ran. A tool the agent is configured with and never ran is not here.
 */
export const normaliseAgentBuilderTrace = (
  docs: readonly SourceDocument[]
): NormalisedGroup | undefined => {
  const attr = (doc: SourceDocument, key: string): string | undefined => {
    const value = get(doc.source, ['attributes', key]) as unknown;
    return typeof value === 'string' && value !== '' ? value : undefined;
  };
  const num = (doc: SourceDocument, key: string): number | undefined => {
    const value = get(doc.source, ['attributes', key]) as unknown;
    return typeof value === 'number' ? value : undefined;
  };
  const kindOf = (doc: SourceDocument) => attr(doc, 'elastic.inference.span.kind');
  const stamps = docs
    .map((doc) => str(doc, '@timestamp'))
    .filter((v): v is string => !!v)
    .sort();
  const chain = docs.find((doc) => kindOf(doc) === 'CHAIN');
  const agent = docs.find((doc) => kindOf(doc) === 'AGENT') ?? chain;
  const conversationId = docs.map((doc) => attr(doc, 'gen_ai.conversation.id')).find(Boolean);
  const traceId = docs.map((doc) => str(doc, 'trace_id')).find(Boolean);
  const nativeId = conversationId ?? traceId;
  if (!nativeId || stamps.length === 0 || !agent) return undefined;
  const llm = docs.filter((doc) => kindOf(doc) === 'LLM');
  const toolSpans = docs.filter((doc) => kindOf(doc) === 'TOOL');
  const models = [...new Set(llm.flatMap((doc) => attr(doc, 'gen_ai.request.model') ?? []))];
  const requester = chain && attr(chain, 'user.name');
  const agentId = attr(agent, 'gen_ai.agent.id');
  const promptText = llm
    .map((doc) => attr(doc, 'gen_ai.input.messages'))
    .find((text) => !!text && text !== '[]');
  const firstPrompt = promptText ? extractFirstUserText(promptText) : undefined;
  const toolNames = [...new Set(toolSpans.flatMap((doc) => attr(doc, 'gen_ai.tool.name') ?? []))];
  return {
    source: 'agent_builder',
    kind: conversationId ? 'conversation' : 'agent_run',
    toolName: 'agent_builder',
    nativeId,
    ...(chain?.id && chain.index && { rootRef: { index: chain.index, id: chain.id } }),
    facts: {
      start: stamps[0],
      end: stamps[stamps.length - 1],
      // Agent Builder authenticates the Kibana user who asked, and the trace records the name when asked to.
      // The trace records the Kibana user's name, which is an email only when the user's name is one. A bare username is the
      // recorded account and is not put where an email goes.
      ...(requester?.includes('@') && { requesterEmail: requester, requesterAuthenticated: true }),
      ...(requester && !requester.includes('@') && { localAccount: requester }),
      ...(agentId && { agentId }),
      ...(firstPrompt && { firstPrompt }),
      toolCalls: toolSpans.length,
      ...(toolNames.length > 0 && { toolNames }),
      ...(llm.length > 0 && {
        requests: llm.length,
        ...(models.length > 0 && { models }),
        inputTokens: llm.reduce(
          (sum, doc) => sum + (num(doc, 'gen_ai.usage.input_tokens') ?? 0),
          0
        ),
        outputTokens: llm.reduce(
          (sum, doc) => sum + (num(doc, 'gen_ai.usage.output_tokens') ?? 0),
          0
        ),
      }),
      ...(isMock(docs) && { mock: true }),
    },
  };
};

/** The first user message of a `gen_ai.input.messages` JSON string. Absent when it isn't text. */
const extractFirstUserText = (messages: string): string | undefined => {
  try {
    const parsed = JSON.parse(messages) as Array<{
      role?: string;
      parts?: Array<{ content?: string }>;
    }>;
    return parsed.find(({ role }) => role === 'user')?.parts?.find(({ content }) => !!content)
      ?.content;
  } catch {
    return undefined;
  }
};

const CHATGPT_DETAILS = 'openai_chatgpt_enterprise.custom_agents_log';

/** The field a ChatGPT Enterprise run's events share: the run's ID. */
export const CHATGPT_RUN_ID_FIELD = `${CHATGPT_DETAILS}.event_details.run_id`;

/**
 * ChatGPT Enterprise's compliance log for custom agents (the `openai_chatgpt_enterprise` integration's
 * `custom_agents_log` stream): one event per step, all sharing a run ID. A run is an agent run. The workspace account
 * that started it is the requester, and the log records connector calls with a call ID, which are the tools. The first
 * prompt is read only where the run-created event carries the message, as the package's sample does. Nothing here is
 * a machine, a model or a token count, so none is written.
 */
export const normaliseChatGptEnterpriseRun = (
  docs: readonly SourceDocument[]
): NormalisedGroup | undefined => {
  const first = docs[0];
  const nativeId = first && str(first, CHATGPT_RUN_ID_FIELD);
  const stamps = docs
    .map((doc) => str(doc, '@timestamp'))
    .filter((v): v is string => !!v)
    .sort();
  if (!nativeId || stamps.length === 0) return undefined;
  const created = docs.find((doc) => str(doc, 'event.action') === 'agent_run_created');
  const requester = docs.map((doc) => str(doc, 'user.email')).find(Boolean);
  const calls = new Map<string, string>();
  docs.forEach((doc, index) => {
    const name = str(doc, 'gen_ai.tool.name');
    if (name && str(doc, 'event.action')?.startsWith('connector_call')) {
      calls.set(str(doc, 'gen_ai.tool.call.id') ?? `no-id-${index}`, name);
    }
  });
  const messages = get(created?.source ?? {}, 'gen_ai.input.messages') as
    | Array<{ role?: string; parts?: Array<{ content?: string }> }>
    | undefined;
  const firstPrompt = messages
    ?.find(({ role }) => role === 'user')
    ?.parts?.find(({ content }) => !!content)?.content;
  const agentId = docs.map((doc) => str(doc, 'gen_ai.agent.id')).find(Boolean);
  const tenantId = docs.map((doc) => str(doc, 'organization.id')).find(Boolean);
  const rootDoc = created ?? first;
  return {
    source: 'chatgpt_enterprise',
    kind: 'agent_run',
    toolName: 'chatgpt_enterprise',
    nativeId,
    ...(rootDoc.id && rootDoc.index && { rootRef: { index: rootDoc.index, id: rootDoc.id } }),
    facts: {
      start: stamps[0],
      end: stamps[stamps.length - 1],
      ...(requester && { requesterEmail: requester }),
      // The compliance log names the workspace member who acted. That is the workspace's own login, which is
      // authenticated, so a user actor is an authenticated requester and an agent actor is not.
      ...(requester &&
        docs.some((doc) => str(doc, `${CHATGPT_DETAILS}.actor.type`) === 'ACCOUNT_USER') && {
          requesterAuthenticated: true,
        }),
      ...(agentId && { agentId }),
      ...(tenantId && { tenantId }),
      ...(firstPrompt && { prompts: 1, firstPrompt }),
      toolCalls: calls.size,
      ...(calls.size > 0 && { toolNames: [...new Set(calls.values())] }),
      ...(isMock(docs) && { mock: true }),
    },
  };
};
