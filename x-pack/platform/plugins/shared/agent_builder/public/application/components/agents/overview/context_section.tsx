/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer } from '@elastic/eui';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import { getEbtProps } from '@kbn/ebt-click';
import { labels } from '../../../utils/i18n';
import { useIsContextEngineEnabled } from '../../../hooks/use_is_context_engine_enabled';
import { useAgentAiIndicesById } from '../../../hooks/ai_indices/use_agent_ai_indices_by_id';
import { AiIndicesWarningsPanel } from '../ai_indices/ai_indices_warnings_panel';
import { OverviewCard, OverviewCount } from './overview_card';
import { SectionTitle } from './section_title';

const { agentOverview: overviewLabels } = labels;

export interface ContextSectionProps {
  agentId: string;
  canEditAgent: boolean;
  onOpenEditFlyout: () => void;
}

export const ContextSection: React.FC<ContextSectionProps> = ({
  agentId,
  canEditAgent,
  onOpenEditFlyout,
}) => {
  const isContextEngineEnabled = useIsContextEngineEnabled();
  const { aiIndices, warnings, isLoading } = useAgentAiIndicesById(agentId, {
    enabled: isContextEngineEnabled,
  });

  if (!isContextEngineEnabled) {
    return null;
  }

  return (
    <>
      <SectionTitle>{overviewLabels.contextTitle}</SectionTitle>
      <EuiSpacer size="m" />
      {warnings && warnings.length > 0 && (
        <>
          <AiIndicesWarningsPanel
            warnings={warnings}
            data-test-subj="agentOverviewAiIndicesWarnings"
          />
          <EuiSpacer size="m" />
        </>
      )}
      <OverviewCard
        title={overviewLabels.aiIndicesCardTitle}
        description={overviewLabels.aiIndicesCardDescription}
        append={
          <OverviewCount
            count={aiIndices.length}
            isLoading={isLoading}
            isDisabled={!canEditAgent}
            data-test-subj="agentOverviewAiIndicesCount"
          />
        }
        onClick={canEditAgent ? onOpenEditFlyout : undefined}
        isDisabled={!canEditAgent}
        ebtProps={
          canEditAgent
            ? getEbtProps({
                element: AGENT_BUILDER_UI_EBT.element.pageContent,
                action: AGENT_BUILDER_UI_EBT.action.agentOverview.EDIT_DETAILS,
                detail: AGENT_BUILDER_UI_EBT.entity.AGENT,
              })
            : undefined
        }
        data-test-subj="agentOverviewAiIndicesCard"
      />
      <EuiSpacer size="xl" />
    </>
  );
};
