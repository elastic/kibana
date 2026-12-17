/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { PlaintextStacktrace } from '@kbn/event-stacktrace';
import { APPLICATION_SOURCE } from '../../../../common/application_source';
import type {
  ApplicationErrorsResponse,
  JsErrorBreadcrumb,
  JsErrorOccurrence,
  JsErrorOccurrenceResponse,
} from '../../../../common/types/errors';
import { LoadErrorPrompt } from '../../../components/load_error_prompt';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, ERRORS_EBT_ELEMENTS } from '../../../ebt_constants';
import { useApplicationLinks } from '../../../hooks/use_application_links';
import { useFormatters } from '../../../hooks/use_formatters';
import { TraceLink } from '../../session_detail/components/request_details';
import { useTraceDiscoverHref, useTraceHref } from '../../../hooks/use_trace_href';
import { UNKNOWN_ERROR_TYPE_LABEL } from '../../../labels';
import { formatSessionDuration } from '../../../utils/format_session_duration';
import { useErrorOccurrence, type OccurrencePosition } from '../hooks/use_application_errors';
import { ErrorReplay } from './error_replay';

const STEPS = [
  {
    direction: 'first',
    icon: 'chevronLimitLeft',
    label: i18n.translate('xpack.digitalExperience.errors.firstOccurrence', {
      defaultMessage: 'First occurrence',
    }),
  },
  {
    direction: 'previous',
    icon: 'chevronSingleLeft',
    label: i18n.translate('xpack.digitalExperience.errors.previousOccurrence', {
      defaultMessage: 'Previous occurrence',
    }),
  },
  {
    direction: 'next',
    icon: 'chevronSingleRight',
    label: i18n.translate('xpack.digitalExperience.errors.nextOccurrence', {
      defaultMessage: 'Next occurrence',
    }),
  },
  {
    direction: 'latest',
    icon: 'chevronLimitRight',
    label: i18n.translate('xpack.digitalExperience.errors.latestOccurrence', {
      defaultMessage: 'Latest occurrence',
    }),
  },
] as const;

const ACTIVITY = {
  navigation: {
    icon: 'document',
    label: i18n.translate('xpack.digitalExperience.errors.navigation', {
      defaultMessage: 'Navigation',
    }),
  },
  click: {
    icon: 'clickLeft',
    label: i18n.translate('xpack.digitalExperience.errors.click', { defaultMessage: 'Click' }),
  },
  request: {
    icon: 'globe',
    label: i18n.translate('xpack.digitalExperience.errors.request', { defaultMessage: 'Request' }),
  },
  error: {
    icon: 'warning',
    label: i18n.translate('xpack.digitalExperience.errors.exception', { defaultMessage: 'Error' }),
  },
} as const;

