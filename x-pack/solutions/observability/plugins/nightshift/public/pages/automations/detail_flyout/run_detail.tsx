/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { getEbtProps } from '@kbn/ebt-click';
import {
  EuiButton,
  EuiDescriptionList,
  EuiDescriptionListDescription,
  EuiDescriptionListTitle,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiHorizontalRule,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import type { SerializedStyles } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import moment from 'moment';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { getNightshiftInvestigationPath } from '../../../common/url_params';
import { useKibana } from '../../../hooks/use_kibana';
import { SlackDeliveryStatus } from '../../../components/entities/investigation/slack_delivery_status';
import { SectionHeader } from '../flyouts/form/section_header';
import { getRunSourceLabel, RunStatusIndicator, type Run } from './run_history';

const getSkipReasonDescription = ({ skipReason, dailyLimit }: Run) => {
  if (skipReason === 'investigation_limit') {
    return i18n.translate('xpack.nightshift.automations.detail.investigationLimitReason', {
      defaultMessage:
        'The deployment-wide investigation limit was already reached, so this trigger did not start a run.',
    });
  }
  if (skipReason === 'daily_limit') {
    return i18n.translate('xpack.nightshift.automations.detail.dailyLimitReason', {
      defaultMessage:
        'Daily trigger limit of {limit} was already reached, so this trigger did not start a run.',
      values: { limit: dailyLimit ?? '—' },
    });
  }
  if (skipReason === 'message_filter') {
    return i18n.translate('xpack.nightshift.automations.detail.messageFilterReason', {
      defaultMessage:
        'The Slack message or alert reason did not match the message filter, so this trigger did not start a run.',
    });
  }
  if (skipReason === 'alert_not_found') {
    return i18n.translate('xpack.nightshift.automations.detail.alertNotFoundReason', {
      defaultMessage:
        "The automations service account couldn't find this alert, so its reason could not be checked against the reason filter and this trigger did not start a run. The account may not have read access to this rule type's alerts.",
    });
  }
  if (skipReason === 'alert_unreadable') {
    return i18n.translate('xpack.nightshift.automations.detail.alertUnreadableReason', {
      defaultMessage:
        "The automations service account can't read this alert, so its reason could not be checked against the reason filter and this trigger did not start a run.",
    });
  }
  if (skipReason === 'no_open_investigation') {
    return i18n.translate('xpack.nightshift.automations.detail.noOpenInvestigationReason', {
      defaultMessage:
        'The alert recovered, but no open investigation holds it, so there was nothing to follow up on.',
    });
  }
  return '—';
};

const labels = {
  automationRun: i18n.translate('xpack.nightshift.automations.detail.automationRun', {
    defaultMessage: 'Automation run',
  }),
  run: i18n.translate('xpack.nightshift.automations.detail.run', { defaultMessage: 'Run' }),
  skippedTrigger: i18n.translate('xpack.nightshift.automations.detail.skippedTrigger', {
    defaultMessage: 'Skipped trigger',
  }),
  investigation: i18n.translate('xpack.nightshift.automations.detail.openInvestigation', {
    defaultMessage: 'Open investigation',
  }),
  triggered: i18n.translate('xpack.nightshift.automations.detail.triggered', {
    defaultMessage: 'Triggered',
  }),
  source: i18n.translate('xpack.nightshift.automations.detail.source', {
    defaultMessage: 'Source',
  }),
  runAs: i18n.translate('xpack.nightshift.automations.detail.runAs', {
    defaultMessage: 'Run as',
  }),
  runAsServiceAccount: i18n.translate('xpack.nightshift.automations.detail.runAsServiceAccount', {
    defaultMessage: 'Nightshift automations service account',
  }),
  message: i18n.translate('xpack.nightshift.automations.detail.message', {
    defaultMessage: 'Message',
  }),
  reason: i18n.translate('xpack.nightshift.automations.detail.reason', {
    defaultMessage: 'Reason',
  }),
  started: i18n.translate('xpack.nightshift.automations.detail.started', {
    defaultMessage: 'Started',
  }),
  ended: i18n.translate('xpack.nightshift.automations.detail.ended', { defaultMessage: 'Ended' }),
  automation: i18n.translate('xpack.nightshift.automations.detail.automation', {
    defaultMessage: 'Automation',
  }),
};

const getRunAsItems = ({ runsAsServiceAccount }: Run) =>
  runsAsServiceAccount ? [{ title: labels.runAs, description: labels.runAsServiceAccount }] : [];

const formatDate = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const formatStarted = (value: string) => `${formatDate(value)} (${moment(value).fromNow()})`;

const DETAIL_COLUMN_WIDTHS: [string, string] = ['auto', 'minmax(0, 1fr)'];

const DETAIL_VALUE_PROPS = { css: { overflowWrap: 'anywhere' } } as const;
const FIRST_RECEIPT_WINDOW_MS = 30_000;

const OpenInvestigationButton = ({ investigationId }: { investigationId: string }) => {
  const { application } = useKibana().services;
  return (
    <EuiButton
      size="s"
      data-test-subj="automationRunOpenInvestigation"
      {...getEbtProps({
        action: NIGHTSHIFT_EBT_ACTIONS.VIEW_INVESTIGATION,
        element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_DETAIL_FLYOUT,
      })}
      href={application.getUrlForApp(NIGHTSHIFT_APP_ID, {
        path: getNightshiftInvestigationPath(investigationId),
      })}
    >
      {labels.investigation}
    </EuiButton>
  );
};

const RunSlackDeliveryStatus = ({
  investigationId,
  investigationExecutionId,
  startedAt,
  finishedAt,
}: Run) => {
  const { application, http, nightshiftInvestigations } = useKibana().services;
  if (!investigationId || !investigationExecutionId || !nightshiftInvestigations) return null;
  const { canManageAndConfigure } = getNightshiftCapabilities(application.capabilities.nightshift);
  return (
    <SlackDeliveryStatus
      http={http}
      investigationsClient={nightshiftInvestigations.investigationsClient}
      investigationId={investigationId}
      executionId={investigationExecutionId}
      firstReceiptPollUntil={Date.parse(finishedAt ?? startedAt) + FIRST_RECEIPT_WINDOW_MS}
      settingsHref={
        canManageAndConfigure
          ? application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: '/settings/general' })
          : undefined
      }
    />
  );
};

