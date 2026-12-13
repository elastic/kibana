/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiDescriptionList,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiSpacer,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { PlaintextStacktrace } from '@kbn/event-stacktrace';
import { KbnInfoCallout } from '@kbn/ui-callout';
import type { ApplicationErrorsResponse, JsErrorGroup } from '../../../../common/types/errors';
import { useFormatters } from '../../../hooks/use_formatters';
import {
  LAST_SEEN_LABEL,
  OCCURRENCES_LABEL,
  SESSIONS_LABEL,
  UNKNOWN_ERROR_TYPE_LABEL,
} from '../../../labels';
import { ErrorChange } from './error_change';
import { ErrorTimeline } from './error_timeline';
import { JsErrorGroupDetails } from './js_error_details';

const NO_STACKTRACE_TITLE = i18n.translate('xpack.digitalExperience.errors.flyout.noStacktrace', {
  defaultMessage: 'These errors have no stack trace, so they are grouped by type and message',
});

const LATEST_STACKTRACE_TITLE = i18n.translate(
  'xpack.digitalExperience.errors.flyout.latestStacktrace',
  { defaultMessage: 'Latest stack trace' }
);

/**
 * The latest stack trace of an error group, as the example of the group, or its latest message under
 * a note when it has none.
 */
function ErrorStacktrace({ type, message, stacktrace }: JsErrorGroup) {
  if (stacktrace === null) {
    return (
      <KbnInfoCallout size="s" title={NO_STACKTRACE_TITLE}>
        {message}
      </KbnInfoCallout>
    );
  }
  // `PlaintextStacktrace` takes no `data-test-subj`.
  return (
    <>
      <EuiTitle size="xs">
        <h3>{LATEST_STACKTRACE_TITLE}</h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <div data-test-subj="digitalExperienceErrorStacktrace">
        <PlaintextStacktrace
          type={type ?? undefined}
          message={message ?? undefined}
          stacktrace={stacktrace}
        />
      </div>
    </>
  );
}

/** One error group: its counts and its latest stack trace. */
export function JsErrorFlyout({
  error,
  onClose,
  serviceName,
  range,
  total,
}: {
  error: JsErrorGroup;
  onClose: () => void;
  serviceName?: string;
  range?: ApplicationErrorsResponse['histogramRange'];
  total?: number;
}) {
  const { formatNumber, formatDate, formatKpiPercent } = useFormatters();
  const titleId = useGeneratedHtmlId({ prefix: 'digitalExperienceJsErrorFlyoutTitle' });
  const { type, count, lastSeen, sessions, previousCount } = error;
  const message = range ? error.message?.trim() || undefined : undefined;
  const details = [
    {
      title: OCCURRENCES_LABEL,
      description: (
        <>
          {formatNumber(count)}{' '}
          {previousCount !== undefined && <ErrorChange current={count} previous={previousCount} />}
        </>
      ),
    },
    ...(total && total > 0
      ? [
          {
            title: i18n.translate('xpack.digitalExperience.errors.flyout.share', {
              defaultMessage: 'Share of errors',
            }),
            description: formatKpiPercent(count / total),
          },
        ]
      : []),
    ...(sessions !== undefined
      ? [{ title: SESSIONS_LABEL, description: formatNumber(sessions) }]
      : []),
    ...(lastSeen ? [{ title: LAST_SEEN_LABEL, description: formatDate(lastSeen) }] : []),
  ];

  return (
    <EuiFlyout
      onClose={onClose}
      size="m"
      aria-labelledby={titleId}
      data-test-subj="digitalExperienceErrorFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        {message && (
          <>
            <EuiBadge color="hollow">{type ?? UNKNOWN_ERROR_TYPE_LABEL}</EuiBadge>
            <EuiSpacer size="s" />
          </>
        )}
        <EuiTitle size="s">
          <h2 id={titleId} css={{ overflowWrap: 'anywhere' }}>
            {message ?? type ?? UNKNOWN_ERROR_TYPE_LABEL}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <EuiDescriptionList type="column" compressed listItems={details} />
        <EuiSpacer size="m" />
        {range && (
          <>
            <ErrorTimeline compact histogram={error.histogram} range={range} />
            <EuiSpacer size="m" />
          </>
        )}
        <ErrorStacktrace {...error} message={message ? null : error.message} />
        {serviceName && range && (
          <>
            <EuiSpacer size="l" />
            <JsErrorGroupDetails
              serviceName={serviceName}
              range={range}
              count={count}
              fingerprint={error.fingerprint}
            />
          </>
        )}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
}
