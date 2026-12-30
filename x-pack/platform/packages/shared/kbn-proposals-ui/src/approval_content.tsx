/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { type EuiButtonColor, useGeneratedHtmlId } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { isTodoProposal, type DismissReason } from '@kbn/proposals-common';
import type { IBasePath } from '@kbn/core-http-browser';
import { ApprovalContentHeader } from './approval_content_header';
import { ApprovalActorTime } from './approval_actor_time';
import { AlwaysAllowCheckbox } from './always_allow_checkbox';
import { DeclineReasonForm } from './decline_reason_form';
import { ApprovalContentBody } from './approval_content_body';
import { ApprovalActionDetails } from './approval_action_details';
import { ApprovalStatusCallouts } from './approval_status_callouts';
import { ApprovalContentFooter } from './approval_content_footer';
import {
  getApprovalOutcomeBadge,
  getApprovalOutcomeBanner,
  type ApprovalPhase,
} from './approval_outcome';
import { APPROVAL_MODAL_TRANSLATIONS } from './translations';
import {
  formatDateTime,
  getProposalCaption,
  getProposalDecision,
  getProposalTone,
  isProposalAborted,
  isProposalExpired,
} from './proposal_helpers';
import { ProposalCaption } from './proposal_caption';
import type { ApprovalAction, AlwaysAllowOption, DeclineParams, ApprovalProposal } from './types';

export interface ApprovalContentProps {
  /**
   * The proposal this asks for a decision on. Title, tone, comment, header caption, decision and
   * expiry are all derived from it internally, the same way for every host, rather than each host
   * computing them itself and risking a subtle divergence (as the chat card's Approve button once
   * did, styled `success` where the flyout modal's read `primary`).
   */
  proposal: ApprovalProposal;
  titleId?: string;
  /** Hides the impact in the header caption. */
  hideImpact?: boolean;
  /** Caption text for a proposal without an action type or reversibility. */
  actionTypeFallback?: string;
  /**
   * Whether this proposal's approve/decline is currently in flight. Sourced from the host's own
   * mutation cache (e.g. `useIsMutating`) rather than tracked here — a local `useState` would not
   * survive this component being unmounted and remounted mid-submission (closing and reopening
   * the modal, say), and would have no way to agree with another component showing the same
   * proposal (the flyout row this modal opened from, for instance).
   */
  isSubmitting?: 'applying' | 'declining';
  /**
   * Who is submitting right now, for the "Applying"/"Declining" banner. Falls back to a generic
   * "You" when omitted, so a host that has not wired a profile lookup still gets a coherent
   * transient state.
   */
  currentActorName?: string;
  alwaysAllow?: AlwaysAllowOption;
  /**
   * Disables the Approve/Decline actions without hiding them, so a host that only lacks
   * permission right now (rather than always) still shows the analyst what would otherwise be
   * offered.
   */
  readOnly?: boolean;
  /**
   * Approves the proposal. Label is "Approve", or "Mark as applied" for a to-do
   * (`isTodoProposal`). Disabled when expired or aborted. Omit to hide the button.
   */
  onApprove?: () => void | Promise<void>;
  /** Extra empty buttons beside Approve/Decline. */
  secondaryActions?: ApprovalAction[];
  /**
   * Built-in Decline flow: shows Decline next to the primary, then swaps in
   * `DeclineReasonForm` with Cancel/Decline. Disabled with the primary.
   */
  onDismiss?: (params: DeclineParams) => Promise<void>;
  /**
   * Re-offers a marked-applied to-do ("Mark as not applied").
   * Disabled when `readOnly`.
   */
  onReopen?: () => Promise<void>;
  /** Whether this proposal's `onReopen` is in flight. */
  isReopening?: boolean;
  /**
   * `core.http.basePath`, so the comment's in-app links (`/app/security/...`) resolve with the
   * server base path and the current space. Without it they render as authored, which breaks
   * under `server.basePath`.
   */
  basePath?: IBasePath;
  'data-test-subj'?: string;
}

