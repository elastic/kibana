/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/api';
import { createToolCallMessage, type LlmProxy, type LLMMessage } from '@kbn/ftr-llm-proxy';
import type { ToolingLog } from '@kbn/tooling-log';

/** The chat completion request body the proxy hands to an interceptor. */
type ProxyRequestBody = Parameters<Parameters<LlmProxy['intercept']>[0]['when']>[0];
type ToolChoice = ProxyRequestBody['tool_choice'];
type Tools = ProxyRequestBody['tools'];

/** The forced tool call an Agent Builder agent makes for its structured answer. */
const STRUCTURED_ANSWER_TOOL = 'structured_answer';
/**
 * The arguments of the `structured_answer` call, sent as given. Agent Builder expects the answer
 * under `response` only when the output schema has no root type, so each worker's fixture builds
 * the shape its schema needs.
 */
type StructuredAnswerArgs = Record<string, unknown>;
/**
 * Returns the `structured_answer` arguments for an output schema with these top-level properties,
 * or undefined when the test has no answer for it. A review can run several agents, and each one
 * asks for its own schema.
 */
export type StructuredAnswerPicker = (
  schemaProperties: readonly string[]
) => StructuredAnswerArgs | undefined;
/**
 * Replies to the model calls a workflow step makes without an agent: forced tool calls by tool
 * name, and plain text by prompt. Undefined falls back to the agent replies.
 */
export interface StepScript {
  toolArgs?: (toolName: string) => StructuredAnswerArgs | undefined;
  text?: (prompt: string) => string | undefined;
}
/** Replies to the other forced calls of a review: the conversation title and the summary. */
const FIXED_TOOL_ARGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  set_title: { title: 'Scripted review' },
  investigation_summary: { summary: 'The review made a proposal.' },
};
/**
 * Interceptors kept registered at once. Agent Builder asks for a conversation title at the same
 * time as the agent's first model call, so one interceptor would leave one of them unanswered.
 */
const CONCURRENT_REQUESTS = 3;

const forcedToolName = (toolChoice: ToolChoice): string | undefined =>
  typeof toolChoice === 'object' && toolChoice !== null && 'function' in toolChoice
    ? toolChoice.function.name
    : undefined;

/** The top-level properties of the `structured_answer` tool's parameters. */
const structuredAnswerSchemaProperties = (tools: Tools): string[] => {
  const parameters = tools?.find(({ function: { name } }) => name === STRUCTURED_ANSWER_TOOL)
    ?.function.parameters;
  const properties =
    typeof parameters === 'object' && parameters !== null && 'properties' in parameters
      ? parameters.properties
      : undefined;
  return typeof properties === 'object' && properties !== null ? Object.keys(properties) : [];
};

/** The forced call and its arguments. The arguments are undefined when the model has no reply. */
const forcedCall = (
  { tool_choice: toolChoice, tools }: ProxyRequestBody,
  pickStructuredAnswer: StructuredAnswerPicker,
  script: StepScript
): { toolName: string; args: Readonly<Record<string, unknown>> | undefined } | undefined => {
  const toolName = forcedToolName(toolChoice);
  if (!toolName) {
    return undefined;
  }
  return {
    toolName,
    args:
      toolName === STRUCTURED_ANSWER_TOOL
        ? pickStructuredAnswer(structuredAnswerSchemaProperties(tools))
        : (FIXED_TOOL_ARGS[toolName] ?? script.toolArgs?.(toolName)),
  };
};

const promptText = ({ messages }: ProxyRequestBody): string =>
  messages
    .map(({ content }) =>
      typeof content === 'string'
        ? content
        : (content ?? []).map((part) => ('text' in part ? part.text : '')).join('')
    )
    .join('\n');

/**
 * A plain text reply ends the agent's research phase, so the agent goes straight to its
 * structured answer. A forced call the model has no reply for also gets text.
 */
const reply = (
  body: ProxyRequestBody,
  pickStructuredAnswer: StructuredAnswerPicker,
  script: StepScript
): LLMMessage => {
  const forced = forcedCall(body, pickStructuredAnswer, script);
  if (forced?.args) {
    return createToolCallMessage(forced.toolName, forced.args);
  }
  return (!forced && script.text?.(promptText(body))) || 'The investigation is complete.';
};

