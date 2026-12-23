/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React, { memo, useState } from 'react';
import {
  EuiConfirmModal,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { FlyoutTemplate } from '@kbn/flyout-template';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { useKibana } from '../../../common/lib/kibana';
import { APP_UI_ID, SecurityPageName } from '../../../../common/constants';
import detonateLoadingSvg from './detonate_loading.svg';
import { CopyableValue, ReportTitle, SourceValue } from './header';
import { Content } from './content';
import { JsonTab } from './tabs/json_tab';
import { TableTab } from './tabs/table_tab';
import { DETONATION_TAKE_ACTION_TEST_ID, useTakeActionPanels } from './footer';
import { useIsDetonationJobDone } from '../detonation_jobs';
import { REPORT } from '../report_data';
import * as i18n from '../translations';
import { toTitleCase } from '../title_case';

export const DETONATION_REPORT_TEST_ID = 'detonationReport';
export const DETONATION_LOADING_TEST_ID = 'detonationReportLoading';

/**
 * Detonation report flyout (prototype): shows a "Detonating" spinner until the detonation job
 * is done, then the report.
 */
/** Which state of the detonation the flyout shows. */
export type DetonationFlyoutStatus = 'complete' | 'in_progress' | 'queued' | 'error';

export interface DetonationReportProps {
  /** Closes the flyout. Handed to the content by `openFlyoutTemplate`. */
  onClose: () => void;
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

interface ProgressViewProps {
  view: Exclude<DetonationFlyoutStatus, 'complete'>;
  fileName?: string;
  onCancel?: () => void;
  onClose: () => void;
}

/** The flyout while the detonation is running, queued or failed: a status and a way out. */
const ProgressView = memo(({ view, fileName, onCancel, onClose }: ProgressViewProps) => {
  const { application } = useKibana().services;
  const [isCancelConfirmOpen, setIsCancelConfirmOpen] = useState(false);
  const isError = view === 'error';
  const isQueued = view === 'queued';
  const canCancel = !isError;

  return (
    <>
      <FlyoutTemplate onClose={onClose} data-test-subj={DETONATION_REPORT_TEST_ID}>
        <FlyoutTemplate.Header title={toTitleCase(i18n.DETONATION_REPORT_TITLE)} />
        <FlyoutTemplate.Body>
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
        </FlyoutTemplate.Body>
        <FlyoutTemplate.Footer>
          {canCancel && (
            <FlyoutTemplate.Footer.SecondaryAction
              label={i18n.CANCEL_DETONATION}
              onClick={() => setIsCancelConfirmOpen(true)}
              data-test-subj="detonationCancel"
            />
          )}
          <FlyoutTemplate.Footer.PrimaryAction
            label={i18n.SEE_DETONATIONS}
            onClick={() =>
              application.navigateToApp(APP_UI_ID, {
                deepLinkId: SecurityPageName.detonate,
              })
            }
            data-test-subj="detonationSeeDetonations"
          />
        </FlyoutTemplate.Footer>
      </FlyoutTemplate>
      {isCancelConfirmOpen && (
        <EuiConfirmModal
          title={i18n.CANCEL_DETONATION_CONFIRM_TITLE}
          aria-label={i18n.CANCEL_DETONATION_CONFIRM_TITLE}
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
});
ProgressView.displayName = 'ProgressView';

const TABS = [
  { id: 'overview', label: i18n.TAB_OVERVIEW, 'data-test-subj': 'detonationTab-overview' },
  { id: 'table', label: i18n.TAB_TABLE, 'data-test-subj': 'detonationTab-table' },
  { id: 'json', label: i18n.TAB_JSON, 'data-test-subj': 'detonationTab-json' },
];

interface ReportViewProps {
  noAiSummary: boolean;
  onClose: () => void;
}

/**
 * The finished report, in three tabs: Overview, Table and JSON. The header shows the file name and verdict, a "Detonation" badge and the
 * report metadata in one card. The "Copy link to Detonation" action sits in the flyout menu next
 * to the close button (see `useDetonationFlyoutApi`).
 */
const ReportView = memo(({ noAiSummary, onClose }: ReportViewProps) => {
  const takeActionPanels = useTakeActionPanels();

  return (
    <FlyoutTemplate onClose={onClose} data-test-subj={DETONATION_REPORT_TEST_ID} tabs={TABS}>
      <FlyoutTemplate.Header title={<ReportTitle />}>
        <FlyoutTemplate.Header.Badge iconType="bug" data-test-subj="detonationTypeBadge">
          {i18n.DETONATION_BADGE}
        </FlyoutTemplate.Header.Badge>
        <FlyoutTemplate.Header.InfoBlock title={i18n.REPORT_ID}>
          <CopyableValue value={REPORT.reportId} data-test-subj="detonationReportId" />
        </FlyoutTemplate.Header.InfoBlock>
        <FlyoutTemplate.Header.InfoBlock title={i18n.SHA_256}>
          <CopyableValue value={REPORT.sha256} data-test-subj="detonationSha256" />
        </FlyoutTemplate.Header.InfoBlock>
        <FlyoutTemplate.Header.InfoBlock title={i18n.SUBMITTED}>
          {REPORT.submitted}
        </FlyoutTemplate.Header.InfoBlock>
        <FlyoutTemplate.Header.InfoBlock title={i18n.SOURCE}>
          <SourceValue />
        </FlyoutTemplate.Header.InfoBlock>
      </FlyoutTemplate.Header>
      <FlyoutTemplate.Body>
        <FlyoutTemplate.Body.TabPanel tabId="overview">
          <Content noAiSummary={noAiSummary} />
        </FlyoutTemplate.Body.TabPanel>
        <FlyoutTemplate.Body.TabPanel tabId="table">
          <TableTab />
        </FlyoutTemplate.Body.TabPanel>
        <FlyoutTemplate.Body.TabPanel tabId="json">
          <JsonTab />
        </FlyoutTemplate.Body.TabPanel>
      </FlyoutTemplate.Body>
      <FlyoutTemplate.Footer>
        <FlyoutTemplate.Footer.PrimaryActionMenu
          label={i18n.TAKE_ACTION}
          panels={takeActionPanels}
          data-test-subj={DETONATION_TAKE_ACTION_TEST_ID}
        />
      </FlyoutTemplate.Footer>
    </FlyoutTemplate>
  );
});
ReportView.displayName = 'ReportView';

export const DetonationReport: FC<DetonationReportProps> = memo(
  ({ skipDetonation = false, status, fileName, noAiSummary = false, onCancel, jobId, onClose }) => {
    const isJobDone = useIsDetonationJobDone(skipDetonation ? undefined : jobId);
    const view: DetonationFlyoutStatus =
      status === 'queued' || status === 'error'
        ? status
        : status === 'in_progress' || (status === undefined && !isJobDone)
          ? 'in_progress'
          : 'complete';

    if (view !== 'complete') {
      return <ProgressView view={view} fileName={fileName} onCancel={onCancel} onClose={onClose} />;
    }

    return <ReportView noAiSummary={noAiSummary} onClose={onClose} />;
  }
);

DetonationReport.displayName = 'DetonationReport';
