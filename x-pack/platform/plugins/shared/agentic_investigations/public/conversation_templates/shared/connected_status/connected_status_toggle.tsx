/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import { StatusToggle } from '@kbn/agentic-investigations-common';
import { queryKeys as platformQueryKeys } from '@kbn/proposals-plugin/public';
import type { DismissReason } from '@kbn/proposals-common';
import type { StatusSlotRenderProps } from '@kbn/agentic-investigations-common';
import {
  useSetInvestigationStatus,
  useInvestigationClosePreview,
} from '../../../investigations/hooks/use_investigations_api';
import {
  useSetEscalationStatus,
  useEscalationClosePreview,
} from '../../../escalations/hooks/use_escalations_api';
import { escalationQueryKeys } from '../../../escalations/query_keys';
import type {
  InvestigationClosePreviewResponse,
  EscalationClosePreviewResponse,
} from '../../../../common';
import { useCanManageInvestigations } from '../../../investigations/hooks/use_can_manage_investigations';
import { useCanManageEscalations } from '../../../escalations/hooks/use_escalation_privileges';
import { statusSignal } from './status_signal';
import { useSettleDeclinedProposals } from './use_settle_declined_proposals';
import { getCloseErrorCode, isKnownCloseError, isPartialCloseError } from './close_error_codes';
import { CloseInvestigationModal } from '../close_confirmation/close_investigation_modal';
import { useSkipCloseConfirmation } from '../close_confirmation/use_skip_close_confirmation';
import { CloseEscalationModal } from '../close_confirmation/close_escalation_modal';
import * as i18n from '../close_confirmation/translations';

export type ConnectedStatusToggleProps = StatusSlotRenderProps;

// ---------------------------------------------------------------------------
// Investigation close modal container
// ---------------------------------------------------------------------------

interface InvestigationCloseContainerProps {
  conversationId: string;
  isMutating: boolean;
  onClose: () => void;
  onConfirm: (params: {
    dismissReason?: DismissReason;
    rationale?: string;
    preview: InvestigationClosePreviewResponse;
  }) => Promise<void> | void;
  /**
   * Called when a close that asked the user nothing failed anyway. The callouts the modal would
   * have shown have nowhere to appear, so the host reports the failure and ends the attempt —
   * leaving it silent would also leave the trigger stuck mid-close.
   */
  onSkippedCloseFailed: () => void;
}

/**
 * Mounts the close preview hook and renders the investigation modal.
 * Rendered only when the close is triggered, so every trigger starts a fresh fetch. The modal
 * itself only appears when the close needs something from the user — see
 * `useSkipCloseConfirmation`.
 */
const InvestigationCloseContainer: React.FC<InvestigationCloseContainerProps> = ({
  conversationId,
  isMutating,
  onClose,
  onConfirm,
  onSkippedCloseFailed,
}) => {
  const [targetsChanged, setTargetsChanged] = useState(false);
  const [closeError, setCloseError] = useState<{
    kind: 'dismiss_failed';
    count: number;
  } | null>(null);

  const {
    data: previewData,
    isFetching,
    isError,
    refetch,
  } = useInvestigationClosePreview(conversationId, {
    enabled: true,
  });

  // Set by `confirmWithoutReason` so the catch below knows no modal is on screen to report into.
  const wasSkipped = useRef(false);

  const handleConfirm = useCallback(
    async (params: { dismissReason?: DismissReason; rationale?: string }) => {
      if (!previewData) return;
      setCloseError(null);
      try {
        await onConfirm({ ...params, preview: previewData });
      } catch (err) {
        if (wasSkipped.current) {
          onSkippedCloseFailed();
          return;
        }
        const code = getCloseErrorCode(err);
        if (code === 'close_targets_changed') {
          setTargetsChanged(true);
          refetch();
        } else if (code === 'proposal_dismiss_failed') {
          const ids =
            (err as unknown as { body?: { attributes?: { failed_proposal_ids?: string[] } } }).body
              ?.attributes?.failed_proposal_ids ?? [];
          setCloseError({ kind: 'dismiss_failed', count: ids.length });
          refetch();
        }
        // Other known codes (escalation_close_incomplete, linked_investigation_unavailable)
        // are not expected here (investigation-only container), but we still re-throw so
        // the outer onError in executeCloseInvestigation can handle them.
      }
    },
    [onConfirm, onSkippedCloseFailed, previewData, refetch]
  );

  const confirmWithoutReason = useCallback(() => {
    wasSkipped.current = true;
    void handleConfirm({});
  }, [handleConfirm]);
  const { isSkipped } = useSkipCloseConfirmation({
    preview: previewData,
    loadError: isError && !previewData,
    confirm: confirmWithoutReason,
  });

  if (isSkipped) return null;

  return (
    <CloseInvestigationModal
      preview={previewData}
      isRefreshing={isFetching}
      targetsChanged={targetsChanged}
      loadError={isError && !previewData}
      onRetry={() => void refetch()}
      closeErrorKind={closeError?.kind}
      closeErrorCount={closeError?.count}
      onClose={onClose}
      onConfirm={handleConfirm}
      isLoading={isMutating}
    />
  );
};

