/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiSpacer, EuiText, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import { getEbtProps } from '@kbn/ebt-click';
import { connectorsTechPreviewBadgeProps, labels } from '../../../utils/i18n';
import { OverviewCard, OverviewCount } from './overview_card';
import { SectionTitle } from './section_title';

const { agentOverview: overviewLabels } = labels;

export interface CapabilitiesSectionProps {
  skillsCount: number;
  pluginsCount: number;
  connectorsCount: number;
  toolsCount: number;
  skillsCountLoading: boolean;
  pluginsCountLoading: boolean;
  toolsCountLoading: boolean;
  enableElasticCapabilities: boolean;
  isExperimentalFeaturesEnabled: boolean;
  canEditAgent: boolean;
  onOpenEditFlyout: () => void;
  onNavigateToSkills: () => void;
  onNavigateToPlugins: () => void;
  onNavigateToConnectors: () => void;
  onNavigateToTools: () => void;
}

export const CapabilitiesSection: React.FC<CapabilitiesSectionProps> = ({
  skillsCount,
  pluginsCount,
  connectorsCount,
  toolsCount,
  skillsCountLoading,
  pluginsCountLoading,
  toolsCountLoading,
  enableElasticCapabilities,
  isExperimentalFeaturesEnabled,
  canEditAgent,
  onOpenEditFlyout,
  onNavigateToSkills,
  onNavigateToPlugins,
  onNavigateToConnectors,
  onNavigateToTools,
}) => {
  const { euiTheme } = useEuiTheme();
  const autoIncludeTextStyles = css({
    fontWeight: euiTheme.font.weight.semiBold,
    color: euiTheme.colors.textHeading,
  });
  // Never squeeze the title into a column; the badge group wraps under it instead.
  const titleStyles = css({ flexShrink: 0 });

  return (
    <>
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false} wrap>
        <EuiFlexItem grow={false} css={titleStyles}>
          <SectionTitle>{overviewLabels.capabilitiesTitle}</SectionTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
            <EuiFlexItem grow={false}>
              <EuiText size="s" css={autoIncludeTextStyles}>
                {overviewLabels.autoIncludeTitle}
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              {canEditAgent ? (
                <EuiBadge
                  color={enableElasticCapabilities ? 'success' : 'default'}
                  iconType="pencil"
                  iconSide="right"
                  onClick={onOpenEditFlyout}
                  onClickAriaLabel={overviewLabels.editDetailsButton}
                  data-test-subj="agentOverviewAutoIncludeBadge"
                  {...getEbtProps({
                    element: AGENT_BUILDER_UI_EBT.element.pageContent,
                    action: AGENT_BUILDER_UI_EBT.action.agentOverview.EDIT_DETAILS,
                    detail: AGENT_BUILDER_UI_EBT.entity.AGENT,
                  })}
                >
                  {enableElasticCapabilities
                    ? overviewLabels.enabledBadge
                    : overviewLabels.notSetBadge}
                </EuiBadge>
              ) : (
                <EuiBadge
                  color={enableElasticCapabilities ? 'success' : 'default'}
                  data-test-subj="agentOverviewAutoIncludeBadge"
                >
                  {enableElasticCapabilities
                    ? overviewLabels.enabledBadge
                    : overviewLabels.notSetBadge}
                </EuiBadge>
              )}
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      <EuiFlexGroup direction="column" gutterSize="m">
        <EuiFlexItem>
          <OverviewCard
            data-test-subj="agentOverviewCapabilityCardSkills"
            title={overviewLabels.skillsTitle}
            description={overviewLabels.skillsDescription}
            append={<OverviewCount count={skillsCount} isLoading={skillsCountLoading} />}
            onClick={skillsCountLoading ? undefined : onNavigateToSkills}
          />
        </EuiFlexItem>
        {isExperimentalFeaturesEnabled && (
          <EuiFlexItem>
            <OverviewCard
              data-test-subj="agentOverviewCapabilityCardPlugins"
              title={overviewLabels.pluginsTitle}
              description={overviewLabels.pluginsDescription}
              append={<OverviewCount count={pluginsCount} isLoading={pluginsCountLoading} />}
              onClick={pluginsCountLoading ? undefined : onNavigateToPlugins}
            />
          </EuiFlexItem>
        )}
        <EuiFlexItem>
          <OverviewCard
            data-test-subj="agentOverviewCapabilityCardConnectors"
            title={overviewLabels.connectorsTitle}
            betaBadgeProps={connectorsTechPreviewBadgeProps}
            description={overviewLabels.connectorsDescription}
            append={<OverviewCount count={connectorsCount} />}
            onClick={onNavigateToConnectors}
          />
        </EuiFlexItem>
        <EuiFlexItem>
          <OverviewCard
            data-test-subj="agentOverviewCapabilityCardTools"
            title={overviewLabels.toolsTitle}
            description={overviewLabels.toolsDescription}
            append={<OverviewCount count={toolsCount} isLoading={toolsCountLoading} />}
            onClick={toolsCountLoading ? undefined : onNavigateToTools}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
    </>
  );
};
