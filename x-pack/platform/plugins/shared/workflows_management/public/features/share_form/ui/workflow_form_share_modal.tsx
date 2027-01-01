/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiCode,
  EuiConfirmModal,
  EuiCopy,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiHorizontalRule,
  EuiLink,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiPanel,
  EuiSkeletonText,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isHttpFetchError } from '@kbn/core-http-browser';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { useQueryClient } from '@kbn/react-query';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { WORKFLOWS_MANAGEMENT_FEATURE_ID } from '@kbn/workflows';
import { WorkflowsManagementUiActions } from '@kbn/workflows/common/privileges';
import type { WorkflowFormOfflineReason, WorkflowFormResponse } from '../../../../common/forms';
import { useKibana } from '../../../hooks/use_kibana';
import { useTelemetry } from '../../../hooks/use_telemetry';
import {
  FORM_OFFLINE_REASON_TEXT,
  getFormFixPrivilegeText,
  getFormPublishBlockText,
  getFormShareStatusView,
  isBlockingFormReason,
  WORKFLOW_FORM_API_VERSION,
  workflowFormApiPath,
  workflowFormQueryKey,
} from '../model/form_share_model';
import { useWorkflowForm } from '../model/use_workflow_form';

const NO_MANAGE_PRIVILEGE = i18n.translate('workflows.formShare.noManagePrivilege', {
  defaultMessage: 'You need the Manage forms privilege.',
});
const COPY_LINK = i18n.translate('workflows.formShare.copyLink', { defaultMessage: 'Copy link' });
const OPEN_FORM = i18n.translate('workflows.formShare.openForm', { defaultMessage: 'Open form' });
const ROTATE_TITLE = i18n.translate('workflows.formShare.rotate', {
  defaultMessage: 'Rotate link',
});
const ROTATE_DESCRIPTION = i18n.translate('workflows.formShare.rotateDescription', {
  defaultMessage: 'Get a new link. The current one stops working at once.',
});
const ROTATE_BUTTON = i18n.translate('workflows.formShare.rotateButton', {
  defaultMessage: 'Rotate',
});
const UNPUBLISH_TITLE = i18n.translate('workflows.formShare.unpublishForm', {
  defaultMessage: 'Unpublish form',
});
const UNPUBLISH_DESCRIPTION = i18n.translate('workflows.formShare.unpublishDescription', {
  defaultMessage: 'The link stops working. Publishing again brings back the same link.',
});
const UNPUBLISH = i18n.translate('workflows.formShare.unpublish', { defaultMessage: 'Unpublish' });
const PUBLISH = i18n.translate('workflows.formShare.publish', { defaultMessage: 'Publish form' });
const CANCEL = i18n.translate('workflows.formShare.cancel', { defaultMessage: 'Cancel' });

const CONFIRM = {
  rotate: {
    title: i18n.translate('workflows.formShare.rotateConfirmTitle', {
      defaultMessage: 'Rotate the link?',
    }),
    text: i18n.translate('workflows.formShare.rotateConfirmText', {
      defaultMessage: 'The current link stops working. Share the new one again.',
    }),
    confirm: ROTATE_BUTTON,
    color: 'warning',
  },
  unpublish: {
    title: i18n.translate('workflows.formShare.unpublishConfirmTitle', {
      defaultMessage: 'Unpublish the form?',
    }),
    text: i18n.translate('workflows.formShare.unpublishConfirmText', {
      defaultMessage: 'Publishing again brings back the same link. Rotate it if it leaked.',
    }),
    confirm: UNPUBLISH,
    color: 'danger',
  },
} as const;

