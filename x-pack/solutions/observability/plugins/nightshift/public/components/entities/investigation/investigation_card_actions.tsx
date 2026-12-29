/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import React, { useCallback, useMemo, useState } from 'react';
import { useHistory } from 'react-router-dom';
import {
  copyToClipboard,
  EuiButtonIcon,
  EuiConfirmModal,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPopover,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import {
  EscalationModalBoundary,
  LazyConnectedCloseInvestigationModal,
  useCanManageInvestigations,
  useOpenInChat,
  useSetInvestigationStatus,
} from '@kbn/agentic-investigations-plugin/public';
import {
  getInvestigationFailure,
  INVESTIGATION_TEMPLATE_ID,
  type InvestigationSummary,
} from '@kbn/agentic-investigations-plugin/common';
import type { Investigation } from '@kbn/agentic-investigations-common';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { useQueryClient } from '@kbn/react-query';
import { getFlyoutShareUrlAriaLabel } from '../../ui/flyout_share_url_button';
import {
  buildNightshiftInvestigationFlyoutShareUrl,
  clearNightshiftInvestigationIdParam,
  getNightshiftInvestigationIdFromSearch,
  setNightshiftInvestigationIdParam,
} from '../../../common/url_params';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { useRetryInvestigation } from '../../../data/investigations/retry_investigation';
import { NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY } from '../../../data/investigations/use_fetch_investigations';
import { useKibana } from '../../../hooks/use_kibana';

/** Investigations are Agent Builder conversations; this public API deletes one. */
const AGENT_BUILDER_CONVERSATIONS_URL = '/api/agent_builder/conversations';
const AGENT_BUILDER_PUBLIC_API_VERSION = '2023-10-31';

const copyLinkLabel = i18n.translate('xpack.nightshift.investigations.cardCopyLinkLabel', {
  defaultMessage: 'Copy link',
});

const deleteLabel = i18n.translate('xpack.nightshift.investigations.cardDeleteLabel', {
  defaultMessage: 'Delete',
});

const closeLabel = i18n.translate('xpack.nightshift.investigations.cardCloseLabel', {
  defaultMessage: 'Close',
});

const openLabel = i18n.translate('xpack.nightshift.investigations.cardOpenLabel', {
  defaultMessage: 'Open',
});

const openInChatLabel = i18n.translate('xpack.nightshift.investigations.cardOpenInChatLabel', {
  defaultMessage: 'Open chat',
});

const retryLabel = i18n.translate('xpack.nightshift.investigations.cardRetryLabel', {
  defaultMessage: 'Retry',
});

const openMenuLabel = i18n.translate('xpack.nightshift.investigations.cardOpenMenuLabel', {
  defaultMessage: 'Open actions menu',
});

/**
 * The flyout's close modal reads only the investigation's id, so the card hands it the few fields
 * it has instead of loading the full investigation.
 */
const toCloseModalInvestigation = ({
  id,
  title,
  created_at: createdAt,
}: InvestigationSummary): Investigation => ({
  id,
  conversationId: id,
  template_id: INVESTIGATION_TEMPLATE_ID,
  title,
  createdAt,
  worker_execution_ids: [],
  assignees: [],
  pendingProposalCount: 0,
  events: [],
});

export interface InvestigationCardActionsProps {
  investigation: InvestigationSummary;
  /** The assignee avatars and picker, shown before the divider. */
  assignees?: React.ReactNode;
  /** Where the card is shown, for click telemetry. */
  ebtElement?: (typeof NIGHTSHIFT_EBT_ELEMENTS)[keyof typeof NIGHTSHIFT_EBT_ELEMENTS];
}

/**
 * Trailing controls for a Nightshift investigation list card: the assignees, open in chat (the
 * Agent Builder sidebar, like the flyout footer) and an overflow menu with Copy link (same share URL /
 * link icon as the investigation flyout menu action), Delete for Agent Builder admins, and Close /
 * Open for users who can manage investigations. Close opens the same confirmation as the flyout.
 */
export const InvestigationCardActions = ({
  investigation,
  assignees,
  ebtElement = NIGHTSHIFT_EBT_ELEMENTS.INVESTIGATIONS_LIST,
}: InvestigationCardActionsProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { application, http, notifications } = useKibana().services;
  const queryClient = useQueryClient();
  const history = useHistory();
  // Investigations are public conversations owned by the Nightshift service account, which Agent
  // Builder lets only its admins delete.
  const canDelete = Boolean(application.capabilities.agentBuilder?.isAdmin);
  const canManage = useCanManageInvestigations();
  const { mutateAsync: setInvestigationStatus } = useSetInvestigationStatus();
  const { getChatHref, openChat } = useOpenInChat();
  const { retry, isRetrying } = useRetryInvestigation();
  // A run that recorded nothing has no output to assign or chat about: the row offers a retry.
  const canRetry = canManage && getInvestigationFailure(investigation) === 'failed';
  const isClosed = investigation.metadata.status === 'closed';
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isCloseModalOpen, setIsCloseModalOpen] = useState(false);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const deleteConfirmTitleId = useGeneratedHtmlId({ prefix: 'nightshiftDeleteInvestigation' });

  const chatHref = getChatHref(investigation.id, investigation.agent_id);
  const handleOpenChat = useCallback(
    (event: React.MouseEvent<HTMLAnchorElement | HTMLButtonElement>) => {
      // Let modified / middle clicks fall through so the href can open in a new tab.
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      openChat(investigation.id, investigation.agent_id);
    },
    [investigation.agent_id, investigation.id, openChat]
  );

  const handleCopyLink = useCallback(() => {
    const copied = copyToClipboard(buildNightshiftInvestigationFlyoutShareUrl(investigation.id));
    if (copied) {
      notifications.toasts.addSuccess({
        // Same confirmation the investigation flyout share action uses.
        title: i18n.translate('xpack.nightshift.flyout.shareUrlSuccess', {
          defaultMessage: 'Copied link to clipboard',
        }),
      });
    }
  }, [investigation.id, notifications.toasts]);

  const refreshInvestigations = useCallback(() => {
    // Covers the home page sections, their severity counts, and the onboarding trial investigation.
    void queryClient.invalidateQueries({ queryKey: NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY });
  }, [queryClient]);

  const handleCloseModalDismiss = useCallback(() => {
    setIsCloseModalOpen(false);
    refreshInvestigations();
  }, [refreshInvestigations]);

  const handleReopen = useCallback(async () => {
    try {
      await setInvestigationStatus({ investigationId: investigation.id, body: { status: 'open' } });
      notifications.toasts.addSuccess({
        title: i18n.translate('xpack.nightshift.investigations.cardOpenSuccess', {
          defaultMessage: 'Investigation reopened',
        }),
      });
    } catch (error) {
      notifications.toasts.addError(error as Error, {
        title: i18n.translate('xpack.nightshift.investigations.cardOpenError', {
          defaultMessage: 'Could not reopen the investigation',
        }),
      });
    } finally {
      refreshInvestigations();
    }
  }, [investigation.id, notifications.toasts, refreshInvestigations, setInvestigationStatus]);

  const handleDelete = useCallback(async () => {
    setIsDeleteConfirmOpen(false);
    // The page opens the conversation flyout for `?investigationId=`. Deselect the investigation
    // first so the flyout closes quietly instead of polling a deleted conversation (404 toast).
    const wasSelected =
      getNightshiftInvestigationIdFromSearch(history.location.search) === investigation.id;
    if (wasSelected) {
      const params = new URLSearchParams(history.location.search);
      clearNightshiftInvestigationIdParam(params);
      history.replace({ search: params.toString() });
    }
    try {
      await http.delete(
        `${AGENT_BUILDER_CONVERSATIONS_URL}/${encodeURIComponent(investigation.id)}`,
        { version: AGENT_BUILDER_PUBLIC_API_VERSION }
      );
      notifications.toasts.addSuccess({
        title: i18n.translate('xpack.nightshift.investigations.cardDeleteSuccess', {
          defaultMessage: 'Investigation deleted',
        }),
      });
    } catch (error) {
      if (wasSelected) {
        // Still exists: select it again so the flyout reopens.
        const params = new URLSearchParams(history.location.search);
        setNightshiftInvestigationIdParam(params, investigation.id);
        history.replace({ search: params.toString() });
      }
      notifications.toasts.addError(error as Error, {
        title: i18n.translate('xpack.nightshift.investigations.cardDeleteError', {
          defaultMessage: 'Could not delete the investigation',
        }),
      });
    } finally {
      refreshInvestigations();
    }
  }, [history, http, investigation.id, notifications.toasts, refreshInvestigations]);

  const menuItems = useMemo(
    () => [
      <EuiContextMenuItem
        key="copyLink"
        icon="link"
        aria-label={getFlyoutShareUrlAriaLabel()}
        onClick={() => {
          setIsMenuOpen(false);
          handleCopyLink();
        }}
        data-test-subj="nightshiftInvestigationCardCopyLink"
      >
        {copyLinkLabel}
      </EuiContextMenuItem>,
      ...(canManage
        ? [
            isClosed ? (
              <EuiContextMenuItem
                key="open"
                icon="refresh"
                onClick={() => {
                  setIsMenuOpen(false);
                  void handleReopen();
                }}
                data-test-subj="nightshiftInvestigationCardOpen"
                {...getEbtProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.OPEN_INVESTIGATION,
                  element: ebtElement,
                })}
              >
                {openLabel}
              </EuiContextMenuItem>
            ) : (
              <EuiContextMenuItem
                key="close"
                icon="check"
                onClick={() => {
                  setIsMenuOpen(false);
                  setIsCloseModalOpen(true);
                }}
                data-test-subj="nightshiftInvestigationCardClose"
                {...getEbtProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.CLOSE_INVESTIGATION,
                  element: ebtElement,
                })}
              >
                {closeLabel}
              </EuiContextMenuItem>
            ),
          ]
        : []),
      ...(canDelete
        ? [
            <EuiContextMenuItem
              key="delete"
              icon="trash"
              color="danger"
              onClick={() => {
                setIsMenuOpen(false);
                setIsDeleteConfirmOpen(true);
              }}
              data-test-subj="nightshiftInvestigationCardDelete"
              {...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.DELETE_INVESTIGATION,
                element: ebtElement,
              })}
            >
              {deleteLabel}
            </EuiContextMenuItem>,
          ]
        : []),
    ],
    [canDelete, canManage, ebtElement, handleCopyLink, handleReopen, isClosed]
  );

  return (
    <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
      {canRetry ? (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={retryLabel} disableScreenReaderOutput>
            <EuiButtonIcon
              size="s"
              color="text"
              iconType="refresh"
              aria-label={retryLabel}
              isDisabled={isRetrying}
              onClick={() => retry(investigation.id)}
              data-test-subj="nightshiftInvestigationCardRetry"
              {...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.RETRY_INVESTIGATION,
                element: ebtElement,
              })}
            />
          </EuiToolTip>
        </EuiFlexItem>
      ) : (
        <>
          {assignees != null && (
            <EuiFlexItem
              grow={false}
              data-test-subj="nightshiftInvestigationCardAssignees"
              // The list item around the card is tagged "view investigation", which a click here is not.
              {...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.ASSIGN_INVESTIGATION,
                element: ebtElement,
              })}
            >
              {assignees}
            </EuiFlexItem>
          )}
          <span
            aria-hidden="true"
            css={css({
              width: '1px',
              height: euiTheme.size.base,
              background: euiTheme.colors.backgroundLightText,
              marginLeft: euiTheme.size.s,
              marginRight: euiTheme.size.xs,
            })}
          />
          <EuiFlexItem grow={false}>
            <EuiToolTip content={openInChatLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                size="s"
                color="text"
                iconType="productAgent"
                aria-label={openInChatLabel}
                href={chatHref}
                onClick={handleOpenChat}
                data-test-subj="nightshiftInvestigationCardOpenInChat"
                {...getEbtProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.OPEN_IN_CHAT,
                  element: ebtElement,
                })}
              />
            </EuiToolTip>
          </EuiFlexItem>
        </>
      )}
      <EuiFlexItem grow={false}>
        <EuiPopover
          aria-label={openMenuLabel}
          anchorPosition="downRight"
          panelPaddingSize="none"
          panelStyle={{ minWidth: 220 }}
          isOpen={isMenuOpen}
          closePopover={() => setIsMenuOpen(false)}
          button={
            <EuiToolTip content={openMenuLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                size="s"
                color="text"
                iconType="ellipsis"
                aria-label={openMenuLabel}
                onClick={() => setIsMenuOpen((open) => !open)}
                data-test-subj="nightshiftInvestigationCardActions"
              />
            </EuiToolTip>
          }
        >
          <EuiContextMenuPanel items={menuItems} />
        </EuiPopover>
        {isCloseModalOpen && (
          <EscalationModalBoundary inline>
            <LazyConnectedCloseInvestigationModal
              investigation={toCloseModalInvestigation(investigation)}
              onClose={handleCloseModalDismiss}
            />
          </EscalationModalBoundary>
        )}
        {isDeleteConfirmOpen && (
          <EuiConfirmModal
            aria-labelledby={deleteConfirmTitleId}
            titleProps={{ id: deleteConfirmTitleId }}
            title={i18n.translate('xpack.nightshift.investigations.cardDeleteConfirmTitle', {
              defaultMessage: 'Delete investigation?',
            })}
            onCancel={() => setIsDeleteConfirmOpen(false)}
            onConfirm={handleDelete}
            cancelButtonText={i18n.translate('xpack.nightshift.investigations.cardDeleteCancel', {
              defaultMessage: 'Cancel',
            })}
            confirmButtonText={deleteLabel}
            confirmButtonProps={getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.CONFIRM_DELETE_INVESTIGATION,
              element: ebtElement,
            })}
            buttonColor="danger"
            defaultFocusedButton="cancel"
            data-test-subj="nightshiftInvestigationCardDeleteConfirm"
          >
            <EuiText size="s">
              <p>
                {i18n.translate('xpack.nightshift.investigations.cardDeleteConfirmBody', {
                  defaultMessage:
                    '"{title}" and its conversation will be permanently deleted. This cannot be undone.',
                  values: { title: investigation.title },
                })}
              </p>
            </EuiText>
          </EuiConfirmModal>
        )}
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
