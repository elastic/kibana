/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EcsEvent } from '@kbn/core/server';
import type { AuditEvent } from '@kbn/security-plugin/server';
import type { ArrayElement } from '@kbn/utility-types';
import { MCP_TOOL_CALL_METHOD } from '../tracing/attributes';

export enum AUDIT_TYPE {
  CREATION = 'creation',
  CHANGE = 'change',
  DELETION = 'deletion',
  ACCESS = 'access',
}

export enum AUDIT_CATEGORY {
  DATABASE = 'database',
  API = 'api',
}

export enum AUDIT_OUTCOME {
  FAILURE = 'failure',
  SUCCESS = 'success',
  UNKNOWN = 'unknown',
}

export enum AgentBuilderAuditAction {
  AGENT_CREATE = 'agent_builder_agent_create',
  AGENT_UPDATE = 'agent_builder_agent_update',
  AGENT_DELETE = 'agent_builder_agent_delete',
  TOOL_CREATE = 'agent_builder_tool_create',
  TOOL_UPDATE = 'agent_builder_tool_update',
  TOOL_DELETE = 'agent_builder_tool_delete',
  SKILL_CREATE = 'agent_builder_skill_create',
  SKILL_UPDATE = 'agent_builder_skill_update',
  SKILL_DELETE = 'agent_builder_skill_delete',
  CONVERSATION_CREATE = 'agent_builder_conversation_create',
  MCP_TOOL_CALL = 'agent_builder_mcp_tool_call',
}

type VerbsTuple = [string, string, string];

const eventVerbs: Record<AgentBuilderAuditAction, VerbsTuple> = {
  [AgentBuilderAuditAction.AGENT_CREATE]: ['create', 'creating', 'created'],
  [AgentBuilderAuditAction.AGENT_UPDATE]: ['update', 'updating', 'updated'],
  [AgentBuilderAuditAction.AGENT_DELETE]: ['delete', 'deleting', 'deleted'],
  [AgentBuilderAuditAction.TOOL_CREATE]: ['create', 'creating', 'created'],
  [AgentBuilderAuditAction.TOOL_UPDATE]: ['update', 'updating', 'updated'],
  [AgentBuilderAuditAction.TOOL_DELETE]: ['delete', 'deleting', 'deleted'],
  [AgentBuilderAuditAction.SKILL_CREATE]: ['create', 'creating', 'created'],
  [AgentBuilderAuditAction.SKILL_UPDATE]: ['update', 'updating', 'updated'],
  [AgentBuilderAuditAction.SKILL_DELETE]: ['delete', 'deleting', 'deleted'],
  [AgentBuilderAuditAction.CONVERSATION_CREATE]: ['create', 'creating', 'created'],
  [AgentBuilderAuditAction.MCP_TOOL_CALL]: ['call', 'calling', 'called'],
};

const eventTypes: Record<AgentBuilderAuditAction, ArrayElement<EcsEvent['type']> | undefined> = {
  [AgentBuilderAuditAction.AGENT_CREATE]: AUDIT_TYPE.CREATION,
  [AgentBuilderAuditAction.AGENT_UPDATE]: AUDIT_TYPE.CHANGE,
  [AgentBuilderAuditAction.AGENT_DELETE]: AUDIT_TYPE.DELETION,
  [AgentBuilderAuditAction.TOOL_CREATE]: AUDIT_TYPE.CREATION,
  [AgentBuilderAuditAction.TOOL_UPDATE]: AUDIT_TYPE.CHANGE,
  [AgentBuilderAuditAction.TOOL_DELETE]: AUDIT_TYPE.DELETION,
  [AgentBuilderAuditAction.SKILL_CREATE]: AUDIT_TYPE.CREATION,
  [AgentBuilderAuditAction.SKILL_UPDATE]: AUDIT_TYPE.CHANGE,
  [AgentBuilderAuditAction.SKILL_DELETE]: AUDIT_TYPE.DELETION,
  [AgentBuilderAuditAction.CONVERSATION_CREATE]: AUDIT_TYPE.CREATION,
  [AgentBuilderAuditAction.MCP_TOOL_CALL]: AUDIT_TYPE.ACCESS,
};

interface CommonAuditEventParams {
  action: AgentBuilderAuditAction;
  outcome?: EcsEvent['outcome'];
  error?: Error;
}

export interface AgentAuditEventParams extends CommonAuditEventParams {
  agentId?: string;
  agentName?: string;
}

export function agentAuditEvent({
  action,
  agentId,
  agentName,
  outcome,
  error,
}: AgentAuditEventParams): AuditEvent {
  let doc = 'an agent';
  if (agentId && agentName) {
    doc = `agent [id=${agentId}, name="${agentName}"]`;
  } else if (agentId) {
    doc = `agent [id=${agentId}]`;
  } else if (agentName) {
    doc = `agent [name="${agentName}"]`;
  }

  const [present, progressive, past] = eventVerbs[action];
  const message = error
    ? `Failed attempt to ${present} ${doc}`
    : outcome === 'unknown'
      ? `User is ${progressive} ${doc}`
      : `User has ${past} ${doc}`;

  const type = eventTypes[action];

  return {
    message,
    event: {
      action,
      category: [AUDIT_CATEGORY.DATABASE],
      type: type ? [type] : undefined,
      outcome: outcome ?? (error ? AUDIT_OUTCOME.FAILURE : AUDIT_OUTCOME.SUCCESS),
    },
    error: error && {
      code: error.name,
      message: error.message,
    },
  };
}

export interface SkillAuditEventParams extends CommonAuditEventParams {
  skillId?: string;
}