/**
 * The proposal-specific approval UI, shared by the AlertZero flyout's modal and the Agent Builder
 * chat card.
 *
 * Renders as a React Fragment so it can be placed inside an `EuiModal` (by
 * {@link ApprovalModal}) or directly into a div/card (by the Agent Builder
 * proposal attachment) without adding an extra wrapping element.
 *
 * Declining is built in, driven entirely by `onDismiss`: this owns its own "view"/"declining"
 * mode, swapping the comment for `DeclineReasonForm` and the footer for Cancel/Decline, so both
 * hosts get the identical inline decline UX rather than each tracking its own mode and rendering
 * the form itself.
 *
 * The decision's async lifecycle is the host's, not this component's: `isSubmitting` and the
 * proposal's own decision together are the whole phase this renders — the badge, and the outcome
 * banner with who decided and when. This only wraps `onApprove` to surface a rejection
 * as its own banner; it holds no phase of its own, so it renders identically whether it just
 * mounted or has been open the whole time.
 *
 * Footer is omitted entirely once the proposal is decided or in a transient state — see
 * `isSettledOrTransient` below.
 */
export const ApprovalContent = memo<ApprovalContentProps>(
  ({
    proposal,
    titleId,
    hideImpact,
    actionTypeFallback,
    isSubmitting,
    currentActorName,
    alwaysAllow,
    readOnly,
    onApprove,
    secondaryActions,
    onDismiss,
    onReopen,
    isReopening = false,
    basePath,
    'data-test-subj': dataTestSubj,
  }) => {
    const generatedTitleId = useGeneratedHtmlId({ prefix: 'ApprovalContent' });
    const [actionError, setActionError] = useState<string | undefined>(undefined);
    const [mode, setMode] = useState<'view' | 'declining'>('view');
    const [dismissReason, setDismissReason] = useState<DismissReason>('no_reason');
    const [rationale, setRationale] = useState('');

    const isExpired = isProposalExpired(proposal);
    const isAborted = isProposalAborted(proposal);
    const isReplaced = proposal.supersededBy !== undefined || proposal.status === 'superseded';
    const displayMode = isReplaced ? 'view' : mode;
    const decision = getProposalDecision(proposal);
    const tone = getProposalTone(proposal);
    const isTodo = isTodoProposal(proposal);

    const readOnlyDisabledReason = readOnly
      ? APPROVAL_MODAL_TRANSLATIONS.readOnlyDisabledReason
      : undefined;

    const primaryAction: ApprovalAction | undefined = onApprove
      ? {
          label: isTodo
            ? APPROVAL_MODAL_TRANSLATIONS.markApplied
            : APPROVAL_MODAL_TRANSLATIONS.approve,
          ...(isTodo && { iconType: 'check' as const }),
          onClick: onApprove,
          color: 'primary',
          isDisabled: isReplaced || isExpired || isAborted || readOnly,
          disabledReason: readOnlyDisabledReason,
          'data-test-subj': dataTestSubj ? `${dataTestSubj}-confirm` : undefined,
        }
      : undefined;

    const startDeclining = useCallback(() => {
      setActionError(undefined);
      setMode('declining');
    }, []);

    const cancelDeclining = useCallback(() => {
      setMode('view');
      setDismissReason('no_reason');
      setRationale('');
      setActionError(undefined);
    }, []);

    const declineConfirmAction = useCallback(async () => {
      if (!onDismiss) {
        return;
      }
      await onDismiss({ dismissReason, rationale: rationale.trim() || undefined });
      setMode('view');
      setDismissReason('no_reason');
      setRationale('');
    }, [onDismiss, dismissReason, rationale]);

    // `no_reason` — the default — already counts as an explicit selection; only `other` needs
    // the free-text field, since it is the sole detail that reason carries.
    const isDeclineDisabled = dismissReason === 'other' && rationale.trim() === '';

    const resolvedPrimaryAction: ApprovalAction | undefined =
      displayMode === 'declining'
        ? {
            label: APPROVAL_MODAL_TRANSLATIONS.dismiss,
            color: 'danger',
            fill: false,
            iconType: 'cross',
            onClick: declineConfirmAction,
            isDisabled: isDeclineDisabled || primaryAction?.isDisabled,
            disabledReason: readOnlyDisabledReason,
            'data-test-subj': dataTestSubj ? `${dataTestSubj}-confirm-decline` : undefined,
          }
        : primaryAction;

    const resolvedSecondaryActions: ApprovalAction[] | undefined =
      displayMode === 'declining'
        ? [
            {
              label: APPROVAL_MODAL_TRANSLATIONS.cancelDecline,
              color: 'text',
              onClick: cancelDeclining,
              'data-test-subj': dataTestSubj ? `${dataTestSubj}-cancel-decline` : undefined,
            },
          ]
        : [
            ...(secondaryActions ?? []),
            ...(onDismiss
              ? [
                  {
                    label: APPROVAL_MODAL_TRANSLATIONS.dismiss,
                    color: 'primary' as const,
                    iconType: 'cross' as const,
                    onClick: startDeclining,
                    isDisabled: isReplaced || primaryAction?.isDisabled,
                    disabledReason: readOnlyDisabledReason,
                    'data-test-subj': dataTestSubj ? `${dataTestSubj}-dismiss` : undefined,
                  },
                ]
              : []),
          ];

    const handlePrimaryClick = useCallback(async (action: ApprovalAction) => {
      setActionError(undefined);
      try {
        await action.onClick();
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : APPROVAL_MODAL_TRANSLATIONS.actionErrorTitle
        );
      }
    }, []);

    const approvalPhase: ApprovalPhase = isReplaced
      ? 'pending'
      : decision
        ? decision.status
        : (isSubmitting ?? 'pending');

    // A replaced card stays 'pending' for the footer and banner (see `approvalPhase`), but a failed
    // attempt still has to say how it ended; replaced revisions keep no badge, since their
    // successor carries the live state.
    const isReplacedFailure = isReplaced && decision?.status === 'failed';
    const badge = getApprovalOutcomeBadge(isReplacedFailure ? 'failed' : approvalPhase);
    const banner = isReplaced ? undefined : getApprovalOutcomeBanner(approvalPhase);
    // Who decided and when, or who asked while it is in flight, then the reason if there is one.
    const bannerWhoAndWhen = APPROVAL_MODAL_TRANSLATIONS.whoAndWhenBannerDescription(
      decision?.actorName ?? currentActorName ?? APPROVAL_MODAL_TRANSLATIONS.currentActorFallback,
      decision?.decidedAt ? formatDateTime(decision.decidedAt) : undefined
    );
    const bannerSuffix =
      banner &&
      (decision?.reason ? (
        <FormattedMessage
          id="xpack.proposals.approvalModal.outcome.descriptionWithReason"
          defaultMessage="{whoAndWhen}. {reason}"
          values={{ whoAndWhen: bannerWhoAndWhen, reason: decision.reason }}
        />
      ) : (
        bannerWhoAndWhen
      ));
    const isSettledOrTransient = approvalPhase !== 'pending';

    // The footer is unmounted once a decision is in flight or made, taking the focused button
    // with it, and focus then falls to `<body>`, outside a modal's focus trap, where Escape no
    // longer reaches it. Hand focus to the outcome banner instead. Only when focus was actually
    // lost, so a host without a modal (the chat card) never has focus pulled from where the user is.
    const bannerRef = useRef<HTMLDivElement>(null);
    const wasSettledOrTransient = useRef(isSettledOrTransient);
    useEffect(() => {
      const justLeftPending = isSettledOrTransient && !wasSettledOrTransient.current;
      wasSettledOrTransient.current = isSettledOrTransient;
      if (!justLeftPending) {
        return;
      }
      const { activeElement } = document;
      if (!activeElement || activeElement === document.body) {
        bannerRef.current?.focus({ preventScroll: true });
      }
    }, [isSettledOrTransient]);

    // Only a marked-applied to-do can reopen: nothing automated ran, so undoing is safe.
    const canReopen =
      Boolean(onReopen) && isTodo && !isReplaced && approvalPhase === 'marked_applied';
    const reopenAction: ApprovalAction | undefined =
      canReopen && onReopen
        ? {
            label: APPROVAL_MODAL_TRANSLATIONS.markNotApplied,
            color: 'primary',
            iconType: 'undo',
            isDisabled: readOnly,
            disabledReason: readOnlyDisabledReason,
            isLoading: isReopening,
            onClick: async () => {
              setActionError(undefined);
              try {
                await onReopen();
              } catch (err) {
                setActionError(
                  err instanceof Error ? err.message : APPROVAL_MODAL_TRANSLATIONS.actionErrorTitle
                );
              }
            },
            'data-test-subj': dataTestSubj ? `${dataTestSubj}-reopen` : undefined,
          }
        : undefined;

    // The outcome banner says who decided and when. A decided proposal with no banner (a replaced
    // or expired one) keeps that in the header instead.
    const captionOptions = { includeRiskDetails: !isReplaced, hideImpact, actionTypeFallback };
    const headerCaption =
      !banner && decision?.actorName ? (
        <>
          {getProposalCaption(proposal) !== undefined && (
            <>
              <ProposalCaption proposal={proposal} /> •{' '}
            </>
          )}
          <ApprovalActorTime actorName={decision.actorName} at={decision.decidedAt} />
        </>
      ) : (
        getProposalCaption(proposal, captionOptions) && (
          <ProposalCaption proposal={proposal} {...captionOptions} />
        )
      );

    const defaultButtonColor: EuiButtonColor = tone === 'danger' ? 'danger' : 'primary';

    const hasFooter =
      resolvedPrimaryAction !== undefined ||
      (resolvedSecondaryActions !== undefined && resolvedSecondaryActions.length > 0);

    // Hidden once the decline is actually submitting: the banner above already reads
    // "Declining", and the footer with Cancel/Decline is gone too (via `isSettledOrTransient`) —
    // showing the form alongside a banner that says the decision is already in flight would be
    // confusing.
    const showDeclineForm = displayMode === 'declining' && isSubmitting !== 'declining';
    const contentMode = showDeclineForm ? 'declining' : 'view';

    return (
      <>
        <ApprovalContentHeader
          badge={badge}
          showStatusBadge={!isReplaced || isReplacedFailure}
          caption={headerCaption}
          title={proposal.title}
          titleId={titleId ?? generatedTitleId}
        />

        <ApprovalContentBody
          mode={contentMode}
          comment={proposal.comment}
          actionDetails={
            proposal.actionWorkflowId ? (
              <ApprovalActionDetails
                proposal={proposal}
                basePath={basePath}
                data-test-subj={dataTestSubj}
              />
            ) : undefined
          }
          banner={banner}
          bannerSuffix={bannerSuffix}
          bannerRef={bannerRef}
          actionError={actionError}
          basePath={basePath}
          data-test-subj={dataTestSubj}
        />

        {contentMode === 'view' && alwaysAllow && (
          <AlwaysAllowCheckbox
            option={alwaysAllow}
            data-test-subj={dataTestSubj ? `${dataTestSubj}-always-allow` : undefined}
          />
        )}

        {/* A replaced card's only callout is why its own attempt failed; the rest belong to the
            live successor. */}
        <ApprovalStatusCallouts
          isPending={!isReplaced && approvalPhase === 'pending'}
          previousExecutionError={proposal.previousExecutionError}
          failedAttemptError={isReplacedFailure ? proposal.executionError : undefined}
          isExpired={!isReplaced && isExpired}
          expiredReason={proposal.rationale}
          isAborted={!isReplaced && isAborted}
          abortedReason={proposal.executionError ?? proposal.rationale}
          data-test-subj={dataTestSubj}
        />

        {showDeclineForm && (
          <DeclineReasonForm
            dismissReason={dismissReason}
            rationale={rationale}
            onDismissReasonChange={setDismissReason}
            onRationaleChange={setRationale}
            data-test-subj={dataTestSubj ? `${dataTestSubj}-decline-form` : undefined}
          />
        )}

        {/* Decided/transient states name their actor in the outcome banner already — no need
            to repeat it here, so there is nothing left in the footer to show. */}
        {!isSettledOrTransient && hasFooter && (
          <ApprovalContentFooter
            secondaryActions={resolvedSecondaryActions}
            primaryAction={resolvedPrimaryAction}
            defaultButtonColor={defaultButtonColor}
            onPrimaryClick={handlePrimaryClick}
          />
        )}

        {reopenAction && (
          <ApprovalContentFooter
            secondaryActions={[reopenAction]}
            defaultButtonColor={defaultButtonColor}
            onPrimaryClick={handlePrimaryClick}
          />
        )}
      </>
    );
  }
);

ApprovalContent.displayName = 'ApprovalContent';
