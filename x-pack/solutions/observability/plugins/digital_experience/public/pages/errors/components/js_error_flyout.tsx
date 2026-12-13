/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiCopy,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiSpacer,
  EuiTabbedContent,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { PlaintextStacktrace } from '@kbn/event-stacktrace';
import { KbnInfoCallout } from '@kbn/ui-callout';
import type { ApplicationErrorsResponse, JsErrorGroup } from '../../../../common/types/errors';
import { useFormatters } from '../../../hooks/use_formatters';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, ERRORS_EBT_ELEMENTS } from '../../../ebt_constants';
import {
  LAST_SEEN_LABEL,
  OCCURRENCES_LABEL,
  SESSIONS_LABEL,
  UNKNOWN_ERROR_TYPE_LABEL,
} from '../../../labels';
import { ErrorChange } from './error_change';
import { ErrorOccurrences } from './error_occurrences';
import { ErrorTimeline } from './error_timeline';
import { JsErrorGroupDetails } from './js_error_details';

const NO_STACKTRACE_TITLE = i18n.translate('xpack.digitalExperience.errors.flyout.noStacktrace', {
  defaultMessage: 'These errors have no stack trace, so they are grouped by type and message',
});

const LATEST_STACKTRACE_TITLE = i18n.translate(
  'xpack.digitalExperience.errors.flyout.latestStacktrace',
  { defaultMessage: 'Latest stack trace' }
);

function CopyGroupLink({
  fingerprint,
  range,
}: {
  fingerprint: string;
  range: ApplicationErrorsResponse['histogramRange'];
}) {
  const url = new URL(window.location.href);
  // Pin relative ranges so a teammate sees the same comparison and group.
  url.searchParams.set('rangeFrom', range.start);
  url.searchParams.set('rangeTo', range.end);
  url.searchParams.set('errorGroup', fingerprint);
  return (
    <EuiCopy textToCopy={url.toString()}>
      {(copy) => (
        <EuiButtonEmpty
          iconType="link"
          size="xs"
          onClick={copy}
          data-test-subj="digitalExperienceErrorCopyLink"
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.COPY_ERROR_LINK,
            element: ERRORS_EBT_ELEMENTS.COPY_LINK,
          })}
        >
          {i18n.translate('xpack.digitalExperience.errors.copyGroupLink', {
            defaultMessage: 'Copy group link',
          })}
        </EuiButtonEmpty>
      )}
    </EuiCopy>
  );
}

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
  const { type, count, firstSeen, lastSeen, sessions, previousCount } = error;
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
    ...(firstSeen
      ? [
          {
            title: i18n.translate('xpack.digitalExperience.errors.flyout.firstSeen', {
              defaultMessage: 'First in range',
            }),
            description: formatDate(firstSeen),
          },
        ]
      : []),
    ...(lastSeen ? [{ title: LAST_SEEN_LABEL, description: formatDate(lastSeen) }] : []),
  ];

  const overview = (
    <>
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
    </>
  );
  return (
    <EuiFlyout
      onClose={onClose}
      size={serviceName && range ? 'clamp(560px, 46vw, 900px)' : 'm'}
      aria-labelledby={titleId}
      data-test-subj="digitalExperienceErrorFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        {(message || (serviceName && range)) && (
          <>
            <EuiFlexGroup alignItems="center" responsive={false} gutterSize="m" wrap>
              {message && <EuiBadge color="hollow">{type ?? UNKNOWN_ERROR_TYPE_LABEL}</EuiBadge>}
              {serviceName && range && (
                <CopyGroupLink fingerprint={error.fingerprint} range={range} />
              )}
            </EuiFlexGroup>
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
        {serviceName && range ? (
          <EuiTabbedContent
            size="s"
            tabs={[
              {
                id: 'impact',
                name: i18n.translate('xpack.digitalExperience.errors.flyout.impact', {
                  defaultMessage: 'Group overview',
                }),
                content: (
                  <>
                    <EuiSpacer size="m" />
                    {overview}
                  </>
                ),
              },
              {
                id: 'occurrences',
                name: OCCURRENCES_LABEL,
                content: (
                  <>
                    <EuiSpacer size="m" />
                    <ErrorOccurrences
                      serviceName={serviceName}
                      fingerprint={error.fingerprint}
                      range={range}
                    />
                  </>
                ),
              },
            ]}
          />
        ) : (
          overview
        )}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
}