function Activity({
  occurrence,
  breadcrumbs,
  contextUnavailable,
}: Pick<JsErrorOccurrenceResponse, 'breadcrumbs' | 'contextUnavailable'> & {
  occurrence: JsErrorOccurrence;
}) {
  const { formatDate } = useFormatters();
  const events: JsErrorBreadcrumb[] = [
    ...breadcrumbs,
    {
      kind: 'error',
      timestamp: occurrence.timestamp,
      label: occurrence.message || occurrence.type || UNKNOWN_ERROR_TYPE_LABEL,
    },
  ];
  if (!occurrence.sessionId) return null;
  return (
    <>
      <EuiSpacer size="l" />
      <EuiTitle size="xs">
        <h3>
          {i18n.translate('xpack.digitalExperience.errors.activity', {
            defaultMessage: 'Activity leading up to the error',
          })}
        </h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      {contextUnavailable || !breadcrumbs.length ? (
        <EuiText size="s" color="subdued">
          {contextUnavailable
            ? i18n.translate('xpack.digitalExperience.errors.activityUnavailable', {
                defaultMessage: 'Could not load session activity.',
              })
            : i18n.translate('xpack.digitalExperience.errors.noActivity', {
                defaultMessage: 'No preceding activity was recorded in this window.',
              })}
        </EuiText>
      ) : (
        <EuiPanel paddingSize="m" color="subdued" data-test-subj="digitalExperienceErrorActivity">
          <EuiFlexGroup direction="column" gutterSize="m">
            {events.map(({ kind, timestamp, label }, index) => {
              const current = index === breadcrumbs.length;
              const elapsed = Date.parse(occurrence.timestamp) - Date.parse(timestamp);
              return (
                <EuiFlexGroup
                  key={`${timestamp}-${index}`}
                  alignItems="center"
                  responsive={false}
                  gutterSize="s"
                >
                  <EuiFlexItem grow={false} css={{ inlineSize: '7em', flexShrink: 0 }}>
                    <EuiText
                      size="xs"
                      color={current ? 'danger' : 'subdued'}
                      title={formatDate(timestamp)}
                    >
                      {current
                        ? i18n.translate('xpack.digitalExperience.errors.activityAtError', {
                            defaultMessage: 'At error',
                          })
                        : `−${formatSessionDuration(elapsed)}`}
                    </EuiText>
                  </EuiFlexItem>
                  <EuiIcon
                    type={ACTIVITY[kind].icon}
                    color={kind === 'error' ? 'danger' : 'subdued'}
                    title={ACTIVITY[kind].label}
                  />
                  <EuiText size="s" css={{ overflowWrap: 'anywhere' }}>
                    {kind === 'click' && label.startsWith('<')
                      ? i18n.translate('xpack.digitalExperience.errors.clickedElement', {
                          defaultMessage: 'Clicked {element}',
                          values: { element: label },
                        })
                      : label}
                  </EuiText>
                </EuiFlexGroup>
              );
            })}
          </EuiFlexGroup>
        </EuiPanel>
      )}
    </>
  );
}

function OccurrenceLinks({
  serviceName,
  occurrence,
}: {
  serviceName: string;
  occurrence: JsErrorOccurrence;
}) {
  const { sessionHref } = useApplicationLinks(serviceName, APPLICATION_SOURCE.otel);
  const traceHref = useTraceHref();
  const { sessionId, traceId, timestamp, browser, version } = occurrence;
  const discover = useTraceDiscoverHref();
  const source = {
    ...occurrence,
    title: occurrence.type ?? undefined,
    startTime: timestamp,
    durationMs: 0,
  };
  const href = traceHref(traceId, { startTime: timestamp, durationMs: 0 });
  return (
    <EuiFlexGroup alignItems="center" responsive={false} gutterSize="s" wrap>
      {browser && <EuiBadge color="hollow">{browser}</EuiBadge>}
      {version && (
        <EuiBadge color="hollow">
          {i18n.translate('xpack.digitalExperience.errors.occurrenceVersion', {
            defaultMessage: 'Version {version}',
            values: { version },
          })}
        </EuiBadge>
      )}
      {sessionId && (
        <EuiLink
          href={sessionHref(sessionId)}
          data-test-subj="digitalExperienceOccurrenceSession"
          title={sessionId}
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSION,
            element: ERRORS_EBT_ELEMENTS.OCCURRENCE_SESSION,
          })}
        >
          {i18n.translate('xpack.digitalExperience.errors.viewSession', {
            defaultMessage: 'View session',
          })}
        </EuiLink>
      )}
      <TraceLink
        occurrence
        source={source}
        href={href}
        openableInApm={occurrence.openableInApm}
        discoverHref={occurrence.openableInApm === false ? discover(traceId, source) : undefined}
        data-test-subj="digitalExperienceOccurrenceTrace"
      />
    </EuiFlexGroup>
  );
}

