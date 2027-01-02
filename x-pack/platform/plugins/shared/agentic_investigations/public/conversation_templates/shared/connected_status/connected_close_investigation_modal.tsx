/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import { queryKeys as platformQueryKeys } from '@kbn/proposals-plugin/public';
import type { DismissReason } from '@kbn/proposals-common';
import type { CloseInvestigationModalRenderProps } from '@kbn/agentic-investigations-common';
import { escalationQueryKeys } from '../../../escalations/query_keys';
import {
  useSetInvestigationStatus,
  useInvestigationClosePreview,
} from '../../../investigations/hooks/use_investigations_api';
import { statusSignal } from './status_signal';
import { useSettleDeclinedProposals } from './use_settle_declined_proposals';
import { getCloseErrorCode } from './close_error_codes';
import { CloseInvestigationModal } from '../close_confirmation/close_investigation_modal';
import { useSkipCloseConfirmation } from '../close_confirmation/use_skip_close_confirmation';
import * as i18n from '../close_confirmation/translations';

export interface ConnectedCloseInvestigationModalProps {
  /**
   * Lets a host that renders its own proposal queue take a declined row out of it once its
   * decision lands, rather than wait for the next refetch to see it.
   */
  dropDecidedProposal?: (proposalId: string) => Promise<void> | void;
  /**
   * Called once the investigation is closed, in place of the default success toast, so a host can
   * report the close its own way (for example with an undo action).
   */
  onClosed?: () => void;
}

/**
 * Connected wrapper for `CloseInvestigationModal` for use in the queue page and flyout footer.
 *
 * Unlike `ConnectedStatusToggle`, this component is stateless — the parent supplies `investigation`
 * and `onClose`. It fetches the close preview, calls the status mutation on confirm, invalidates
 * queries and toasts on completion.
 *
 * The modal only appears when the close needs a dismiss reason: an investigation whose pending
 * proposals all waived it closes straight away (see `useSkipCloseConfirmation`).
 *
 * The preview is always fresh (staleTime: 0, refetchInterval: 10 000) and the modal shows a
 * spinner while the first fetch is in-flight. After a successful close the dismissed proposals read
 * as `Declining` until their decisions land, then leave the host's queue when it supplies
 * `dropDecidedProposal`. On a 409 (proposals changed), the modal stays open and shows a callout
 * prompting the user to review and confirm again.
 */
export const ConnectedCloseInvestigationModal: React.FC<
  CloseInvestigationModalRenderProps & ConnectedCloseInvestigationModalProps
> = ({ investigation, onClose, dropDecidedProposal, onClosed }) => {
  const { services } = useKibana<CoreStart>();
  const queryClient = useQueryClient();
  const conversationId = investigation.conversationId ?? investigation.id;

  const [targetsChanged, setTargetsChanged] = useState(false);
  const [closeError, setCloseError] = useState<{
    kind: 'dismiss_failed';
    count: number;
  } | null>(null);

  const {
    data: previewData,
    isFetching,
    isError,
    refetch: refetchPreview,
  } = useInvestigationClosePreview(conversationId, {
    enabled: Boolean(conversationId),
  });
  const setStatus = useSetInvestigationStatus();

  const invalidateInvestigations = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: escalationQueryKeys.all });
  }, [queryClient]);

  const invalidateAll = useCallback(() => {
    invalidateInvestigations();
    queryClient.invalidateQueries({ queryKey: platformQueryKeys.proposals.all });
  }, [invalidateInvestigations, queryClient]);

  const settleDeclinedProposals = useSettleDeclinedProposals(dropDecidedProposal);

  // Set by `confirmWithoutReason` so the catch below knows no modal is on screen to report into.
  const wasSkipped = useRef(false);

  const handleConfirm = useCallback(
    async ({ dismissReason, rationale }: { dismissReason?: DismissReason; rationale?: string }) => {
      try {
        const result = await setStatus.mutateAsync({
          investigationId: conversationId,
          body: {
            status: 'closed',
            dismiss_reason: dismissReason,
            rationale,
            expected_proposal_ids: previewData?.pending_proposals.map((p) => p.id),
          },
        });
        invalidateInvestigations();
        if (onClosed) {
          onClosed();
        } else {
          services.notifications?.toasts.addSuccess(i18n.CLOSE_INVESTIGATION_SUCCESS);
        }
        if (result.failed_proposal_ids.length > 0) {
          services.notifications?.toasts.addWarning(i18n.PARTIAL_PROPOSAL_DISMISS_WARNING);
        }
        // Started before the modal unmounts so the cards never go a beat without `Declining`.
        const settled = settleDeclinedProposals(result.dismissed_proposal_ids);
        onClose();
        await settled;
      } catch (err) {
        if (wasSkipped.current) {
          // A close that asked nothing has no modal to show the callouts in, so the failure is
          // reported as a toast and the attempt ends rather than stalling out of sight.
          invalidateAll();
          statusSignal.bump();
          services.notifications?.toasts.addDanger(i18n.STATUS_CHANGE_ERROR);
          onClose();
          return;
        }
        const code = getCloseErrorCode(err);
        if (code === 'close_targets_changed') {
          // Keep the modal open, show the changed-callout and refresh the list.
          setTargetsChanged(true);
          refetchPreview();
        } else if (code === 'proposal_dismiss_failed') {
          // Some proposals were dismissed: invalidate so the queue stays fresh.
          invalidateAll();
          statusSignal.bump();
          const ids =
            (err as unknown as { body?: { attributes?: { failed_proposal_ids?: string[] } } }).body
              ?.attributes?.failed_proposal_ids ?? [];
          setCloseError({ kind: 'dismiss_failed', count: ids.length });
          refetchPreview();
        } else {
          services.notifications?.toasts.addDanger(i18n.STATUS_CHANGE_ERROR);
          onClose();
        }
      }
    },
    [
      conversationId,
      invalidateAll,
      invalidateInvestigations,
      onClose,
      onClosed,
      previewData?.pending_proposals,
      refetchPreview,
      services.notifications?.toasts,
      setStatus,
      settleDeclinedProposals,
    ]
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
      onRetry={() => refetchPreview()}
      closeErrorKind={closeError?.kind}
      closeErrorCount={closeError?.count}
      onClose={onClose}
      onConfirm={handleConfirm}
      isLoading={setStatus.isLoading}
    />
  );
};
