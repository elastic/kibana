/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { FormattedMessage, FormattedRelative, FormattedTime } from '@kbn/i18n-react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import type { EuiBadgeProps } from '@elastic/eui';
import type {
  ConversationTemplateDetailsFlyoutDescriptor,
  ConversationTemplateDetailsFlyoutModule,
  ConversationTemplateDetailsFlyoutRenderProps,
} from '@kbn/agent-builder-browser';
import type { EscalationModalRenderProps } from '../components/modals/investigation_action_modals';
import type { EscalationModalMode } from '../components/modals/escalation_modal/types';
import type { Investigation } from '../types';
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
  HeaderBlockDescriptor,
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
  metaNode,
}: {
  createdAt: string;
  liveStateNode: React.ReactNode;
  metaNode?: React.ReactNode;
}) => (
  <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
    <EuiFlexItem grow={false}>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <DetailsSince createdAt={createdAt} />
        </EuiFlexItem>
        {liveStateNode && <EuiFlexItem grow={false}>{liveStateNode}</EuiFlexItem>}
      </EuiFlexGroup>
    </EuiFlexItem>
    {metaNode && (
      <EuiFlexItem grow={false} data-test-subj="investigationFlyoutHeaderMeta">
        {metaNode}
      </EuiFlexItem>
    )}
  </EuiFlexGroup>
);

/**
 * Pinned header row when collapse-on-scroll is off: status and severity stay visible, assignees
 * sit on the right, and ownership lives in the Overview body instead of a collapsing InfoBlocks card.
 */