export function skillAuditEvent({
  action,
  skillId,
  outcome,
  error,
}: SkillAuditEventParams): AuditEvent {
  const doc = skillId ? `skill [id=${skillId}]` : 'a skill';

  const [present, progressive, past] = eventVerbs[action];
  const message = error
    ? `Failed attempt to ${present} ${doc}`
    : outcome === 'unknown'
      ? `User is ${progressive} ${doc}`
      : `User has ${past} ${doc}`;

  const type = eventTypes[action];

  return {
    message,
    event: {
      action,
      category: [AUDIT_CATEGORY.DATABASE],
      type: type ? [type] : undefined,
      outcome: outcome ?? (error ? AUDIT_OUTCOME.FAILURE : AUDIT_OUTCOME.SUCCESS),
    },
    error: error && {
      code: error.name,
      message: error.message,
    },
  };
}

export interface ToolAuditEventParams extends CommonAuditEventParams {
  toolId?: string;
  toolType?: string;
}

export function toolAuditEvent({
  action,
  toolId,
  toolType,
  outcome,
  error,
}: ToolAuditEventParams): AuditEvent {
  let doc = 'a tool';
  if (toolId && toolType) {
    doc = `tool [id=${toolId}, type=${toolType}]`;
  } else if (toolId) {
    doc = `tool [id=${toolId}]`;
  } else if (toolType) {
    doc = `tool [type=${toolType}]`;
  }

  const [present, progressive, past] = eventVerbs[action];
  const message = error
    ? `Failed attempt to ${present} ${doc}`
    : outcome === 'unknown'
      ? `User is ${progressive} ${doc}`
      : `User has ${past} ${doc}`;

  const type = eventTypes[action];

  return {
    message,
    event: {
      action,
      category: [AUDIT_CATEGORY.DATABASE],
      type: type ? [type] : undefined,
      outcome: outcome ?? (error ? AUDIT_OUTCOME.FAILURE : AUDIT_OUTCOME.SUCCESS),
    },
    error: error && {
      code: error.name,
      message: error.message,
    },
  };
}

export interface ConversationAuditEventParams extends CommonAuditEventParams {
  conversationId: string;
  agentId: string;
}

export function conversationAuditEvent({
  action,
  conversationId,
  agentId,
  outcome,
  error,
}: ConversationAuditEventParams): AuditEvent {
  const doc = `conversation [id=${conversationId}, agent=${agentId}]`;

  const [present, progressive, past] = eventVerbs[action];
  const message = error
    ? `Failed attempt to ${present} ${doc}`
    : outcome === 'unknown'
      ? `User is ${progressive} ${doc}`
      : `User has ${past} ${doc}`;

  const type = eventTypes[action];

  return {
    message,
    event: {
      action,
      category: [AUDIT_CATEGORY.DATABASE],
      type: type ? [type] : undefined,
      outcome: outcome ?? (error ? AUDIT_OUTCOME.FAILURE : AUDIT_OUTCOME.SUCCESS),
    },
    error: error && {
      code: error.name,
      message: error.message,
    },
  };
}

const MCP_TOOL_CALL_ERROR_CODE = 'tool_error';
const MAX_ERROR_MESSAGE_LENGTH = 1024;
const NANOSECONDS_PER_MILLISECOND = 1_000_000;

export interface McpToolCallAuditEventParams {
  /** ID of the called tool, left out when the call names a tool the server does not expose. */
  toolId?: string;
  /** `User-Agent` header of the MCP client. */
  userAgent?: string;
  durationMs: number;
  /** `unknown` when the client closed the request before the result of the call was known. */
  outcome: AUDIT_OUTCOME | `${AUDIT_OUTCOME}`;
  /** Why the call failed. */
  errorMessage?: string;
}

export interface McpToolCallAuditEvent extends AuditEvent {
  mcp: { method: { name: string } };
  gen_ai?: { tool: { name: string } };
}

/**
 * Builds the audit event of one tool call made through the MCP server.
 *
 * The tool and the MCP method are recorded under the names their trace attributes have, so the
 * same query finds a call in the audit log and in the Agent Builder traces.
 */
export function mcpToolCallAuditEvent({
  toolId,
  userAgent,
  durationMs,
  outcome,
  errorMessage,
}: McpToolCallAuditEventParams): McpToolCallAuditEvent {
  const action = AgentBuilderAuditAction.MCP_TOOL_CALL;
  const doc = toolId ? `tool [id=${toolId}]` : 'a tool';

  const [present, progressive, past] = eventVerbs[action];
  const message =
    outcome === AUDIT_OUTCOME.FAILURE
      ? `Failed attempt to ${present} ${doc} through the MCP server`
      : outcome === AUDIT_OUTCOME.UNKNOWN
        ? `User is ${progressive} ${doc} through the MCP server`
        : `User has ${past} ${doc} through the MCP server`;

  return {
    message,
    event: {
      action,
      category: [AUDIT_CATEGORY.API],
      type: [AUDIT_TYPE.ACCESS],
      outcome,
      duration: Math.round(durationMs * NANOSECONDS_PER_MILLISECOND),
    },
    ...(outcome === AUDIT_OUTCOME.FAILURE
      ? {
          error: {
            code: MCP_TOOL_CALL_ERROR_CODE,
            message: errorMessage?.slice(0, MAX_ERROR_MESSAGE_LENGTH),
          },
        }
      : {}),
    mcp: { method: { name: MCP_TOOL_CALL_METHOD } },
    ...(toolId ? { gen_ai: { tool: { name: toolId } } } : {}),
    ...(userAgent ? { user_agent: { original: userAgent } } : {}),
  };
}
