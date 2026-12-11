/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { FormattedMessage, FormattedRelative, FormattedTime } from '@kbn/i18n-react';
import { EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import type { EuiBadgeProps } from '@elastic/eui';
import type {
  ConversationTemplateDetailsFlyoutDescriptor,
  ConversationTemplateDetailsFlyoutModule,
  ConversationTemplateDetailsFlyoutRenderProps,
} from '@kbn/agent-builder-browser';
import { getHeaderBlocks, type HeaderBlockValues } from '../components/details/header_blocks';
import { SEVERITY_COLORS, SEVERITY_LABELS } from '../components/details/severity';
import { DETAILS_FLYOUT_LABELS } from '../components/details/translations';
import { ACTIONS_TRANSLATIONS } from '../components/actions/translations';
import {
  conversationToEscalationHeader,
  conversationToInvestigation,
} from './conversation_to_investigation';
import { TEMPLATE_UI_LABELS } from './translations';
import type {
  EscalationDetailsFlyoutContext,
  InvestigationDetailsFlyoutContext,
  RenderAssignees,
  RenderLiveState,
  RenderSeverity,
  RenderStatus,
  TitleSlotRenderProps,
} from './types';

type Descriptor = ConversationTemplateDetailsFlyoutDescriptor;
type InfoBlocks = NonNullable<Descriptor['header']['infoBlocks']>;
type Badges = NonNullable<Descriptor['header']['badges']>;

// Unknown severity values render as-is in a hollow badge.
const BADGE_COLORS: Readonly<Record<string, EuiBadgeProps['color']>> = SEVERITY_COLORS;
const BADGE_LABELS: Readonly<Record<string, string>> = SEVERITY_LABELS;

const toInfoBlocks = (values: HeaderBlockValues): InfoBlocks =>
  getHeaderBlocks(values).map(({ id, title, value }) => ({ id, title, children: value }));

const DetailsSince = ({ createdAt }: { createdAt: string }) => (
  <FormattedMessage
    id="xpack.agenticInvestigations.detailsFlyout.header.since"
    defaultMessage="Since {time} ({relative})"
    values={{
      time: <FormattedTime value={createdAt} />,
      relative: <FormattedRelative value={createdAt} />,
    }}
  />
);

const EscalationSince = ({ createdAt }: { createdAt: string }) => (
  <FormattedMessage
    id="xpack.agenticInvestigations.escalationFlyout.header.since"
    defaultMessage="Since {time} ({relative})"
    values={{
      time: <FormattedTime value={createdAt} />,
      relative: <FormattedRelative value={createdAt} />,
    }}
  />
);

const InvestigationDescription = ({
  createdAt,
  liveStateNode,
}: {
  createdAt: string;
  liveStateNode: React.ReactNode;
}) => (
  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
    <EuiFlexItem grow={false}>
      <DetailsSince createdAt={createdAt} />
    </EuiFlexItem>
    {liveStateNode && <EuiFlexItem grow={false}>{liveStateNode}</EuiFlexItem>}
  </EuiFlexGroup>
);

const getSeverityBadges = (severity: string | undefined): Badges => {
  if (!severity) {
    return [];
  }
  return [
    {
      color: BADGE_COLORS[severity] ?? 'hollow',
      children: BADGE_LABELS[severity] ?? severity,
      'data-test-subj': 'investigationFlyoutSeverity',
    },
  ];
};

const useConversationTitle = ({ title }: TitleSlotRenderProps) => title;

const useNoCaseActions = () => ({
  canAddToCase: false,
  isLoading: false,
  onAddToCase: () => {},
});

export interface InvestigationDetailsFlyoutOptions {
  renderAssignees?: RenderAssignees;
  renderStatus?: RenderStatus;
  renderSeverity?: RenderSeverity;
  renderLiveState?: RenderLiveState;
  /** Opens the investigation's chat; offered only when the flyout was opened outside it. */
  onOpenChat: (props: { conversationId: string; agentId: string }) => void;
  context?: InvestigationDetailsFlyoutContext;
}

/** The investigation flyout's header and footer, for Agent Builder to render. */
export const useInvestigationDetailsFlyout = (
  {
    conversation,
    isOpenedFromChat,
    refetchConversation,
  }: ConversationTemplateDetailsFlyoutRenderProps,
  {
    renderAssignees,
    renderStatus,
    renderSeverity,
    renderLiveState,
    onOpenChat,
    context,
  }: InvestigationDetailsFlyoutOptions
): Descriptor => {
  const useCaseActions = context?.useCaseActions ?? useNoCaseActions;
  const caseActions = useCaseActions();
  const useTitle = context?.useTitle ?? useConversationTitle;
  const title = useTitle({ conversationId: conversation.id, title: conversation.title });

  const investigation = useMemo(() => conversationToInvestigation(conversation), [conversation]);
  const conversationId = conversation.id;
  const statusNode = renderStatus?.({
    conversationId,
    templateId: 'investigation',
    status: investigation.status,
    refetchConversation,
  });
  // Shown once the investigation has a severity: one that never got one (AlertZero's, today) has
  // nothing to show or change.
  const severityNode =
    renderSeverity && investigation.severity
      ? renderSeverity({ conversationId, severity: investigation.severity, refetchConversation })
      : undefined;
  const assigneesNode = renderAssignees?.({
    conversationId,
    templateId: 'investigation',
    assigneeUids: investigation.assignees,
    status: investigation.status,
    refetchConversation,
  });
  const liveStateNode = renderLiveState?.({ conversationId, severity: investigation.severity });

  return {
    header: {
      title,
      description: (
        <InvestigationDescription
          createdAt={investigation.createdAt}
          liveStateNode={liveStateNode}
        />
      ),
      // A live state or a severity picker shows the severity itself, from fresher data.
      badges:
        liveStateNode === undefined && severityNode === undefined
          ? getSeverityBadges(investigation.severity)
          : [],
      infoBlocks: toInfoBlocks({
        status: investigation.status,
        statusNode,
        severityNode,
        assigneesNode,
        assigneeUids: investigation.assignees,
      }),
    },
    footer: {
      ...(!isOpenedFromChat && {
        secondary: {
          variant: 'ai',
          iconType: 'productAgent',
          label: DETAILS_FLYOUT_LABELS.actions.openChat,
          onClick: () => onOpenChat({ conversationId, agentId: conversation.agent_id }),
          'data-test-subj': 'investigationFlyoutOpenChat',
        },
      }),
      ...(caseActions.canAddToCase && {
        primary: {
          iconType: 'casesApp',
          label: ACTIONS_TRANSLATIONS.buttons.addToCase,
          isLoading: caseActions.isLoading,
          onClick: () => caseActions.onAddToCase(investigation),
          'data-test-subj': 'investigationFlyoutAddToCase',
        },
      }),
    },
  };
};

const useNoEscalationSync = () => false;

export interface EscalationDetailsFlyoutOptions {
  renderAssignees?: RenderAssignees;
  renderStatus?: RenderStatus;
  context?: EscalationDetailsFlyoutContext;
}

/** The escalation flyout's header, for Agent Builder to render. Escalations have no footer. */
export const useEscalationDetailsFlyout = (
  { conversation, refetchConversation }: ConversationTemplateDetailsFlyoutRenderProps,
  { renderAssignees, renderStatus, context }: EscalationDetailsFlyoutOptions
): Descriptor => {
  const useEscalationSync = context?.useEscalationSync ?? useNoEscalationSync;
  const isSyncing = useEscalationSync(conversation.id);

  const { status, assigneeUids } = conversationToEscalationHeader(conversation);
  const conversationId = conversation.id;

  return {
    header: {
      title: conversation.title,
      description: <EscalationSince createdAt={conversation.created_at} />,
      isLoading: isSyncing,
      loadingLabel: TEMPLATE_UI_LABELS.syncingAttachments,
      infoBlocks: toInfoBlocks({
        status,
        statusNode: renderStatus?.({
          conversationId,
          templateId: 'escalation',
          status,
          refetchConversation,
        }),
        assigneesNode: renderAssignees?.({
          conversationId,
          templateId: 'escalation',
          assigneeUids,
          status,
          refetchConversation,
        }),
        assigneeUids,
      }),
    },
  };
};

export const createInvestigationDetailsFlyoutModule = (
  options: InvestigationDetailsFlyoutOptions
): ConversationTemplateDetailsFlyoutModule => {
  const ContextProvider = options.context?.Provider;
  const Provider = ({ children }: { children: React.ReactNode }) =>
    ContextProvider ? <ContextProvider>{children}</ContextProvider> : <>{children}</>;
  return {
    Provider,
    useDetailsFlyout: (props) => useInvestigationDetailsFlyout(props, options),
  };
};

export const createEscalationDetailsFlyoutModule = (
  options: EscalationDetailsFlyoutOptions
): ConversationTemplateDetailsFlyoutModule => ({
  Provider: options.context?.Provider,
  useDetailsFlyout: (props) => useEscalationDetailsFlyout(props, options),
});
