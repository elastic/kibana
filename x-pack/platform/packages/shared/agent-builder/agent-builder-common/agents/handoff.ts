/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * A conversation switched from one agent to another. The handoff is posted as the agent message
 * that starts the new agent's first run, so it stays in the timeline for every later run.
 */
export interface AgentHandoff {
  fromAgentId: string;
  fromAgentName: string;
  toAgentId: string;
  toAgentName: string;
  /** What the previous agent passed on to the new one. */
  note: string;
}

const HANDOFF_HEADER = '[agent_handoff]';

/** Serializes a handoff into the text of the agent message that carries it. */
export const formatAgentHandoffMessage = (handoff: AgentHandoff): string =>
  `${HANDOFF_HEADER}\n${JSON.stringify(handoff)}`;

/** Reads a handoff back from an agent message, or `undefined` for any other message. */
export const parseAgentHandoffMessage = (message: string): AgentHandoff | undefined => {
  if (!message.startsWith(HANDOFF_HEADER)) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(message.slice(HANDOFF_HEADER.length));
    if (
      typeof parsed?.fromAgentId === 'string' &&
      typeof parsed?.toAgentId === 'string' &&
      typeof parsed?.note === 'string'
    ) {
      return {
        fromAgentId: parsed.fromAgentId,
        fromAgentName: String(parsed.fromAgentName ?? parsed.fromAgentId),
        toAgentId: parsed.toAgentId,
        toAgentName: String(parsed.toAgentName ?? parsed.toAgentId),
        note: parsed.note,
      };
    }
  } catch {
    // Not a handoff after all.
  }
  return undefined;
};
