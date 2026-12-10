/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { SessionKind } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';

const ID = 'xpack.securitySolution.entityAnalytics.aiSecurity.kind';

/**
 * What a group is called, in its source's own words. A launch Defend saw that no source's group
 * joined is endpoint activity: it is not called a session or a conversation.
 */
export const getSessionKindTitle = (kind: SessionKind): string => {
  switch (kind) {
    case 'conversation':
      return i18n.translate(`${ID}.conversation`, { defaultMessage: 'Conversation' });
    case 'agent_run':
      return i18n.translate(`${ID}.agentRun`, { defaultMessage: 'Agent run' });
    case 'mcp_connection':
      return i18n.translate(`${ID}.mcpConnection`, { defaultMessage: 'MCP connection' });
    case 'endpoint_launch':
      return i18n.translate(`${ID}.endpointActivity`, { defaultMessage: 'Endpoint activity' });
  }
};
