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
  /** Automations that were removed still have spend in the current period. */
  hasRetainedSpend?: boolean;
}

export interface AiIndexOverviewSections {
  hideEditControls: boolean;
  /** Not managed, loaded and 0 knowledge documents. */
  showNoDocsOverview: boolean;
  showAutomationsPanel: boolean;
  /** The spend panel lives on the Settings tab. */
  showSpendPanel: boolean;
}

/** Progressive disclosure for Overview tab sections on the AI index detail page. */
export const useAiIndexOverviewSections = ({
  aiIndex,
  isLoading,
  hasKnowledgeIndicators,
  isKnowledgeIndicatorsLoading,
  hasRetainedSpend = false,
}: UseAiIndexOverviewSectionsParams): AiIndexOverviewSections => {
  const isManaged = aiIndex?.managed === true;
  const hasSources = (aiIndex?.sources.length ?? 0) > 0;
  const hasAutomations = (aiIndex?.automations.length ?? 0) > 0;

  const showAutomationsPanel = isManaged || isLoading || hasSources || hasAutomations;

  return {
    hideEditControls: isLoading || isManaged,
    showNoDocsOverview:
      !isManaged && !isLoading && !isKnowledgeIndicatorsLoading && !hasKnowledgeIndicators,
    showAutomationsPanel,
    showSpendPanel: showAutomationsPanel || hasRetainedSpend,
  };
};