export const RunDetail = ({
  run,
  automationName,
  titleId,
  headerCss,
  bodyCss,
}: {
  run: Run;
  automationName: string;
  titleId: string;
  headerCss: SerializedStyles;
  bodyCss: SerializedStyles;
}) => (
  <>
    <header css={headerCss}>
      <EuiTitle size="s">
        <h2 id={titleId}>{run.title || labels.automationRun}</h2>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <RunStatusIndicator status={run.status} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            · {formatStarted(run.startedAt)}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    </header>
    <EuiFlyoutBody>
      <div css={bodyCss}>
        {run.status === 'skipped' ? (
          <>
            <SectionHeader title={labels.skippedTrigger} />
            <EuiSpacer size="s" />
            <EuiDescriptionList
              type="column"
              data-test-subj="automationRunSkippedDetails"
              columnWidths={DETAIL_COLUMN_WIDTHS}
              descriptionProps={DETAIL_VALUE_PROPS}
              listItems={[
                {
                  title: labels.triggered,
                  description: formatStarted(run.startedAt),
                },
                { title: labels.source, description: getRunSourceLabel(run) },
                ...getRunAsItems(run),
                { title: labels.message, description: run.message ?? '—' },
                {
                  title: labels.reason,
                  description: getSkipReasonDescription(run),
                },
                { title: labels.automation, description: automationName },
              ]}
            />
          </>
        ) : (
          <>
            <SectionHeader title={labels.run} />
            <EuiSpacer size="s" />
            <EuiDescriptionList
              type="column"
              data-test-subj="automationRunDetails"
              columnWidths={DETAIL_COLUMN_WIDTHS}
            >
              {[
                { title: labels.source, description: getRunSourceLabel(run) },
                ...getRunAsItems(run),
                { title: labels.message, description: run.message ?? '—' },
                ...(run.error ? [{ title: labels.reason, description: run.error }] : []),
                {
                  title: labels.started,
                  description: formatStarted(run.startedAt),
                },
                {
                  title: labels.ended,
                  description: run.finishedAt ? formatDate(run.finishedAt) : '—',
                },
                { title: labels.automation, description: automationName },
              ].map(({ title, description }) => (
                <React.Fragment key={title}>
                  <EuiDescriptionListTitle>{title}</EuiDescriptionListTitle>
                  <EuiDescriptionListDescription {...DETAIL_VALUE_PROPS}>
                    {description}
                  </EuiDescriptionListDescription>
                </React.Fragment>
              ))}
              <RunSlackDeliveryStatus {...run} />
            </EuiDescriptionList>
            {run.investigationId && (
              <>
                <EuiHorizontalRule margin="m" />
                <OpenInvestigationButton investigationId={run.investigationId} />
              </>
            )}
          </>
        )}
      </div>
    </EuiFlyoutBody>
  </>
);
