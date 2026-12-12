/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React, { memo, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiConfirmModal,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiHealth,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { useKibana } from '../../../common/lib/kibana';
import { APP_UI_ID, SecurityPageName } from '../../../../common/constants';
import detonateLoadingSvg from './detonate_loading.svg';
import { Header } from './header';
import { Content } from './content';
import { Footer } from './footer';
import { useIsDetonationJobDone } from '../detonation_jobs';
import * as i18n from '../translations';
import { toTitleCase } from '../title_case';

export const DETONATION_LOADING_TEST_ID = 'detonationReportLoading';

/**
 * Detonation report flyout (prototype): shows a "Detonating" spinner until the detonation job
 * is done, then the report.
 */
/** Which state of the detonation the flyout shows. */
export type DetonationFlyoutStatus = 'complete' | 'in_progress' | 'queued' | 'error';

export interface DetonationReportProps {
  /** Show the existing report straight away, without the "Detonating" step. */
  skipDetonation?: boolean;
  /**
   * Status of the detonation to show. Without it, the flyout shows "Detonating" until the job is
   * done and then the report.
   */
  status?: DetonationFlyoutStatus;
  /** Name of the file, shown in the queued, detonating and error states. */
  fileName?: string;
  /** Show a "Generate" prompt instead of the AI summary. */
  noAiSummary?: boolean;
  /** Cancels the running detonation and closes the flyout. */
  onCancel?: () => void;
  /** Id of the running detonation job; the report is shown once it is done. */
  jobId?: string;
}

const StatusIcon = ({ kind }: { kind: 'queued' | 'error' }) => (
  <svg
    width="64"
    height="64"
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    stroke={kind === 'error' ? '#bd271e' : '#69707d'}
    aria-hidden="true"
    data-test-subj={`detonationStatusIcon-${kind}`}
  >
    {kind === 'queued' ? (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ) : (
      <>
        <path d="M12 3 2 20h20L12 3Z" />
        <path d="M12 10v4" />
        <circle cx="12" cy="17" r="0.5" fill="#bd271e" />
      </>
    )}
  </svg>
);

export const DetonationReport: FC<DetonationReportProps> = memo(
  ({ skipDetonation = false, status, fileName, noAiSummary = false, onCancel, jobId }) => {
    const isJobDone = useIsDetonationJobDone(skipDetonation ? undefined : jobId);
    const view: DetonationFlyoutStatus =
      status === 'queued' || status === 'error'
        ? status
        : status === 'in_progress' || (status === undefined && !isJobDone)
        ? 'in_progress'
        : 'complete';
    const { application } = useKibana().services;
    const [isCancelConfirmOpen, setIsCancelConfirmOpen] = useState(false);

    if (view !== 'complete') {
      const isError = view === 'error';
      const isQueued = view === 'queued';
      const canCancel = !isError;
      return (
        <>
          <EuiFlyoutHeader hasBorder>
            <EuiTitle size="xxs">
              <h3>{toTitleCase(i18n.DETONATION_REPORT_TITLE)}</h3>
            </EuiTitle>
          </EuiFlyoutHeader>
          <EuiFlyoutBody>
            <EuiFlexGroup
              direction="column"
              alignItems="center"
              justifyContent="center"
              gutterSize="m"
              responsive={false}
              css={{ height: '100%' }}
              data-test-subj={DETONATION_LOADING_TEST_ID}
            >
              <EuiFlexItem grow={false}>
                {view === 'in_progress' ? (
                  <img
                    src={detonateLoadingSvg}
                    alt=""
                    width={128}
                    height={128}
                    css={{ display: 'block', marginBlockEnd: -24 }}
                    data-test-subj="detonationLoadingIllustration"
                  />
                ) : (
                  <StatusIcon kind={view} />
                )}
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiTitle size="s">
                  <h2>
                    {isError
                      ? i18n.DETONATION_ERROR_TITLE
                      : isQueued
                      ? i18n.DETONATION_QUEUED_TITLE
                      : `${i18n.DETONATING}…`}
                  </h2>
                </EuiTitle>
              </EuiFlexItem>
              {fileName && (
                <EuiFlexItem grow={false}>
                  <EuiText size="s" textAlign="center" data-test-subj="detonationStatusFileName">
                    <strong>{fileName}</strong>
                  </EuiText>
                </EuiFlexItem>
              )}
              <EuiFlexItem grow={false}>
                <EuiHealth
                  color={isError ? 'danger' : isQueued ? 'subdued' : 'primary'}
                  data-test-subj="detonationStatusLabel"
                >
                  {isError
                    ? i18n.STATUS_ERROR
                    : isQueued
                    ? i18n.STATUS_QUEUED
                    : i18n.STATUS_IN_PROGRESS}
                </EuiHealth>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="s" color="subdued" textAlign="center">
                  {isError
                    ? i18n.DETONATION_ERROR_TEXT
                    : isQueued
                    ? i18n.DETONATION_QUEUED_TEXT
                    : i18n.DETONATING_SANDBOX}
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false} css={{ alignSelf: 'stretch' }}>
                {isError ? (
                  <KbnInfoCallout
                    size="m"
                    color="danger"
                    iconType="error"
                    title={i18n.DETONATION_ERROR_CALLOUT_TITLE}
                    text={<p>{i18n.DETONATION_ERROR_CALLOUT_TEXT}</p>}
                    data-test-subj="detonationErrorCallout"
                  />
                ) : (
                  <KbnInfoCallout
                    size="m"
                    title={isQueued ? i18n.DETONATION_QUEUED_CALLOUT_TITLE : i18n.DETONATING_DURATION}
                    text={<p>{i18n.DETONATING_NOTIFY}</p>}
                    data-test-subj="detonationLoadingCallout"
                  />
                )}
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlyoutBody>
          <EuiFlyoutFooter>
            <EuiFlexGroup gutterSize="s" justifyContent="flexEnd" responsive={false}>
              {canCancel && (
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    color="danger"
                    onClick={() => setIsCancelConfirmOpen(true)}
                    data-test-subj="detonationCancel"
                  >
                    {i18n.CANCEL_DETONATION}
                  </EuiButtonEmpty>
                </EuiFlexItem>
              )}
              <EuiFlexItem grow={false}>
                <EuiButton
                  color="primary"
                  onClick={() =>
                    application.navigateToApp(APP_UI_ID, {
                      deepLinkId: SecurityPageName.detonate,
                    })
                  }
                  data-test-subj="detonationSeeDetonations"
                >
                  {i18n.SEE_DETONATIONS}
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlyoutFooter>
          {isCancelConfirmOpen && (
            <EuiConfirmModal
              title={i18n.CANCEL_DETONATION_CONFIRM_TITLE}
              onCancel={() => setIsCancelConfirmOpen(false)}
              onConfirm={() => {
                setIsCancelConfirmOpen(false);
                onCancel?.();
              }}
              cancelButtonText={i18n.KEEP_DETONATING}
              confirmButtonText={i18n.CANCEL_DETONATION_CONFIRM}
              buttonColor="danger"
              defaultFocusedButton="cancel"
              data-test-subj="detonationCancelConfirmModal"
            >
              <p>{i18n.CANCEL_DETONATION_CONFIRM_BODY}</p>
            </EuiConfirmModal>
          )}
        </>
      );
    }

    return (
      <>
        <EuiFlyoutHeader hasBorder>
          <Header />
        </EuiFlyoutHeader>
        <EuiFlyoutBody>
          <Content noAiSummary={noAiSummary} />
        </EuiFlyoutBody>
        <EuiFlyoutFooter>
          <Footer />
        </EuiFlyoutFooter>
      </>
    );
  }
);

DetonationReport.displayName = 'DetonationReport';