/** Title, explanation, and the action for one share-form row. */
const ShareActionRow = ({
  title,
  description,
  actions,
  'data-test-subj': dataTestSubj,
}: {
  title: string;
  description: string;
  actions: React.ReactNode;
  'data-test-subj'?: string;
}) => {
  return (
    <EuiPanel
      hasShadow={false}
      hasBorder={false}
      color="transparent"
      borderRadius="none"
      paddingSize="m"
      data-test-subj={dataTestSubj}
    >
      <EuiFlexGroup alignItems="center" gutterSize="l" responsive={false}>
        <EuiFlexItem>
          <EuiText size="s">
            <p>
              <strong>{title}</strong>
            </p>
          </EuiText>
          <EuiText size="xs" color="subdued">
            <p>{description}</p>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>{actions}</EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};

type Action = 'publish' | 'unpublish' | 'enable' | 'disable' | 'rotate';

/** The server's message for an HTTP error, so a 403 says which privilege is missing. */
const getErrorMessage = (error: unknown): string =>
  isHttpFetchError(error)
    ? ((error.body as { message?: string } | undefined)?.message ?? error.message)
    : error instanceof Error
      ? error.message
      : String(error);

/** The risk, naming the account submissions run as. */
const ExposureWarning = ({ serviceAccountId }: { serviceAccountId?: string }) => (
  <FormattedMessage
    id="workflows.formShare.exposureWarning"
    defaultMessage="Anyone with this link can run this workflow as {account}. Share it only with the people who need it. Rotate the link if it reaches anyone else."
    values={{ account: <strong>{serviceAccountId}</strong> }}
  />
);

/** Hints as a list, then the sentence about who can follow them. */
const HintList = ({
  lines,
  note,
  noteTestSubj,
}: {
  lines: string[];
  note?: string;
  noteTestSubj: string;
}) => (
  <>
    <ul>
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
    {note && <p data-test-subj={noteTestSubj}>{note}</p>}
  </>
);

/** The blockers, then who can fix them when the current user cannot. */
const BlockersCallout = ({
  serviceAccountId,
  blockers,
  note,
}: {
  serviceAccountId?: string;
  blockers: WorkflowFormOfflineReason[];
  note?: string;
}) => (
  <KbnDangerCallout
    title={i18n.translate('workflows.formShare.blockedTitle', {
      defaultMessage: "This form can't run yet",
    })}
    data-test-subj="workflowFormShareBlockers"
    text={
      serviceAccountId && (
        <p>
          <FormattedMessage
            id="workflows.formShare.configuredAccount"
            defaultMessage="settings.run_as is {account}."
            values={{ account: <EuiCode>{serviceAccountId}</EuiCode> }}
          />
        </p>
      )
    }
  >
    <HintList
      lines={blockers.map((reason) => FORM_OFFLINE_REASON_TEXT[reason])}
      note={note}
      noteTestSubj="workflowFormShareBlockersPrivilege"
    />
  </KbnDangerCallout>
);

const OFFLINE_NOTE_TEST_SUBJ = 'workflowFormShareOfflinePrivilege';

/** Why a published form is offline. One reason reads as a sentence, more as a list. */
const OfflineCallout = ({ lines, note }: { lines: string[]; note?: string }) => {
  const [onlyLine] = lines;
  // A small callout puts its text on the title line, so the note stays inline.
  const sentence = note ? (
    <>
      {onlyLine} <span data-test-subj={OFFLINE_NOTE_TEST_SUBJ}>{note}</span>
    </>
  ) : (
    onlyLine
  );
  return (
    <KbnWarningCallout
      title={i18n.translate('workflows.formShare.offlineTitle', {
        defaultMessage: 'This form is offline',
      })}
      text={lines.length === 1 ? sentence : undefined}
      size="s"
      data-test-subj="workflowFormShareOfflineReasons"
    >
      {lines.length > 1 ? (
        <HintList lines={lines} note={note} noteTestSubj={OFFLINE_NOTE_TEST_SUBJ} />
      ) : null}
    </KbnWarningCallout>
  );
};

export interface WorkflowFormShareModalProps {
  workflowId: string;
  formId: string;
  /** The `settings.run_as` of the saved workflow, so the author knows who submissions run as. */
  serviceAccountId?: string;
  onClose: () => void;
}

export const WorkflowFormShareModal = ({
  workflowId,
  formId,
  serviceAccountId,
  onClose,
}: WorkflowFormShareModalProps) => {
  const { http, application, notifications } = useKibana().services;
  // Forms are behind a feature flag, so their privilege is not in the shared capabilities hook.
  const canManageWorkflowForms = Boolean(
    application.capabilities[WORKFLOWS_MANAGEMENT_FEATURE_ID]?.[
      WorkflowsManagementUiActions.manageForms
    ]
  );
  const queryClient = useQueryClient();
  const titleId = useGeneratedHtmlId();
  const confirmTitleId = useGeneratedHtmlId();
  const formPath = (suffix = '') => workflowFormApiPath(workflowId, formId, suffix);
  const queryKey = useMemo(() => workflowFormQueryKey(workflowId, formId), [workflowId, formId]);

  const [pending, setPending] = useState<Action>();
  const [actionError, setActionError] = useState<string>();
  const [confirming, setConfirming] = useState<'rotate' | 'unpublish'>();

  const { data: form, error: loadError, refetch } = useWorkflowForm(workflowId, formId);

  const telemetry = useTelemetry();
  const sharingViewedReported = useRef(false);
  useEffect(() => {
    if (!form || sharingViewedReported.current) return;
    sharingViewedReported.current = true;
    telemetry.reportWorkflowFormSharingViewed({ workflowId, location: 'share_modal', form });
  }, [form, telemetry, workflowId]);

  const run = useCallback(
    async (action: Action, request: () => Promise<unknown>) => {
      setPending(action);
      setActionError(undefined);
      try {
        await request();
        if (action === 'unpublish' || action === 'disable') {
          telemetry.reportWorkflowFormUnpublished({
            workflowId,
            location: 'share_modal',
            reason: action === 'disable' ? 'disabled' : 'access_removed',
          });
        }
        if (action === 'rotate') {
          telemetry.reportWorkflowFormLinkRotated({ workflowId, location: 'share_modal' });
        }
        // Wait for the new link, so Copy and Open never hand out the revoked one.
        await queryClient.invalidateQueries({ queryKey });
        // The PUT response has no offline reasons, so report the form as loaded again.
        // A failed reload keeps the status from before the change: report nothing then.
        const reloaded = queryClient.getQueryState<WorkflowFormResponse>(queryKey);
        if (
          (action === 'publish' || action === 'enable') &&
          reloaded?.status === 'success' &&
          reloaded.data
        ) {
          telemetry.reportWorkflowFormPublished({
            workflowId,
            location: 'share_modal',
            status: reloaded.data.status,
          });
        }
        if (action === 'rotate') {
          notifications.toasts.addSuccess({
            title: i18n.translate('workflows.formShare.rotatedToastTitle', {
              defaultMessage: 'Link rotated',
            }),
            text: i18n.translate('workflows.formShare.rotatedToastText', {
              defaultMessage: 'Copy the new link. The previous one stopped working.',
            }),
          });
        }
      } catch (error) {
        setActionError(getErrorMessage(error));
      } finally {
        // Enable the trigger first, so the closing confirmation can return focus to it.
        setPending(undefined);
        setConfirming(undefined);
      }
    },
    [notifications.toasts, queryClient, queryKey, telemetry, workflowId]
  );

  const cancelConfirm = () => {
    // Stay until the change settles, so its result or error is always shown.
    if (pending === undefined) setConfirming(undefined);
  };

  const setAccess = (published: boolean) =>
    run(published ? 'publish' : 'unpublish', () =>
      http.put(formPath('/access'), {
        ...WORKFLOW_FORM_API_VERSION,
        body: JSON.stringify({ access: published ? { level: 'secret_link' } : null }),
      })
    );
  const setEnabled = (enabled: boolean) =>
    run(enabled ? 'enable' : 'disable', () =>
      http.put(formPath('/enabled'), {
        ...WORKFLOW_FORM_API_VERSION,
        body: JSON.stringify({ enabled }),
      })
    );
  const rotate = () =>
    run('rotate', () => http.post(formPath('/_rotate'), WORKFLOW_FORM_API_VERSION));

  const reasons = form?.status.reasons ?? [];
  const blockers = reasons.filter(isBlockingFormReason);
  const submissionsPaused = reasons.includes('form_disabled');
  const offlineReasons = reasons.filter(
    (reason) =>
      reason !== 'no_access_level' && reason !== 'form_disabled' && !isBlockingFormReason(reason)
  );
  const offlineExplanations = offlineReasons.map((reason) => FORM_OFFLINE_REASON_TEXT[reason]);
  // The link is for people outside Kibana, so prefer the public address over the browser's.
  const absoluteUrl = form?.url
    ? new URL(form.url, http.basePath.publicBaseUrl ?? window.location.origin).href
    : '';
  const status = form ? getFormShareStatusView(form, 'modal') : undefined;

  const withManageTooltip = (button: React.ReactElement) =>
    canManageWorkflowForms ? (
      button
    ) : (
      <EuiToolTip content={NO_MANAGE_PRIVILEGE}>{button}</EuiToolTip>
    );
  // The server refuses these users, so the reason shows before the click instead of after it.
  const publishBlockText =
    canManageWorkflowForms && form ? getFormPublishBlockText(form) : undefined;
  const publishDisabled =
    !canManageWorkflowForms || publishBlockText !== undefined || pending !== undefined;
  // One sentence per modal: with the blockers when they need a save, else with the offline hints.
  const fixPrivilegeText = (hintReasons: typeof reasons) =>
    canManageWorkflowForms && form ? getFormFixPrivilegeText(form, hintReasons) : undefined;
  const blockersFixText = fixPrivilegeText(blockers);
  const offlineFixText = blockersFixText ? undefined : fixPrivilegeText(offlineReasons);

  const renderBody = () => {
    if (loadError) {
      return (
        <KbnDangerCallout
          title={i18n.translate('workflows.formShare.loadError', {
            defaultMessage: 'Unable to load the form',
          })}
          text={getErrorMessage(loadError)}
          actionProps={{
            primary: {
              children: i18n.translate('workflows.formShare.retry', { defaultMessage: 'Retry' }),
              onClick: () => refetch(),
            },
          }}
        />
      );
    }
    if (!form) {
      return <EuiSkeletonText lines={4} />;
    }
    // A form that was never published has no other place for the reason Publish is missing.
    const blockersNote =
      blockersFixText ?? (form.access == null ? publishBlockText?.publish : undefined);
    // A published form keeps its controls under the blockers, so a leaked link can be revoked.
    const blockersCallout = blockers.length > 0 && (
      <BlockersCallout
        serviceAccountId={serviceAccountId}
        blockers={blockers}
        note={blockersNote}
      />
    );
    if (blockersCallout && form.access == null) {
      return blockersCallout;
    }
    if (form.access == null) {
      return (
        <>
          <EuiText size="s">
            <p>
              {publishBlockText ? (
                <span data-test-subj="workflowFormSharePublishPrivilege">
                  {publishBlockText.publish}
                </span>
              ) : (
                <FormattedMessage
                  id="workflows.formShare.notPublished"
                  defaultMessage="Publish the form to get a link."
                />
              )}{' '}
              <ExposureWarning serviceAccountId={serviceAccountId} />
            </p>
          </EuiText>
        </>
      );
    }
    return (
      <>
        {blockersCallout || (
          <EuiText size="s">
            <p>
              <ExposureWarning serviceAccountId={serviceAccountId} />
            </p>
          </EuiText>
        )}
        <EuiSpacer size="m" />
        {absoluteUrl && (
          <>
            <EuiFormRow
              label={i18n.translate('workflows.formShare.linkLabel', {
                defaultMessage: 'Form link',
              })}
              labelAppend={
                <EuiText size="xs">
                  <EuiLink
                    href={absoluteUrl}
                    target="_blank"
                    external
                    data-test-subj="workflowFormShareOpen"
                  >
                    {OPEN_FORM}
                  </EuiLink>
                </EuiText>
              }
              fullWidth
            >
              <EuiCopy
                textToCopy={absoluteUrl}
                beforeMessage={COPY_LINK}
                tooltipProps={{ anchorClassName: 'eui-displayBlock' }}
              >
                {(copy) => (
                  <EuiFieldText
                    value={absoluteUrl}
                    readOnly
                    fullWidth
                    onFocus={(event) => event.target.select()}
                    data-test-subj="workflowFormShareUrl"
                    icon={{
                      type: 'copy',
                      side: 'right',
                      onClick: () => {
                        copy();
                        telemetry.reportWorkflowFormLinkCopied({
                          workflowId,
                          location: 'share_modal',
                        });
                      },
                      'aria-label': COPY_LINK,
                      'data-test-subj': 'workflowFormShareCopy',
                    }}
                  />
                )}
              </EuiCopy>
            </EuiFormRow>
            <EuiSpacer size="m" />
          </>
        )}
        {withManageTooltip(
          <EuiSwitch
            label={i18n.translate('workflows.formShare.acceptSubmissions', {
              defaultMessage: 'Accept submissions',
            })}
            checked={form.enabled}
            onChange={(event) => setEnabled(event.target.checked)}
            disabled={!canManageWorkflowForms || pending !== undefined}
            aria-describedby={submissionsPaused ? 'workflowFormSharePauseHelp' : undefined}
            data-test-subj="workflowFormShareEnabled"
          />
        )}
        {submissionsPaused && (
          <>
            <EuiSpacer size="s" />
            <EuiText
              id="workflowFormSharePauseHelp"
              size="s"
              color="subdued"
              data-test-subj="workflowFormSharePauseHelp"
            >
              <p>{FORM_OFFLINE_REASON_TEXT.form_disabled}</p>
            </EuiText>
          </>
        )}
        {offlineExplanations.length > 0 && (
          <>
            <EuiSpacer size="m" />
            <OfflineCallout lines={offlineExplanations} note={offlineFixText} />
          </>
        )}
        <EuiSpacer size="m" />
        <EuiPanel hasBorder hasShadow={false} paddingSize="none">
          {absoluteUrl && (
            <>
              <ShareActionRow
                title={ROTATE_TITLE}
                description={ROTATE_DESCRIPTION}
                actions={withManageTooltip(
                  <EuiButton
                    size="s"
                    color="text"
                    iconType="refresh"
                    onClick={() => setConfirming('rotate')}
                    isDisabled={!canManageWorkflowForms || pending !== undefined}
                    data-test-subj="workflowFormShareRotate"
                  >
                    {ROTATE_BUTTON}
                  </EuiButton>
                )}
              />
              <EuiHorizontalRule margin="none" />
            </>
          )}
          <ShareActionRow
            title={UNPUBLISH_TITLE}
            description={publishBlockText ? publishBlockText.unpublish : UNPUBLISH_DESCRIPTION}
            data-test-subj="workflowFormShareUnpublishRow"
            actions={withManageTooltip(
              <EuiButton
                size="s"
                color="danger"
                iconType="linkSlash"
                onClick={() => setConfirming('unpublish')}
                isDisabled={publishDisabled}
                data-test-subj="workflowFormShareUnpublish"
              >
                {UNPUBLISH}
              </EuiButton>
            )}
          />
        </EuiPanel>
      </>
    );
  };

  const statusBadge = status && (
    <EuiBadge color={status.color} data-test-subj="workflowFormShareStatus">
      {status.label}
    </EuiBadge>
  );

  return (
    <>
      <EuiModal onClose={onClose} aria-labelledby={titleId} maxWidth={560}>
        <EuiModalHeader>
          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiModalHeaderTitle id={titleId}>
                {i18n.translate('workflows.formShare.title', { defaultMessage: 'Share form' })}
              </EuiModalHeaderTitle>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>{statusBadge}</EuiFlexItem>
          </EuiFlexGroup>
        </EuiModalHeader>
        <EuiModalBody>
          {actionError && (
            <>
              <KbnDangerCallout
                title={actionError}
                size="s"
                onDismiss={() => setActionError(undefined)}
                data-test-subj="workflowFormShareActionError"
              />
              <EuiSpacer size="m" />
            </>
          )}
          {renderBody()}
        </EuiModalBody>
        <EuiModalFooter>
          {form && form.access == null && blockers.length === 0 ? (
            <>
              <EuiButtonEmpty onClick={onClose} data-test-subj="workflowFormShareCancel">
                {CANCEL}
              </EuiButtonEmpty>
              {withManageTooltip(
                <EuiButton
                  fill
                  onClick={() => setAccess(true)}
                  isLoading={pending === 'publish'}
                  isDisabled={publishDisabled}
                  data-test-subj="workflowFormSharePublish"
                >
                  {PUBLISH}
                </EuiButton>
              )}
            </>
          ) : (
            <EuiButton onClick={onClose} data-test-subj="workflowFormShareDone">
              {i18n.translate('workflows.formShare.done', { defaultMessage: 'Done' })}
            </EuiButton>
          )}
        </EuiModalFooter>
      </EuiModal>
      {confirming && (
        <EuiConfirmModal
          title={CONFIRM[confirming].title}
          aria-labelledby={confirmTitleId}
          titleProps={{ id: confirmTitleId }}
          onCancel={cancelConfirm}
          onConfirm={confirming === 'rotate' ? rotate : () => setAccess(false)}
          cancelButtonText={CANCEL}
          confirmButtonText={CONFIRM[confirming].confirm}
          buttonColor={CONFIRM[confirming].color}
          defaultFocusedButton="cancel"
          isLoading={pending !== undefined}
          data-test-subj={`workflowFormShareConfirm-${confirming}`}
        >
          <p>{CONFIRM[confirming].text}</p>
        </EuiConfirmModal>
      )}
    </>
  );
};