export function ErrorOccurrences({
  isActive,
  serviceName,
  fingerprint,
  range,
}: {
  isActive: boolean;
  serviceName: string;
  fingerprint: string;
  range: ApplicationErrorsResponse['histogramRange'];
}) {
  const [position, setPosition] = useState<OccurrencePosition>({ direction: 'latest' });
  const { response, error, isLoading, refresh } = useErrorOccurrence(
    serviceName,
    fingerprint,
    range,
    position
  );
  const { formatDate } = useFormatters();
  const occurrence = response?.occurrence;
  if (error) {
    return (
      <LoadErrorPrompt
        data-test-subj="digitalExperienceErrorOccurrenceFailure"
        retryDataTestSubj="digitalExperienceErrorOccurrenceRetry"
        retryEbtElement={ERRORS_EBT_ELEMENTS.RETRY_OCCURRENCE}
        title={i18n.translate('xpack.digitalExperience.errors.occurrenceFailure', {
          defaultMessage: 'Could not load this occurrence',
        })}
        error={error}
        onRetry={refresh}
      />
    );
  }
  if (response && !occurrence) {
    return (
      <EuiText size="s">
        {i18n.translate('xpack.digitalExperience.errors.noOccurrence', {
          defaultMessage: 'This occurrence is no longer available.',
        })}
        {position.direction !== 'latest' && (
          <EuiButtonEmpty
            size="s"
            onClick={() => setPosition({ direction: 'latest' })}
            data-test-subj="digitalExperienceOccurrenceReset"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CHANGE_PAGE,
              element: ERRORS_EBT_ELEMENTS.OCCURRENCE_STEP,
            })}
          >
            {STEPS[3].label}
          </EuiButtonEmpty>
        )}
      </EuiText>
    );
  }
  return (
    <div data-test-subj="digitalExperienceErrorOccurrence">
      <EuiFlexGroup alignItems="center" responsive={false} gutterSize="s" wrap>
        <EuiFlexItem>
          <EuiTitle size="xs">
            <h3 aria-live="polite">
              {occurrence
                ? formatDate(occurrence.timestamp)
                : i18n.translate('xpack.digitalExperience.errors.loadingOccurrence', {
                    defaultMessage: 'Loading occurrence…',
                  })}
            </h3>
          </EuiTitle>
        </EuiFlexItem>
        {STEPS.map(({ direction, icon, label }) => (
          <EuiToolTip key={direction} content={label} disableScreenReaderOutput>
            <EuiButtonIcon
              data-test-subj={`digitalExperienceOccurrence-${direction}`}
              iconType={icon}
              display="base"
              aria-label={label}
              isDisabled={
                isLoading ||
                !(direction === 'first' || direction === 'previous'
                  ? occurrence?.hasPrevious
                  : occurrence?.hasNext)
              }
              onClick={() => {
                if (occurrence) {
                  setPosition(
                    direction === 'first' || direction === 'latest'
                      ? { direction }
                      : { direction, cursor: occurrence.cursor }
                  );
                }
              }}
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CHANGE_PAGE,
                element: ERRORS_EBT_ELEMENTS.OCCURRENCE_STEP,
              })}
            />
          </EuiToolTip>
        ))}
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      {!response || !occurrence ? (
        <EuiSkeletonText lines={4} />
      ) : (
        <>
          <OccurrenceLinks serviceName={serviceName} occurrence={occurrence} />
          <Activity
            occurrence={occurrence}
            breadcrumbs={response.breadcrumbs}
            contextUnavailable={response.contextUnavailable}
          />
          {isActive && response.replay && occurrence.sessionId && (
            <>
              <EuiSpacer size="m" />
              <ErrorReplay
                serviceName={serviceName}
                sessionId={occurrence.sessionId}
                timestamp={occurrence.timestamp}
                replay={response.replay}
              />
            </>
          )}
          <EuiSpacer size="l" />
          <EuiTitle size="xs">
            <h3>
              {i18n.translate('xpack.digitalExperience.errors.occurrenceStack', {
                defaultMessage: 'Exception details',
              })}
            </h3>
          </EuiTitle>
          <EuiSpacer size="s" />
          {occurrence.stacktrace ? (
            <PlaintextStacktrace
              type={occurrence.type ?? undefined}
              message={response.breadcrumbs.length ? undefined : (occurrence.message ?? undefined)}
              stacktrace={occurrence.stacktrace}
            />
          ) : (
            <EuiText size="s" css={{ overflowWrap: 'anywhere' }}>
              {occurrence.message || occurrence.type || UNKNOWN_ERROR_TYPE_LABEL}
            </EuiText>
          )}
        </>
      )}
    </div>
  );
}