const CompactInvestigationDescription = ({
  createdAt,
  statusNode,
  severityNode,
  liveStateNode,
  assigneesNode,
  metaNode,
}: {
  createdAt: string;
  statusNode?: React.ReactNode;
  severityNode?: React.ReactNode;
  liveStateNode?: React.ReactNode;
  assigneesNode?: React.ReactNode;
  metaNode?: React.ReactNode;
}) => (
  <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
    <EuiFlexItem grow={false}>
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        justifyContent="spaceBetween"
        responsive={false}
        wrap
        data-test-subj="investigationFlyoutCompactMeta"
      >
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
            {statusNode != null && (
              <EuiFlexItem grow={false} aria-label={TEMPLATE_UI_LABELS.status}>
                {statusNode}
              </EuiFlexItem>
            )}
            {severityNode != null && (
              <EuiFlexItem grow={false} aria-label={TEMPLATE_UI_LABELS.severity}>
                {severityNode}
              </EuiFlexItem>
            )}
            <EuiFlexItem grow={false}>
              <DetailsSince createdAt={createdAt} />
            </EuiFlexItem>
            {liveStateNode ? <EuiFlexItem grow={false}>{liveStateNode}</EuiFlexItem> : null}
          </EuiFlexGroup>
        </EuiFlexItem>
        {assigneesNode != null && (
          <EuiFlexItem grow={false} aria-label={TEMPLATE_UI_LABELS.assignees}>
            {assigneesNode}
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    </EuiFlexItem>
    {metaNode && (
      <EuiFlexItem grow={false} data-test-subj="investigationFlyoutHeaderMeta">
        {metaNode}
      </EuiFlexItem>
    )}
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

const useNoEscalationGate = () => true;

const NO_HEADER_BLOCKS: HeaderBlockDescriptor[] = [];
const useNoHeaderBlocks = (): HeaderBlockDescriptor[] => NO_HEADER_BLOCKS;

/** The plugin's blocks go before assignees, which stays last. */
const withBlocksBeforeAssignees = (
  blocks: InfoBlocks,
  extra: readonly HeaderBlockDescriptor[]
): InfoBlocks => {
  if (extra.length === 0) {
    return blocks;
  }
  const items = extra.map(({ id, title, titleTooltip, value }) => ({
    id,
    title,
    ...(titleTooltip && { titleTooltip }),
    children: value,
  }));
  const at = blocks.findIndex(({ id }) => id === 'assignees');
  return at === -1
    ? [...blocks, ...items]
    : [...blocks.slice(0, at), ...items, ...blocks.slice(at)];
};

interface EscalationModalControls {
  open: (mode: EscalationModalMode) => void;
  showInvestigation: (investigation: Investigation) => void;
}

const EscalationModalContext = createContext<EscalationModalControls | undefined>(undefined);

/**
 * Renders the escalation modal the footer action opens. The flyout's footer is data, so the modal
 * is rendered here, around the flyout, where the module's `Provider` puts it. The flyout hands over
 * each investigation it renders, so an open modal follows it: a title generated while the modal
 * loads reaches the escalation form.
 */
const EscalationModalHost = ({
  renderEscalationModal,
  children,
}: {
  renderEscalationModal: NonNullable<InvestigationDetailsFlyoutOptions['renderEscalationModal']>;
  children: React.ReactNode;
}) => {
  const [mode, setMode] = useState<EscalationModalMode>();
  const [investigation, setInvestigation] = useState<Investigation>();
  const controls = useMemo<EscalationModalControls>(
    () => ({ open: setMode, showInvestigation: setInvestigation }),
    []
  );
  const closeModal = useCallback(() => setMode(undefined), []);
  return (
    <EscalationModalContext.Provider value={controls}>
      {children}
      {mode && investigation && renderEscalationModal({ mode, investigation, onClose: closeModal })}
    </EscalationModalContext.Provider>
  );
};

export interface InvestigationDetailsFlyoutOptions {
  renderAssignees?: RenderAssignees;
  renderStatus?: RenderStatus;
  renderSeverity?: RenderSeverity;
  renderLiveState?: RenderLiveState;
  /**
   * Extra header blocks after status, severity and assignees, such as the owning teams, impacted
   * services and tags a solution keeps on the investigation.
   */
  renderExtraBlocks?: (props: {
    conversationId: string;
  }) => Array<{ id: string; title: string; value: React.ReactNode }>;
  /**
   * A compact row in the header under the title and status line, above the tabs, such as the
   * owning teams and impacted services as plain chips.
   */
  renderHeaderMeta?: (props: { conversationId: string }) => React.ReactNode;
  /**
   * Pins title, status, severity, since and assignees in a single header row and leaves the
   * InfoBlocks card empty (ownership belongs in the Overview body). Turns off header collapse on
   * scroll so the body moves smoothly.
   */
  compactHeader?: boolean;
  /** Opens the investigation's chat; offered only when the flyout was opened outside it. */
  onOpenChat: (props: { conversationId: string; agentId: string }) => void;
  /** When provided, the footer offers "Open an escalation", if the user may open one. */
  renderEscalationModal?: (props: EscalationModalRenderProps) => React.ReactNode;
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
    renderExtraBlocks,
    renderHeaderMeta,
    compactHeader = false,
    onOpenChat,
    context,
  }: InvestigationDetailsFlyoutOptions
): Descriptor => {
  const useCanOpenEscalation = context?.useCanOpenEscalation ?? useNoEscalationGate;
  const canOpenEscalation = useCanOpenEscalation();
  const useTitle = context?.useTitle ?? useConversationTitle;
  const title = useTitle({ conversationId: conversation.id, title: conversation.title });
  const useHeaderBlocks = context?.useHeaderBlocks ?? useNoHeaderBlocks;
  const loadedHeaderBlocks = useHeaderBlocks({ conversation, refetchConversation });
  // Compact mode puts ownership in the Overview body; the header stays free of those blocks.
  const headerBlocks = compactHeader ? NO_HEADER_BLOCKS : loadedHeaderBlocks;
  const escalationModal = useContext(EscalationModalContext);

  const investigation = useMemo(() => conversationToInvestigation(conversation), [conversation]);
  useEffect(() => {
    escalationModal?.showInvestigation(investigation);
  }, [escalationModal, investigation]);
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
  const metaNode = renderHeaderMeta?.({ conversationId });

  const description = compactHeader ? (
    <CompactInvestigationDescription
      createdAt={investigation.createdAt}
      statusNode={
        statusNode ?? (
          <EuiBadge color={investigation.status === 'open' ? 'primary' : 'hollow'}>
            {investigation.status}
          </EuiBadge>
        )
      }
      severityNode={
        severityNode ??
        (investigation.severity ? (
          <EuiBadge color={BADGE_COLORS[investigation.severity] ?? 'hollow'}>
            {BADGE_LABELS[investigation.severity] ?? investigation.severity}
          </EuiBadge>
        ) : undefined)
      }
      liveStateNode={liveStateNode}
      assigneesNode={assigneesNode}
      metaNode={metaNode}
    />
  ) : (
    <InvestigationDescription
      createdAt={investigation.createdAt}
      liveStateNode={liveStateNode}
      metaNode={metaNode}
    />
  );

  return {
    header: {
      title,
      description,
      // Compact mode already shows severity in the pinned row; otherwise a live state or severity
      // picker shows it, and a read-only badge is the fallback when neither is supplied.
      badges: compactHeader
        ? []
        : liveStateNode === undefined && severityNode === undefined
          ? getSeverityBadges(investigation.severity)
          : [],
      infoBlocks: compactHeader
        ? []
        : [
            ...withBlocksBeforeAssignees(
              toInfoBlocks({
                status: investigation.status,
                statusNode,
                severityNode,
                assigneesNode,
                assigneeUids: investigation.assignees,
              }),
              headerBlocks
            ),
            ...(renderExtraBlocks?.({ conversationId }) ?? []).map(({ id, title: blockTitle, value }) => ({
              id,
              title: blockTitle,
              children: value,
            })),
          ],
      ...(compactHeader ? { collapseOnScroll: false as const } : {}),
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
      ...(escalationModal &&
        canOpenEscalation && {
          primary: {
            iconType: 'document',
            label: ACTIONS_TRANSLATIONS.buttons.openEscalation,
            onClick: () => escalationModal.open('create'),
            'data-test-subj': 'investigationFlyoutOpenEscalation',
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
  const { renderEscalationModal, context } = options;
  const ContextProvider = context?.Provider;
  const Provider = ({ children }: { children: React.ReactNode }) => {
    const content = renderEscalationModal ? (
      <EscalationModalHost renderEscalationModal={renderEscalationModal}>
        {children}
      </EscalationModalHost>
    ) : (
      children
    );
    return ContextProvider ? <ContextProvider>{content}</ContextProvider> : <>{content}</>;
  };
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