// ---------------------------------------------------------------------------
// Escalation close modal container
// ---------------------------------------------------------------------------

interface EscalationCloseContainerProps {
  conversationId: string;
  isMutating: boolean;
  onClose: () => void;
  onConfirm: (params: {
    dismissReason?: DismissReason;
    rationale?: string;
    preview: EscalationClosePreviewResponse;
  }) => Promise<void> | void;
}

/**
 * Mounts the close preview hook and renders the escalation modal.
 * Rendered only when the modal is open, so every open starts a fresh fetch.
 */
const EscalationCloseContainer: React.FC<EscalationCloseContainerProps> = ({
  conversationId,
  isMutating,
  onClose,
  onConfirm,
}) => {
  const [targetsChanged, setTargetsChanged] = useState(false);
  const [closeError, setCloseError] = useState<{
    kind: 'dismiss_failed' | 'escalation_incomplete';
    count: number;
  } | null>(null);

  const {
    data: previewData,
    isFetching,
    isError,
    refetch,
  } = useEscalationClosePreview(conversationId, { enabled: true });

  const handleConfirm = useCallback(
    async (params: { dismissReason?: DismissReason; rationale?: string }) => {
      if (!previewData) return;
      setCloseError(null);
      try {
        await onConfirm({ ...params, preview: previewData });
      } catch (err) {
        const code = getCloseErrorCode(err);
        if (code === 'close_targets_changed') {
          setTargetsChanged(true);
          refetch();
        } else if (code === 'escalation_close_incomplete') {
          const attrs = (
            err as unknown as { body?: { attributes?: { skipped_investigation_ids?: string[] } } }
          ).body?.attributes;
          setCloseError({
            kind: 'escalation_incomplete',
            count: attrs?.skipped_investigation_ids?.length ?? 1,
          });
          refetch();
        } else if (code === 'proposal_dismiss_failed') {
          const ids =
            (err as unknown as { body?: { attributes?: { failed_proposal_ids?: string[] } } }).body
              ?.attributes?.failed_proposal_ids ?? [];
          setCloseError({ kind: 'dismiss_failed', count: ids.length });
          refetch();
        } else if (code === 'linked_investigation_unavailable') {
          // The preview will now surface unavailable_investigation_ids.
          refetch();
        }
      }
    },
    [onConfirm, previewData, refetch]
  );

  return (
    <CloseEscalationModal
      preview={previewData}
      isRefreshing={isFetching}
      targetsChanged={targetsChanged}
      loadError={isError && !previewData}
      onRetry={() => void refetch()}
      closeErrorKind={closeError?.kind}
      closeErrorCount={closeError?.count}
      unavailableInvestigationIds={previewData?.unavailable_investigation_ids}
      onClose={onClose}
      onConfirm={handleConfirm}
      isLoading={isMutating}
    />
  );
};

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

/**
 * Wraps `StatusToggle` with the real HTTP mutations and confirmation modals.
 * Registered as `renderStatus` in both investigation and escalation template UIs.
 */
