/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  AUDIT_CATEGORY,
  AUDIT_OUTCOME,
  AUDIT_TYPE,
  AgentBuilderAuditAction,
  agentAuditEvent,
  conversationAuditEvent,
  mcpToolCallAuditEvent,
  toolAuditEvent,
} from './audit_events';

describe('Agent Builder audit event builders', () => {
  describe('agentAuditEvent', () => {
    it('returns a creation audit event for agent create', () => {
      const event = agentAuditEvent({
        action: AgentBuilderAuditAction.AGENT_CREATE,
        agentId: 'my.awesome.agent',
        agentName: 'Threat Hunting Agent',
      });

      expect(event).toMatchObject({
        message: 'User has created agent [id=my.awesome.agent, name="Threat Hunting Agent"]',
        event: {
          action: AgentBuilderAuditAction.AGENT_CREATE,
          category: [AUDIT_CATEGORY.DATABASE],
          type: [AUDIT_TYPE.CREATION],
          outcome: AUDIT_OUTCOME.SUCCESS,
        },
      });
    });

    it('returns a deletion audit event for agent delete with only the id', () => {
      const event = agentAuditEvent({
        action: AgentBuilderAuditAction.AGENT_DELETE,
        agentId: 'my.awesome.agent',
      });

      expect(event).toMatchObject({
        message: 'User has deleted agent [id=my.awesome.agent]',
        event: {
          action: AgentBuilderAuditAction.AGENT_DELETE,
          category: [AUDIT_CATEGORY.DATABASE],
          type: [AUDIT_TYPE.DELETION],
          outcome: AUDIT_OUTCOME.SUCCESS,
        },
      });
    });

    it('returns a failure audit event when an error is provided', () => {
      const error = new Error('boom');
      const event = agentAuditEvent({
        action: AgentBuilderAuditAction.AGENT_UPDATE,
        agentId: 'my.awesome.agent',
        error,
      });

      expect(event).toMatchObject({
        message: 'Failed attempt to update agent [id=my.awesome.agent]',
        event: {
          action: AgentBuilderAuditAction.AGENT_UPDATE,
          category: [AUDIT_CATEGORY.DATABASE],
          type: [AUDIT_TYPE.CHANGE],
          outcome: AUDIT_OUTCOME.FAILURE,
        },
        error: {
          code: 'Error',
          message: 'boom',
        },
      });
    });
  });

  describe('toolAuditEvent', () => {
    it('returns a creation audit event for tool create', () => {
      const event = toolAuditEvent({
        action: AgentBuilderAuditAction.TOOL_CREATE,
        toolId: 'my.tool',
        toolType: 'esql',
      });

      expect(event).toMatchObject({
        message: 'User has created tool [id=my.tool, type=esql]',
        event: {
          action: AgentBuilderAuditAction.TOOL_CREATE,
          category: [AUDIT_CATEGORY.DATABASE],
          type: [AUDIT_TYPE.CREATION],
          outcome: AUDIT_OUTCOME.SUCCESS,
        },
      });
    });

    it('returns a deletion audit event for tool delete with only the id', () => {
      const event = toolAuditEvent({
        action: AgentBuilderAuditAction.TOOL_DELETE,
        toolId: 'my.tool',
      });

      expect(event).toMatchObject({
        message: 'User has deleted tool [id=my.tool]',
        event: {
          action: AgentBuilderAuditAction.TOOL_DELETE,
          category: [AUDIT_CATEGORY.DATABASE],
          type: [AUDIT_TYPE.DELETION],
          outcome: AUDIT_OUTCOME.SUCCESS,
        },
      });
    });
  });

  describe('conversationAuditEvent', () => {
    it('returns a creation audit event naming the conversation and its agent', () => {
      const event = conversationAuditEvent({
        action: AgentBuilderAuditAction.CONVERSATION_CREATE,
        conversationId: 'conv-1',
        agentId: 'agent-1',
      });

      expect(event).toMatchObject({
        message: 'User has created conversation [id=conv-1, agent=agent-1]',
        event: {
          action: AgentBuilderAuditAction.CONVERSATION_CREATE,
          category: [AUDIT_CATEGORY.DATABASE],
          type: [AUDIT_TYPE.CREATION],
          outcome: AUDIT_OUTCOME.SUCCESS,
        },
      });
    });
  });

  describe('mcpToolCallAuditEvent', () => {
    it('returns an access event naming the tool, the client and the duration of a successful call', () => {
      const event = mcpToolCallAuditEvent({
        toolId: 'platform.core.search',
        userAgent: 'claude-code/2.1.0',
        durationMs: 12.5,
        outcome: AUDIT_OUTCOME.SUCCESS,
      });

      expect(event).toEqual({
        message: 'User has called tool [id=platform.core.search] through the MCP server',
        event: {
          action: AgentBuilderAuditAction.MCP_TOOL_CALL,
          category: [AUDIT_CATEGORY.API],
          type: [AUDIT_TYPE.ACCESS],
          outcome: AUDIT_OUTCOME.SUCCESS,
          duration: 12_500_000,
        },
        mcp: { method: { name: 'tools/call' } },
        gen_ai: { tool: { name: 'platform.core.search' } },
        user_agent: { original: 'claude-code/2.1.0' },
      });
    });

    it('returns a failure event with the reason the call failed', () => {
      const event = mcpToolCallAuditEvent({
        toolId: 'platform.core.search',
        durationMs: 1,
        outcome: AUDIT_OUTCOME.FAILURE,
        errorMessage: 'index not found',
      });

      expect(event).toMatchObject({
        message: 'Failed attempt to call tool [id=platform.core.search] through the MCP server',
        event: { outcome: AUDIT_OUTCOME.FAILURE },
        error: { code: 'tool_error', message: 'index not found' },
      });
    });

    it('shortens a long failure reason', () => {
      const event = mcpToolCallAuditEvent({
        durationMs: 1,
        outcome: AUDIT_OUTCOME.FAILURE,
        errorMessage: 'x'.repeat(5000),
      });

      expect(event.error?.message).toHaveLength(1024);
    });

    it('returns an event with an unknown outcome for a call whose result is not known', () => {
      const event = mcpToolCallAuditEvent({
        toolId: 'platform.core.search',
        durationMs: 1,
        outcome: AUDIT_OUTCOME.UNKNOWN,
      });

      expect(event).toMatchObject({
        message: 'User is calling tool [id=platform.core.search] through the MCP server',
        event: { outcome: AUDIT_OUTCOME.UNKNOWN },
      });
      expect(event.error).toBeUndefined();
    });

    it('leaves the tool out when the call names a tool the server does not expose', () => {
      const event = mcpToolCallAuditEvent({ durationMs: 1, outcome: AUDIT_OUTCOME.FAILURE });

      expect(event.message).toBe('Failed attempt to call a tool through the MCP server');
      expect(event.gen_ai).toBeUndefined();
      expect(event.user_agent).toBeUndefined();
    });
  });
});
