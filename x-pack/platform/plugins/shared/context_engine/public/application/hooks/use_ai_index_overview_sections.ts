/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GetAiIndexResponse } from '../../../common/http_api/ai_indices';
import type { UseAgentConnectionResult } from './use_agent_connection';

interface UseAiIndexOverviewSectionsParams {
  aiIndex: GetAiIndexResponse | undefined;
  isLoading: boolean;
  hasKnowledgeIndicators: boolean;
  isKnowledgeIndicatorsLoading: boolean;
  agentConnection: Pick<UseAgentConnectionResult, 'status' | 'isNewlyConnected'>;
}

export interface AiIndexOverviewSections {
  hideEditControls: boolean;
  /** Not managed, loaded, 0 knowledge documents and no connected agent. */
  showNoDocsOverview: boolean;
  /** The connect agent panel on the full Overview. The no docs Overview always shows it. */
  showOnboardingPanel: boolean;
  showAutomationsPanel: boolean;
}

/** Progressive disclosure for Overview tab sections on the AI index detail page. */
export const useAiIndexOverviewSections = ({
  aiIndex,
  isLoading,
  hasKnowledgeIndicators,
  isKnowledgeIndicatorsLoading,
  agentConnection,
}: UseAiIndexOverviewSectionsParams): AiIndexOverviewSections => {
  const isManaged = aiIndex?.managed === true;
  const hasSources = (aiIndex?.sources.length ?? 0) > 0;
  const hasAutomations = (aiIndex?.automations.length ?? 0) > 0;
  // The no docs Overview is only the connect step. Once an agent is connected, the full Overview
  // shows the empty sections and what to set up next.
  const showNoDocsOverview =
    !isManaged &&
    !isLoading &&
    !isKnowledgeIndicatorsLoading &&
    !hasKnowledgeIndicators &&
    agentConnection.status !== 'connected';
  // With memory, the panel stays until an agent connects, also when sources already brought
  // documents. It also stays right after the agent connects, to show that it worked.
  const needsAgent = agentConnection.status === 'not_connected' || agentConnection.isNewlyConnected;

  return {
    hideEditControls: isLoading || isManaged,
    showNoDocsOverview,
    showOnboardingPanel: !showNoDocsOverview && !isManaged && !isLoading && needsAgent,
    showAutomationsPanel: isManaged || isLoading || hasSources || hasAutomations,
  };
};