export const ConnectedStatusToggle: React.FC<ConnectedStatusToggleProps> = ({
  conversationId,
  templateId,
  status,
  refetchConversation,
  registerStatusChange,
}) => {
  const { services } = useKibana<CoreStart>();
  const queryClient = useQueryClient();
  const manageEscalations = useCanManageEscalations();
  const manageInvestigations = useCanManageInvestigations();

  // Closing an escalation requires both manage-escalations and manage-investigations.
  const canToggle =
    templateId === 'escalation' ? manageEscalations && manageInvestigations : manageInvestigations;

  const [showCloseModal, setShowCloseModal] = useState(false);
  // The status mutation succeeded, but the refetched conversation may not show it yet.
  const [isRefreshing, setIsRefreshing] = useState(false);
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const setInvestigationStatus = useSetInvestigationStatus();
  const setEscalationStatus = useSetEscalationStatus();

  const isMutating = setInvestigationStatus.isLoading || setEscalationStatus.isLoading;

  const invalidateAll = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: escalationQueryKeys.all });
    void queryClient.invalidateQueries({ queryKey: platformQueryKeys.proposals.all });
  }, [queryClient]);

  const settleDeclinedProposals = useSettleDeclinedProposals();

  const refreshConversation = useCallback(async () => {
    if (!refetchConversation) return;
    setIsRefreshing(true);
    try {
      await refetchConversation();
    } finally {
      if (isMounted.current) {
        setIsRefreshing(false);
      }
    }
  }, [refetchConversation]);

  const handleSuccess = useCallback(
    (failedProposalIds: string[], dismissedProposalIds: string[] = []) => {
      if (dismissedProposalIds.length > 0) {
        // Proposals are refreshed once their declines land, so the cards read `Declining`
        // rather than flipping back to pending on an early refetch.
        queryClient.invalidateQueries({ queryKey: escalationQueryKeys.all });
        settleDeclinedProposals(dismissedProposalIds);
      } else {
        invalidateAll();
        statusSignal.bump();
      }
      void refreshConversation();

      const isClosing = status !== 'closed';
      const successMsg = isClosing
        ? templateId === 'escalation'
          ? i18n.CLOSE_ESCALATION_SUCCESS
          : i18n.CLOSE_INVESTIGATION_SUCCESS
        : templateId === 'escalation'
          ? i18n.REOPEN_ESCALATION_SUCCESS
          : i18n.REOPEN_INVESTIGATION_SUCCESS;

      services.notifications?.toasts.addSuccess(successMsg);

      if (failedProposalIds.length > 0) {
        services.notifications?.toasts.addWarning(i18n.PARTIAL_PROPOSAL_DISMISS_WARNING);
      }
    },
    [
      invalidateAll,
      queryClient,
      refreshConversation,
      services,
      settleDeclinedProposals,
      status,
      templateId,
    ]
  );

  const handleError = useCallback(() => {
    services.notifications?.toasts.addDanger(i18n.STATUS_CHANGE_ERROR);
  }, [services]);

  const executeCloseInvestigation = useCallback(
    ({
      dismissReason,
      rationale,
      preview,
    }: {
      dismissReason?: DismissReason;
      rationale?: string;
      preview: InvestigationClosePreviewResponse;
    }): Promise<void> => {
      return new Promise((resolve, reject) => {
        setInvestigationStatus.mutate(
          {
            investigationId: conversationId,
            body: {
              status: 'closed',
              dismiss_reason: dismissReason,
              rationale,
              expected_proposal_ids: preview.pending_proposals.map((p) => p.id),
            },
          },
          {
            onSuccess: (result) => {
              setShowCloseModal(false);
              handleSuccess(result.failed_proposal_ids, result.dismissed_proposal_ids);
              resolve();
            },
            onError: (err) => {
              if (isKnownCloseError(err)) {
                // Let the container handle typed close errors — keep modal open.
                // For partial outcomes (some proposals already dismissed), also invalidate.
                if (isPartialCloseError(err)) {
                  invalidateAll();
                  statusSignal.bump();
                  refetchConversation?.();
                }
                reject(err);
              } else {
                setShowCloseModal(false);
                handleError();
                resolve();
              }
            },
          }
        );
      });
    },
    [
      conversationId,
      handleError,
      handleSuccess,
      invalidateAll,
      refetchConversation,
      setInvestigationStatus,
    ]
  );

  const executeCloseEscalation = useCallback(
    ({
      dismissReason,
      rationale,
      preview,
    }: {
      dismissReason?: DismissReason;
      rationale?: string;
      preview: EscalationClosePreviewResponse;
    }): Promise<void> => {
      const allProposalIds = preview.open_investigations.flatMap((inv) =>
        inv.pending_proposals.map((p) => p.id)
      );
      const openInvestigationIds = preview.open_investigations.map((inv) => inv.id);

      return new Promise((resolve, reject) => {
        setEscalationStatus.mutate(
          {
            escalationId: conversationId,
            body: {
              status: 'closed',
              dismiss_reason: dismissReason,
              rationale,
              expected_proposal_ids: allProposalIds,
              expected_investigation_ids: openInvestigationIds,
            },
          },
          {
            onSuccess: (result) => {
              setShowCloseModal(false);
              handleSuccess(result.failed_proposal_ids, result.dismissed_proposal_ids);
              resolve();
            },
            onError: (err) => {
              if (isKnownCloseError(err)) {
                // Let the container handle typed close errors — keep modal open.
                // For partial outcomes (some investigations already closed), also invalidate.
                if (isPartialCloseError(err)) {
                  invalidateAll();
                  statusSignal.bump();
                  refetchConversation?.();
                }
                reject(err);
              } else {
                setShowCloseModal(false);
                handleError();
                resolve();
              }
            },
          }
        );
      });
    },
    [
      conversationId,
      handleError,
      handleSuccess,
      invalidateAll,
      refetchConversation,
      setEscalationStatus,
    ]
  );

  const handleToggle = useCallback(
    (newStatus: 'open' | 'closed') => {
      if (newStatus === 'closed') {
        setShowCloseModal(true);
      } else {
        // Reopening — no confirmation needed.
        if (templateId === 'investigation') {
          setInvestigationStatus.mutate(
            { investigationId: conversationId, body: { status: 'open' } },
            {
              onSuccess: () => handleSuccess([]),
              onError: handleError,
            }
          );
        } else {
          setEscalationStatus.mutate(
            { escalationId: conversationId, body: { status: 'open' } },
            {
              onSuccess: () => handleSuccess([]),
              onError: handleError,
            }
          );
        }
      }
    },
    [
      conversationId,
      handleError,
      handleSuccess,
      setEscalationStatus,
      setInvestigationStatus,
      templateId,
    ]
  );

  // Close and Open asked for elsewhere in the flyout, such as its Actions menu, run as a click here,
  // so this toggle shows them loading. The handle is registered again only when `isChanging`
  // changes, since the flyout re-renders on every registration; its handler runs the latest
  // `handleToggle`, and nothing while a change is still being saved or read back.
  const isChanging = isMutating || isRefreshing;
  const handleToggleRef = useRef(handleToggle);
  useEffect(() => {
    handleToggleRef.current = handleToggle;
  });
  useEffect(() => {
    if (!canToggle || !registerStatusChange) return;
    return registerStatusChange({
      isChanging,
      changeStatus: (newStatus) => {
        if (!isChanging) {
          handleToggleRef.current(newStatus);
        }
      },
    });
  }, [canToggle, isChanging, registerStatusChange]);

  return (
    <>
      <StatusToggle
        status={status}
        onChange={handleToggle}
        isLoading={isMutating || isRefreshing}
        isDisabled={!canToggle}
        data-test-subj="connectedStatusToggle"
      />

      {/* Modal containers are mounted only when open so every open starts a fresh fetch. */}
      {showCloseModal && templateId === 'investigation' && (
        <InvestigationCloseContainer
          conversationId={conversationId}
          isMutating={isMutating}
          onClose={() => setShowCloseModal(false)}
          onConfirm={executeCloseInvestigation}
          onSkippedCloseFailed={() => {
            setShowCloseModal(false);
            handleError();
          }}
        />
      )}

      {showCloseModal && templateId === 'escalation' && (
        <EscalationCloseContainer
          conversationId={conversationId}
          isMutating={isMutating}
          onClose={() => setShowCloseModal(false)}
          onConfirm={executeCloseEscalation}
        />
      )}
    </>
  );
};
