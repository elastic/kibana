/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiSpacer, EuiText } from '@elastic/eui';
import { css } from '@emotion/react';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import { getEbtProps } from '@kbn/ebt-click';
import { labels } from '../../../utils/i18n';
import { OverviewCard, OverviewCount } from './overview_card';
import { SectionTitle } from './section_title';

const { agentOverview: overviewLabels } = labels;

const INSTRUCTIONS_MAX_BLOCK_SIZE = '275px';

const instructionsStyles = css({
  maxBlockSize: INSTRUCTIONS_MAX_BLOCK_SIZE,
  overflow: 'auto',
  whiteSpace: 'pre-wrap',
});

const editDetailsEbtProps = getEbtProps({
  element: AGENT_BUILDER_UI_EBT.element.pageContent,
  action: AGENT_BUILDER_UI_EBT.action.agentOverview.EDIT_DETAILS,
  detail: AGENT_BUILDER_UI_EBT.entity.AGENT,
});

export interface CustomizationsSectionProps {
  currentInstructions: string;
  showWorkflowSection: boolean;
  workflowIds: string[];
  postExecutionWorkflowIds: string[];
  canEditAgent: boolean;
  onOpenEditFlyout: () => void;
}

export const CustomizationsSection: React.FC<CustomizationsSectionProps> = ({
  currentInstructions,
  showWorkflowSection,
  workflowIds,
  postExecutionWorkflowIds,
  canEditAgent,
  onOpenEditFlyout,
}) => {
  const hasInstructions = currentInstructions.length > 0;
  const onClick = canEditAgent ? onOpenEditFlyout : undefined;
  const ebtProps = canEditAgent ? editDetailsEbtProps : undefined;

  return (
    <>
      <SectionTitle>{overviewLabels.customizationsTitle}</SectionTitle>
      <EuiSpacer size="m" />
      <OverviewCard
        title={overviewLabels.customInstructionsTitle}
        description={overviewLabels.customInstructionsSubtitle}
        append={
          <EuiText
            size="s"
            color="subdued"
            css={hasInstructions ? instructionsStyles : undefined}
            data-test-subj="agentOverviewInstructions"
          >
            {hasInstructions ? currentInstructions : overviewLabels.noInstructionsSet}
          </EuiText>
        }
        appendWidth={hasInstructions ? 'half' : 'auto'}
        alignItems={hasInstructions ? 'flexStart' : 'center'}
        onClick={onClick}
        ebtProps={ebtProps}
        data-test-subj="agentOverviewInstructionsCard"
      />
      {showWorkflowSection && (
        <>
          <EuiSpacer size="m" />
          <EuiFlexGroup gutterSize="m">
            <EuiFlexItem>
              <OverviewCard
                title={overviewLabels.preExecutionWorkflowTitle}
                description={overviewLabels.preExecutionWorkflowDescription}
                append={
                  <OverviewCount
                    count={workflowIds.length}
                    data-test-subj="agentOverviewPreExecutionWorkflowsCount"
                  />
                }
                onClick={onClick}
                ebtProps={ebtProps}
                data-test-subj="agentOverviewPreExecutionWorkflowsCard"
              />
            </EuiFlexItem>
            <EuiFlexItem>
              <OverviewCard
                title={overviewLabels.postExecutionWorkflowTitle}
                description={overviewLabels.postExecutionWorkflowDescription}
                append={
                  <OverviewCount
                    count={postExecutionWorkflowIds.length}
                    data-test-subj="agentOverviewPostExecutionWorkflowsCount"
                  />
                }
                onClick={onClick}
                ebtProps={ebtProps}
                data-test-subj="agentOverviewPostExecutionWorkflowsCard"
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        </>
      )}
    </>
  );
};
