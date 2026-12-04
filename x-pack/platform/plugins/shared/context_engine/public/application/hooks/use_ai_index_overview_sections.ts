/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GetAiIndexResponse } from '../../../common/http_api/ai_indices';

interface UseAiIndexOverviewSectionsParams {
  aiIndex: GetAiIndexResponse | undefined;
  isLoading: boolean;
  hasKnowledgeIndicators: boolean;
  isKnowledgeIndicatorsLoading: boolean;
}

export interface AiIndexOverviewSections {
  hideEditControls: boolean;
  /** Not managed, loaded and 0 knowledge documents: only the connect panel, no empty sections. */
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
}: UseAiIndexOverviewSectionsParams): AiIndexOverviewSections => {
  const isManaged = aiIndex?.managed === true;
  const hasSources = (aiIndex?.sources.length ?? 0) > 0;
  const hasAutomations = (aiIndex?.automations.length ?? 0) > 0;
  const showNoDocsOverview =
    !isManaged && !isLoading && !isKnowledgeIndicatorsLoading && !hasKnowledgeIndicators;

  return {
    hideEditControls: isLoading || isManaged,
    showNoDocsOverview,
    // Every AI index an agent can write to keeps the panel, so another agent can connect anytime.
    showOnboardingPanel: !showNoDocsOverview && !isManaged && !isLoading,
    showAutomationsPanel: isManaged || isLoading || hasSources || hasAutomations,
  };
};
