/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isToolCallStep, type ConversationRound, type ToolResult } from '@kbn/agent-builder-common';

const PARAM_STRING_CAP = 8_000;
const RESULT_EXCERPT_CAP = 400;
const MESSAGE_CAP = 8_000;
const FILE_PARAM_KEYS = new Set([
  'content',
  'contents',
  'file_text',
  'file_content',
  'data',
  'body',
  'new_str',
  'old_str',
  'text',
]);
const SANDBOX_TOOL = /sandbox|view_file|str_replace|write_file/i;
/** Head and tail sent to the brief model when the structural transcript is still huge. */
const BRIEF_INPUT_CAP = 400_000;

export interface CompactableConversation {
  id: string;
  title?: string;
  rounds: Array<Pick<ConversationRound, 'input' | 'response' | 'steps'> & { id?: string }>;
}

/** The conversation reduced to the one round a learning run should read. */
export const investigationRoundTranscriptSource = (
  conversation: CompactableConversation,
  roundId: string
): CompactableConversation | undefined => {
  const round = conversation.rounds.find((item) => item.id === roundId);
  if (!round) {
    return undefined;
  }
  return { id: conversation.id, title: conversation.title, rounds: [round] };
};

const clip = (value: string, max: number): string =>
  value.length <= max ? value : `${value.slice(0, max)}… [${value.length} chars]`;

const shortenValue = (value: unknown, toolId: string, key?: string, depth = 0): unknown => {
  if (typeof value === 'string') {
    const dropFile =
      value.length > 500 &&
      ((key !== undefined && FILE_PARAM_KEYS.has(key)) || SANDBOX_TOOL.test(toolId));
    return dropFile ? `[omitted ${value.length} chars]` : clip(value, PARAM_STRING_CAP);
  }
  if (Array.isArray(value)) {
    const items = value.slice(0, 20).map((item) => shortenValue(item, toolId, key, depth + 1));
    if (value.length > 20) {
      items.push(`… ${value.length - 20} more`);
    }
    return items;
  }
  if (value && typeof value === 'object' && depth < 4) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([childKey, child]) => [
        childKey,
        shortenValue(child, toolId, childKey, depth + 1),
      ])
    );
  }
  return value;
};

const excerptResult = (result: ToolResult): string => {
  const data = result.data as {
    message?: unknown;
    esql?: unknown;
    query?: unknown;
    values?: unknown[];
  };
  if (result.type === 'error' && typeof data?.message === 'string') {
    return clip(data.message, RESULT_EXCERPT_CAP);
  }
  if (result.type === 'query' && typeof data?.esql === 'string') {
    return clip(data.esql, RESULT_EXCERPT_CAP);
  }
  if (result.type === 'esql_results' && typeof data?.query === 'string') {
    const rows = Array.isArray(data.values) ? data.values.length : 0;
    return clip(`${data.query} (${rows} rows)`, RESULT_EXCERPT_CAP);
  }
  try {
    return clip(JSON.stringify(data), RESULT_EXCERPT_CAP);
  } catch {
    return result.type;
  }
};

/**
 * Drops duplicated tool payloads and sandbox file bodies, and keeps the request,
 * the queries, a short result excerpt, and the final answer.
 */
export const compactInvestigationTranscript = (conversation: CompactableConversation): string => {
  const lines: string[] = [`# Investigation ${conversation.id}`];
  if (conversation.title) {
    lines.push(`Title: ${clip(conversation.title, MESSAGE_CAP)}`);
  }
  if (conversation.rounds.length === 0) {
    lines.push('This investigation has no conversation rounds.');
    return lines.join('\n');
  }

  const seenTools = new Set<string>();
  conversation.rounds.forEach((round, index) => {
    lines.push('', `## Round ${index + 1}`);
    lines.push(`User: ${clip(round.input.message ?? '', MESSAGE_CAP)}`);
    for (const step of round.steps) {
      if (!isToolCallStep(step)) {
        continue;
      }
      const params = shortenValue(step.params, step.tool_id);
      const signature = `${step.tool_id}:${JSON.stringify(params)}`;
      if (seenTools.has(signature)) {
        lines.push(`Tool ${step.tool_id} (repeated)`);
        continue;
      }
      seenTools.add(signature);
      lines.push(`Tool ${step.tool_id}`);
      lines.push(`params: ${JSON.stringify(params)}`);
      const excerpt = step.results
        .slice(0, 3)
        .map((result) => excerptResult(result))
        .filter((text) => text.length > 0)
        .join(' | ');
      if (excerpt) {
        lines.push(`result: ${excerpt}`);
      }
    }
    const answer = round.response?.message ?? '';
    if (answer) {
      lines.push(`Assistant: ${clip(answer, MESSAGE_CAP)}`);
    }
  });
  return lines.join('\n');
};

const clipForBrief = (text: string): string => {
  if (text.length <= BRIEF_INPUT_CAP) {
    return text;
  }
  const half = Math.floor(BRIEF_INPUT_CAP / 2);
  return `${text.slice(0, half)}\n\n[omitted ${
    text.length - BRIEF_INPUT_CAP
  } characters]\n\n${text.slice(text.length - half)}`;
};

/**
 * Returns the structural transcript when it fits, otherwise one brief from `writeBrief`.
 */
export const prepareInvestigationTranscript = async ({
  conversation,
  budget,
  writeBrief,
}: {
  conversation: CompactableConversation;
  budget: number;
  writeBrief: (structuralTranscript: string) => Promise<string>;
}): Promise<{ transcript: string; compacted: boolean }> => {
  const structural = compactInvestigationTranscript(conversation);
  if (structural.length <= budget) {
    return { transcript: structural, compacted: false };
  }
  const brief = (await writeBrief(clipForBrief(structural))).trim();
  if (!brief) {
    throw new Error('Detections learning transcript brief was empty');
  }
  return {
    transcript: brief.length <= budget ? brief : brief.slice(0, budget),
    compacted: true,
  };
};