export interface ScriptedModel {
  /** Tool names of the forced calls the model answered with a tool call, in order. */
  answeredToolCalls: string[];
  /** Tool names of the forced calls the model had no reply for. A test expects none. */
  unansweredToolCalls: string[];
  /** Requests the proxy answered with an error because no interceptor was free. */
  unmatchedRequestCount: () => number;
  stop: () => void;
}

/**
 * Answers every request to the LLM proxy until stopped, with what `pickStructuredAnswer` returns
 * as each agent's answer.
 */
export const startScriptedModel = ({
  proxy,
  log,
  pickStructuredAnswer,
  script = {},
}: {
  proxy: LlmProxy;
  log: ToolingLog;
  pickStructuredAnswer: StructuredAnswerPicker;
  script?: StepScript;
}): ScriptedModel => {
  let stopped = false;
  const answeredToolCalls: string[] = [];
  const unansweredToolCalls: string[] = [];
  proxy.clear();

  // A proxy interceptor answers one request, and the wait for it ends after 30 seconds. An
  // interceptor whose wait has ended stays registered and would take a request without answering
  // it, so each one stops matching once its wait is over.
  const answerNextRequest = async (): Promise<void> => {
    let waiting = true;
    try {
      await proxy
        .intercept({
          name: 'scripted-model',
          // The proxy calls `responseMock` twice per request but `when` once, so the calls are
          // recorded here.
          when: (body) => {
            if (!waiting || stopped) {
              return false;
            }
            const forced = forcedCall(body, pickStructuredAnswer, script);
            if (forced) {
              (forced.args ? answeredToolCalls : unansweredToolCalls).push(forced.toolName);
            }
            return true;
          },
          responseMock: (body) => reply(body, pickStructuredAnswer, script),
        })
        .completeAfterIntercept();
    } catch (err) {
      log.debug(`Scripted model: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      waiting = false;
    }
  };

  for (let i = 0; i < CONCURRENT_REQUESTS; i++) {
    void (async () => {
      while (!stopped) {
        await answerNextRequest();
      }
    })();
  }

  return {
    answeredToolCalls,
    unansweredToolCalls,
    unmatchedRequestCount: () =>
      proxy.interceptedRequests.filter(({ matchingInterceptorName }) => !matchingInterceptorName)
        .length,
    stop: () => {
      stopped = true;
      proxy.clear();
    },
  };
};

const UNANSWERED_MESSAGE =
  'The review forced tool calls the scripted model has no reply for. Add a reply to FIXED_TOOL_ARGS in fixtures/review_harness/scripted_model.ts.';
const UNMATCHED_MESSAGE =
  'Model calls arrived while every scripted model interceptor was busy. Raise CONCURRENT_REQUESTS in fixtures/review_harness/scripted_model.ts.';

export interface ScriptedReview {
  /** Starts the scripted model once the space points at the proxy, and returns what stops it. */
  start: (pickStructuredAnswer: StructuredAnswerPicker, script?: StepScript) => () => void;
  /** The started model. Throws before `start`. */
  model: () => ScriptedModel;
  /** Fails a wait as soon as a forced tool call goes unanswered, since that fails the review. */
  onPoll: () => void;
  /** Checks, before the review status, that every model call got the answer the test scripted. */
  verifyModelCalls: () => void;
}

/** Tracks the scripted model of one review case and the checks only a scripted model allows. */
export const scriptedReview = ({
  proxy,
  log,
}: {
  proxy: LlmProxy;
  log: ToolingLog;
}): ScriptedReview => {
  let started: ScriptedModel | undefined;
  const model = (): ScriptedModel => {
    if (!started) {
      throw new Error('The scripted model has not started');
    }
    return started;
  };
  return {
    start: (pickStructuredAnswer, script) => {
      started = startScriptedModel({ proxy, log, pickStructuredAnswer, script });
      return () => started?.stop();
    },
    model,
    onPoll: () => {
      expect(model().unansweredToolCalls, UNANSWERED_MESSAGE).toStrictEqual([]);
    },
    verifyModelCalls: () => {
      expect(model().unansweredToolCalls, UNANSWERED_MESSAGE).toStrictEqual([]);
      expect(model().unmatchedRequestCount(), UNMATCHED_MESSAGE).toBe(0);
    },
  };
};
