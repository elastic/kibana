/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { copyToClipboard } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  AppHeader,
  type AppHeaderBadge,
  type AppHeaderMenu,
  type AppHeaderMetadataItems,
  type AppHeaderMetadataTextItem,
} from '@kbn/app-header';
import {
  AGENT_BUILDER_UI_EBT,
  AgentAccessControlMode,
  type AgentDefinition,
} from '@kbn/agent-builder-common';
import moment from 'moment';
import { labels } from '../../../utils/i18n';
import { resolveOwnerLabel } from '../../../utils/owner';
import {
  ACCESS_CONTROL_MODE_LABELS,
  ACCESS_CONTROL_MODE_TOOLTIPS,
} from '../../../utils/access_control_mode_i18n';
import { useOwnerProfiles } from '../../../hooks/use_owner_profiles';
import { useToasts } from '../../../hooks/use_toasts';
import { isPreconfiguredAgentType } from '../list/agent_type_badge';
import {
  accessFlyoutCustomBadge,
  accessFlyoutCustomBadgeWithCount,
  accessSummaryManageButton,
} from '../access/access_i18n';

const { agentOverview: overviewLabels } = labels;

const headerLabels = {
  readOnlyBadge: i18n.translate('xpack.agentBuilder.overview.header.readOnlyBadge', {
    defaultMessage: 'Read-only',
  }),
  readOnlyTooltip: i18n.translate('xpack.agentBuilder.overview.header.readOnlyTooltip', {
    defaultMessage: 'Built-in agents are read-only.',
  }),
  preconfiguredBadge: i18n.translate('xpack.agentBuilder.overview.header.preconfiguredBadge', {
    defaultMessage: 'Preconfigured',
  }),
  preconfiguredTooltip: i18n.translate('xpack.agentBuilder.overview.header.preconfiguredTooltip', {
    defaultMessage:
      'This agent is based on a preconfigured type, which provides part of its configuration.',
  }),
  idCopiedToast: i18n.translate('xpack.agentBuilder.overview.header.idCopiedToast', {
    defaultMessage: 'Agent ID copied',
  }),
};

const ACCESS_CONTROL_MODE_HEADER_BADGE_COLOR: Record<
  AgentAccessControlMode,
  AppHeaderBadge['color']
> = {
  [AgentAccessControlMode.Private]: 'hollow',
  [AgentAccessControlMode.Shared]: 'primary',
  [AgentAccessControlMode.Public]: 'success',
};

const ebt = (action: string) => ({ action, detail: AGENT_BUILDER_UI_EBT.entity.AGENT });

const getAccessBadges = (agent: AgentDefinition): AppHeaderBadge[] => {
  if (agent.readonly) {
    return [
      {
        label: headerLabels.readOnlyBadge,
        tooltip: headerLabels.readOnlyTooltip,
        color: 'accent',
        'data-test-subj': 'agentBuilderAgentsListAccessControlModeBuiltInBadge',
      },
    ];
  }

  const accessControlMode = agent.access_control?.access_mode ?? AgentAccessControlMode.Public;
  const accessControlCount = agent.access_control?.entries?.length ?? 0;
  const modeTooltip = ACCESS_CONTROL_MODE_TOOLTIPS[accessControlMode];

  return [
    {
      label: ACCESS_CONTROL_MODE_LABELS[accessControlMode],
      tooltip:
        accessControlCount > 0
          ? `${modeTooltip} ${accessFlyoutCustomBadgeWithCount(accessControlCount)}`
          : modeTooltip,
      color: ACCESS_CONTROL_MODE_HEADER_BADGE_COLOR[accessControlMode],
      'data-test-subj': `agentBuilderAgentsListAccessControlMode-${accessControlMode}`,
    },
    ...(accessControlCount > 0
      ? [
          {
            label: `+${accessControlCount}`,
            tooltip: accessFlyoutCustomBadge,
            color: 'hollow' as const,
            'data-test-subj': 'agentBuilderAgentsListCustomAccess',
          },
        ]
      : []),
  ];
};

const formatAuthorship = (author: string, timestamp: string | undefined): string =>
  timestamp ? `${author}, ${moment(timestamp).fromNow()}` : author;

export interface AgentOverviewAppHeaderProps {
  agent: AgentDefinition;
  docsUrl?: string;
  canEditAgent: boolean;
  onEditDetails: () => void;
  canManageAccess: boolean;
  onManageAccess: () => void;
}

export const AgentOverviewAppHeader: React.FC<AgentOverviewAppHeaderProps> = ({
  agent,
  docsUrl,
  canEditAgent,
  onEditDetails,
  canManageAccess,
  onManageAccess,
}) => {
  const agentList = useMemo(() => [agent], [agent]);
  const profileMap = useOwnerProfiles(agentList);
  const { addSuccessToast } = useToasts();

  const createdBy = resolveOwnerLabel(agent.created_by, profileMap) ?? overviewLabels.unknown;
  const updatedBy = resolveOwnerLabel(agent.updated_by, profileMap);

  const createdItem: AppHeaderMetadataTextItem = {
    type: 'text',
    label: overviewLabels.createdBy,
    value: formatAuthorship(createdBy, agent.created_at),
    'data-test-subj': 'agentOverviewCreatedBy',
  };
  const idItem: AppHeaderMetadataTextItem = {
    type: 'text',
    label: overviewLabels.agentId(agent.id),
    'data-test-subj': 'agentOverviewId',
  };
  const metadata: AppHeaderMetadataItems = updatedBy
    ? [
        createdItem,
        {
          type: 'text',
          label: overviewLabels.updatedBy,
          value: formatAuthorship(updatedBy, agent.updated_at),
          'data-test-subj': 'agentOverviewUpdatedBy',
        },
        idItem,
      ]
    : [createdItem, idItem];

  const badges: AppHeaderBadge[] = [
    ...getAccessBadges(agent),
    ...(isPreconfiguredAgentType(agent.type)
      ? [
          {
            label: headerLabels.preconfiguredBadge,
            tooltip: headerLabels.preconfiguredTooltip,
            color: 'hollow' as const,
            'data-test-subj': 'agentBuilderAgentPreconfiguredTypeBadge',
          },
        ]
      : []),
  ];

  const menu: AppHeaderMenu = {
    items: [
      ...(canEditAgent
        ? [
            {
              id: 'editDetails',
              label: overviewLabels.editDetailsButton,
              iconType: 'pencil',
              testId: 'agentOverviewEditDetailsButton',
              ebt: ebt(AGENT_BUILDER_UI_EBT.action.agentOverview.EDIT_DETAILS),
              run: onEditDetails,
            },
          ]
        : []),
      ...(canManageAccess
        ? [
            {
              id: 'manageAccess',
              label: accessSummaryManageButton,
              iconType: 'lockOpen',
              testId: 'agentOverviewManageAccessButton',
              run: onManageAccess,
            },
          ]
        : []),
      {
        id: 'copyId',
        label: overviewLabels.copyIdAriaLabel,
        iconType: 'copy',
        overflow: true,
        testId: 'agentOverviewCopyId',
        ebt: ebt(AGENT_BUILDER_UI_EBT.action.agentOverview.COPY_ID),
        run: () => {
          if (copyToClipboard(agent.id)) {
            addSuccessToast({ title: headerLabels.idCopiedToast });
          }
        },
      },
    ],
  };

  return <AppHeader title={agent.name} {...{ metadata, badges, menu }} docLink={docsUrl} />;
};
