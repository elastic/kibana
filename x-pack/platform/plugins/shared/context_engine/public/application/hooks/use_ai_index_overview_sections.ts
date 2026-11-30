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
  agentConnection: UseAgentConnectionResult;
}

export interface AiIndexOverviewSections {
  hideEditControls: boolean;
  /** Not managed, loaded and 0 knowledge documents. */
  showNoDocsOverview: boolean;
  /** The connect agent panel on the full Overview. The no-docs Overview always shows it. */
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
  const isEmpty = !isKnowledgeIndicatorsLoading && !hasKnowledgeIndicators;
  // With memory, the panel stays until an agent connects, also when sources already brought
  // documents. It also stays right after the agent connects, to show that it worked.
  const needsAgent = agentConnection.status === 'not_connected' || agentConnection.isNewlyConnected;
  const isConnectionKnown =
    agentConnection.status === 'not_connected' || agentConnection.status === 'connected';
  const showConnectPanel = isConnectionKnown ? needsAgent : isEmpty;

  return {
    hideEditControls: isLoading || isManaged,
    showNoDocsOverview:
      !isManaged && !isLoading && !isKnowledgeIndicatorsLoading && !hasKnowledgeIndicators,
    // Waits for the memory count, so the panel doesn't pop in later and push the page down.
    showOnboardingPanel:
      !isManaged && !isLoading && agentConnection.status !== 'loading' && showConnectPanel,
    showAutomationsPanel: isManaged || isLoading || hasSources || hasAutomations,
  };
};
