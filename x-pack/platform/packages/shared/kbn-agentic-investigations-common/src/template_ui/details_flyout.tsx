/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { FormattedMessage, FormattedRelative, FormattedTime } from '@kbn/i18n-react';
import { EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import type { EuiBadgeProps } from '@elastic/eui';
import type {
  ConversationTemplateDetailsFlyoutDescriptor,
  ConversationTemplateDetailsFlyoutHookProps,
  ConversationTemplateDetailsFlyoutModule,
} from '@kbn/agent-builder-browser';
import type { FlyoutFooterMenuItem, FlyoutFooterMenuPanel } from '@kbn/flyout-template';
import type {
  DeleteInvestigationModalRenderProps,
  EscalationModalRenderProps,
} from '../components/modals/investigation_action_modals';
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
  InvestigationDetailsFlyoutContext,
  StatusChangeHandle,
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

const useNoEscalationGate = () => true;

const useNoDelete = () => false;

/** A modal one of the footer's actions opens. */
type FooterModal =
  | { kind: 'escalation'; mode: EscalationModalMode }
  | { kind: 'delete'; onDelete: () => Promise<void> };

interface FooterModalControls {
  open: (modal: FooterModal) => void;
  showInvestigation: (investigation: Investigation) => void;
}

const FooterModalContext = createContext<FooterModalControls | undefined>(undefined);

type FooterModalRenderers = Pick<
  InvestigationDetailsFlyoutOptions,
  'renderEscalationModal' | 'renderDeleteModal'
>;

/**
 * Renders the modals the footer's actions open. The flyout's footer is data, so the modals are
 * rendered here, around the flyout, where the module's `Provider` puts them. The flyout hands over
 * each investigation it renders, so an open modal follows it: a title generated while the modal
 * loads reaches the escalation form.
 */
const FooterModalHost = ({
  renderEscalationModal,
  renderDeleteModal,
  children,
}: FooterModalRenderers & { children: React.ReactNode }) => {
  const [modal, setModal] = useState<FooterModal>();
  const [investigation, setInvestigation] = useState<Investigation>();
  const controls = useMemo<FooterModalControls>(
    () => ({ open: setModal, showInvestigation: setInvestigation }),
    []
  );
  const closeModal = useCallback(() => setModal(undefined), []);

  const renderModal = (): React.ReactNode => {
    if (!modal || !investigation) {
      return null;
    }
    switch (modal.kind) {
      case 'escalation':
        return renderEscalationModal?.({ mode: modal.mode, investigation, onClose: closeModal });
      case 'delete':
        return renderDeleteModal?.({
          investigation,
          onClose: closeModal,
          onDelete: modal.onDelete,
        });
    }
  };

  return (
    <FooterModalContext.Provider value={controls}>
      {children}
      {renderModal()}
    </FooterModalContext.Provider>
  );
};

export interface InvestigationDetailsFlyoutOptions {
  renderAssignees?: RenderAssignees;
  renderStatus?: RenderStatus;
  renderSeverity?: RenderSeverity;
  renderLiveState?: RenderLiveState;
  /** Opens the investigation's chat; offered only when the flyout was opened outside it. */
  onOpenChat: (props: { conversationId: string; agentId: string }) => void;
  /**
   * Whether this agent's investigations get the footer's Actions menu, outside the chat. Without
   * it, or when it returns false, the footer offers "Open an escalation" as a button instead.
   */
  hasActionsMenu?: (agentId: string) => boolean;
  /** When provided, the footer offers "Open an escalation", if the user may open one. */
  renderEscalationModal?: (props: EscalationModalRenderProps) => React.ReactNode;
  /** When provided, the Actions menu offers "Delete investigation", if the user may delete it. */
  renderDeleteModal?: (props: DeleteInvestigationModalRenderProps) => React.ReactNode;
  context?: InvestigationDetailsFlyoutContext;
}

/** The investigation flyout's header and footer, for Agent Builder to render. */
export const useInvestigationDetailsFlyout = (
  {
    conversation,
    isOpenedFromChat,
    refetchConversation,
    deleteConversation,
  }: ConversationTemplateDetailsFlyoutHookProps,
  {
    renderAssignees,
    renderStatus,
    renderSeverity,
    renderLiveState,
    onOpenChat,
    hasActionsMenu: hasActionsMenuForAgent,
    renderEscalationModal,
    renderDeleteModal,
    context,
  }: InvestigationDetailsFlyoutOptions
): Descriptor => {
  const useCanOpenEscalation = context?.useCanOpenEscalation ?? useNoEscalationGate;
  const canOpenEscalation = useCanOpenEscalation();
  const useCanDeleteInvestigation = context?.useCanDeleteInvestigation ?? useNoDelete;
  const canDelete = useCanDeleteInvestigation();
  const useTitle = context?.useTitle ?? useConversationTitle;
  const title = useTitle({ conversationId: conversation.id, title: conversation.title });
  const footerModals = useContext(FooterModalContext);

  const investigation = useMemo(() => conversationToInvestigation(conversation), [conversation]);
  useEffect(() => {
    footerModals?.showInvestigation(investigation);
  }, [footerModals, investigation]);
  const conversationId = conversation.id;
  const isClosed = investigation.status === 'closed';

  // The menu's Close and Open go through the header's status toggle, so the toggle shows the
  // change loading, and confirms, reports and refetches it as when it is used itself. They are
  // offered while the toggle has registered, which it does once it has loaded, for a user who may
  // change the status.
  const [statusChange, setStatusChange] = useState<StatusChangeHandle>();
  const registerStatusChange = useCallback((handle: StatusChangeHandle) => {
    setStatusChange(handle);
    return () => setStatusChange((current) => (current === handle ? undefined : current));
  }, []);
  const canOfferEscalation = Boolean(footerModals && renderEscalationModal && canOpenEscalation);
  // Not in the chat: there the header's status toggle already closes and reopens, and deleting
  // the conversation would leave the chat showing it.
  const hasActionsMenu =
    !isOpenedFromChat && (hasActionsMenuForAgent?.(conversation.agent_id) ?? false);

  const actionPanels = useMemo<FlyoutFooterMenuPanel[]>(() => {
    if (!hasActionsMenu || !footerModals) {
      return [];
    }
    const items: FlyoutFooterMenuItem[] = [];
    if (canOfferEscalation) {
      items.push({
        key: 'openEscalation',
        icon: 'document',
        name: ACTIONS_TRANSLATIONS.buttons.openEscalation,
        onClick: () => footerModals.open({ kind: 'escalation', mode: 'create' }),
        'data-test-subj': 'investigationFlyoutOpenEscalation',
      });
    }
    if (statusChange) {
      // Until the change is read back, `isClosed` still names the old status, so the item it
      // offers would ask for the change again.
      const { changeStatus, isChanging } = statusChange;
      items.push(
        isClosed
          ? {
              key: 'reopen',
              icon: 'refresh',
              name: ACTIONS_TRANSLATIONS.buttons.reopen,
              disabled: isChanging,
              onClick: () => changeStatus('open'),
              'data-test-subj': 'investigationFlyoutReopen',
            }
          : {
              key: 'close',
              icon: 'check',
              name: ACTIONS_TRANSLATIONS.buttons.close,
              disabled: isChanging,
              onClick: () => changeStatus('closed'),
              'data-test-subj': 'investigationFlyoutClose',
            }
      );
    }
    if (canDelete && renderDeleteModal && deleteConversation) {
      if (items.length > 0) {
        items.push({ key: 'deleteSeparator', isSeparator: true });
      }
      items.push({
        key: 'delete',
        icon: 'trash',
        color: 'danger',
        name: ACTIONS_TRANSLATIONS.buttons.delete,
        onClick: () => footerModals.open({ kind: 'delete', onDelete: deleteConversation }),
        'data-test-subj': 'investigationFlyoutDelete',
      });
    }
    return items.length > 0 ? [{ id: 0, items }] : [];
  }, [
    canDelete,
    canOfferEscalation,
    deleteConversation,
    footerModals,
    hasActionsMenu,
    isClosed,
    renderDeleteModal,
    statusChange,
  ]);
  const statusNode = renderStatus?.({
    conversationId,
    templateId: 'investigation',
    status: investigation.status,
    refetchConversation,
    // Only a flyout with the Actions menu has anything to ask the toggle.
    ...(hasActionsMenu && { registerStatusChange }),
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
      ...(actionPanels.length > 0 && {
        primaryMenu: {
          label: ACTIONS_TRANSLATIONS.buttons.actions,
          panels: actionPanels,
          'data-test-subj': 'investigationFlyoutActions',
        },
      }),
      ...(!hasActionsMenu &&
        canOfferEscalation &&
        footerModals && {
          primary: {
            iconType: 'document',
            label: ACTIONS_TRANSLATIONS.buttons.openEscalation,
            onClick: () => footerModals.open({ kind: 'escalation', mode: 'create' }),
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
  { conversation, refetchConversation }: ConversationTemplateDetailsFlyoutHookProps,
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
  const { renderEscalationModal, renderDeleteModal, context } = options;
  const ContextProvider = context?.Provider;
  const Provider = ({ children }: { children: React.ReactNode }) => {
    const content =
      renderEscalationModal || renderDeleteModal ? (
        <FooterModalHost
          renderEscalationModal={renderEscalationModal}
          renderDeleteModal={renderDeleteModal}
        >
          {children}
        </FooterModalHost>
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
