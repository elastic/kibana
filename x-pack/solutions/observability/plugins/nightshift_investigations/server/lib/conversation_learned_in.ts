/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../common';
import { LEARNED_IN_DEFAULT_LABELS, type LearnedIn } from '../../common/learned_in';

/**
 * An agent conversation as Learned in. Investigations are the conversations of the investigation
 * agent (every investigation, from an alert, Slack or a person, runs on it); every other
 * conversation, the assistant's included (Give context, Help me update, Onboard your team, Help
 * me find owners), is a chat a person steers.
 */
export const conversationLearnedIn = ({
  agentId,
  conversationId,
  title,
  now = new Date(),
}: {
  agentId: string | undefined;
  conversationId: string;
  title?: string;
  now?: Date;
}): LearnedIn => {
  const kind = agentId?.trim() === NIGHTSHIFT_INVESTIGATION_AGENT_ID ? 'investigation' : 'chat';
  return {
    kind,
    id: conversationId,
    label: title?.trim().slice(0, 200) || LEARNED_IN_DEFAULT_LABELS[kind],
    at: now.toISOString(),
  };
};

/** The innermost agent run in a tool's run context: the conversation calling the tool. */
export const agentFromRunContext = (
  stack: ReadonlyArray<{ type: string; agentId?: string; conversationId?: string }> | undefined
): { agentId?: string; conversationId?: string } | undefined =>
  [...(stack ?? [])].reverse().find((entry) => entry.type === 'agent');
