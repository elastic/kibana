/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiCopy,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiStat,
  EuiText,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { KbnInfoCallout } from '@kbn/ui-callout';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  MOBILE_SESSIONS_EBT_ELEMENTS,
} from '../../../ebt_constants';
import {
  MOBILE_SESSION_TIMELINE_LIMIT,
  type MobileSessionDetailResponse,
} from '../../../../common/mobile/sessions';
import { MOBILE_MAX_CRASH_DELAY_HOURS } from '../../../../common/sessions';
import type { Formatters } from '../../../hooks/use_formatters';
import { ANONYMOUS_USER, PLATFORM_LABELS } from '../../../labels';
import { locationOf } from '../../../utils/describe_session';
import { formatAppStart } from '../../../utils/format_app_start';
import { formatDurationMs } from '../../../utils/format_duration';
import { formatSessionDuration } from '../../../utils/format_session_duration';

export function MobileSessionSummaryPanel({
  detail,
  formatters,
  discoverHref,
}: {
  detail: MobileSessionDetailResponse;
  formatters: Formatters;
  discoverHref?: string;
}) {
  const { session, eventsTruncated, delayedCrashCount, isPartial } = detail;
  const freezes = session.anrCount + session.hangCount;
  const location = locationOf(session);
  const osDisplay = session.osName
    ? [session.osName, session.osVersion].filter(Boolean).join(' ')
    : session.platform
      ? PLATFORM_LABELS[session.platform]
      : null;
  const deviceDisplay = [session.deviceManufacturer, session.deviceModel].filter(Boolean).join(' ');
  const appStartDisplay = formatAppStart(session);

  const metadataItems = [
    {
      title: i18n.translate('xpack.digitalExperience.mobileSessionDetail.meta.started', {
        defaultMessage: 'Started',
      }),
      description: formatters.formatDate(session.startTime),
    },
    {
      title: i18n.translate('xpack.digitalExperience.mobileSessionDetail.meta.user', {
        defaultMessage: 'User',
      }),
      description: session.user ?? ANONYMOUS_USER,
    },
    ...(session.installationId
      ? [
          {
            title: i18n.translate('xpack.digitalExperience.mobileSessionDetail.meta.installId', {
              defaultMessage: 'Install ID',
            }),
            description: (
              <EuiCopy textToCopy={session.installationId}>
                {(copy) => (
                  <EuiLink
                    data-test-subj="digitalExperienceMetadataItemsLink"
                    onClick={copy}
                    color="text"
                    {...getEbtProps({
                      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.COPY_SESSION_ID,
                      element: MOBILE_SESSIONS_EBT_ELEMENTS.COPY_INSTALL_ID,
                    })}
                  >
                    <code>{session.installationId}</code>{' '}
                    <EuiIcon type="copy" size="s" aria-hidden={true} />
                  </EuiLink>
                )}
              </EuiCopy>
            ),
          },
        ]
      : []),
    ...(session.release
      ? [
          {
            title: i18n.translate('xpack.digitalExperience.mobileSessionDetail.meta.release', {
              defaultMessage: 'Release',
            }),
            description: session.release,
          },
        ]
      : []),
    // Its own item, so a long hash wraps as one and the copy control stays beside it.
    ...(session.buildId
      ? [
          {
            title: i18n.translate('xpack.digitalExperience.mobileSessionDetail.meta.build', {
              defaultMessage: 'Build',
            }),
            description: (
              <EuiCopy textToCopy={session.buildId}>
                {(copy) => (
                  <EuiLink
                    data-test-subj="digitalExperienceMobileSessionBuildId"
                    onClick={copy}
                    color="text"
                    {...getEbtProps({
                      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.COPY_SESSION_ID,
                      element: MOBILE_SESSIONS_EBT_ELEMENTS.COPY_BUILD_ID,
                    })}
                  >
                    <code css={{ overflowWrap: 'anywhere' }}>{session.buildId}</code>{' '}
                    <EuiIcon type="copy" size="s" aria-hidden={true} />
                  </EuiLink>
                )}
              </EuiCopy>
            ),
          },
        ]
      : []),
    ...(osDisplay
      ? [
          {
            title: i18n.translate('xpack.digitalExperience.mobileSessionDetail.meta.os', {
              defaultMessage: 'OS',
            }),
            description: osDisplay,
          },
        ]
      : []),
    ...(deviceDisplay
      ? [
          {
            title: i18n.translate('xpack.digitalExperience.mobileSessionDetail.meta.device', {
              defaultMessage: 'Device',
            }),
            description: deviceDisplay,
          },
        ]
      : []),
    ...(session.connectionType
      ? [
          {
            title: i18n.translate('xpack.digitalExperience.mobileSessionDetail.meta.network', {
              defaultMessage: 'Network',
            }),
            description: session.connectionType,
          },
        ]
      : []),
    ...(location
      ? [
          {
            title: i18n.translate('xpack.digitalExperience.mobileSessionDetail.meta.location', {
              defaultMessage: 'Location',
            }),
            description: location,
          },
        ]
      : []),
    ...(session.environment
      ? [
          {
            title: i18n.translate('xpack.digitalExperience.mobileSessionDetail.meta.environment', {
              defaultMessage: 'Environment',
            }),
            description: session.environment,
          },
        ]
      : []),
    ...(appStartDisplay
      ? [
          {
            title: i18n.translate('xpack.digitalExperience.mobileSessionDetail.meta.appStart', {
              defaultMessage: 'App start',
            }),
            description: appStartDisplay,
          },
        ]
      : []),
  ];

  const showAndroidScreenHint =
    session.platform === 'android' &&
    session.screenViewCount === 0 &&
    session.screenNames.length === 0 &&
    session.tapCount === 0;

  return (
    <div data-test-subj="digitalExperienceMobileSessionSummary">
      <EuiPanel paddingSize="m" hasBorder hasShadow={false}>
        <EuiFlexGroup gutterSize="l" responsive wrap>
          <EuiFlexItem grow={false}>
            <EuiStat
              titleSize="s"
              title={formatSessionDuration(session.durationMs)}
              description={i18n.translate(
                'xpack.digitalExperience.mobileSessionDetail.stat.duration',
                { defaultMessage: 'Duration' }
              )}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiStat
              titleSize="s"
              titleColor={session.crashCount > 0 ? 'danger' : 'default'}
              title={formatters.formatNumber(session.crashCount)}
              description={i18n.translate(
                'xpack.digitalExperience.mobileSessionDetail.stat.crashes',
                { defaultMessage: 'Crashes' }
              )}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiStat
              titleSize="s"
              titleColor={freezes > 0 ? 'accent' : 'default'}
              title={formatters.formatNumber(freezes)}
              description={i18n.translate(
                'xpack.digitalExperience.mobileSessionDetail.stat.freezes',
                { defaultMessage: 'ANRs / hangs' }
              )}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiStat
              titleSize="s"
              title={formatters.formatNumber(session.exceptionCount)}
              description={i18n.translate(
                'xpack.digitalExperience.mobileSessionDetail.stat.errors',
                { defaultMessage: 'Exceptions (incl. crashes)' }
              )}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiStat
              titleSize="s"
              titleColor={session.failedRequestCount > 0 ? 'danger' : 'default'}
              title={`${formatters.formatNumber(session.failedRequestCount)} / ${formatters.formatNumber(session.httpRequestCount)}`}
              description={
                session.httpRequestAvgMs !== null
                  ? i18n.translate(
                      'xpack.digitalExperience.mobileSessionDetail.stat.requestsWithAvg',
                      {
                        defaultMessage: 'Failed / HTTP req ({avg} avg)',
                        values: { avg: formatDurationMs(session.httpRequestAvgMs) },
                      }
                    )
                  : i18n.translate('xpack.digitalExperience.mobileSessionDetail.stat.requests', {
                      defaultMessage: 'Failed / HTTP requests',
                    })
              }
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiStat
              titleSize="s"
              title={formatters.formatNumber(session.screenViewCount)}
              description={i18n.translate(
                'xpack.digitalExperience.mobileSessionDetail.stat.screens',
                { defaultMessage: 'Screen views' }
              )}
            />
          </EuiFlexItem>
        </EuiFlexGroup>

        <EuiSpacer size="m" />

        <EuiDescriptionList type="inline" compressed listItems={metadataItems} />

        {session.screenNames.length > 0 && (
          <>
            <EuiSpacer size="s" />
            <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false} wrap>
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued">
                  {i18n.translate('xpack.digitalExperience.mobileSessionDetail.screensVisited', {
                    defaultMessage: 'Screens:',
                  })}
                </EuiText>
              </EuiFlexItem>
              {session.screenNames.slice(0, 12).map((screen) => (
                <EuiFlexItem key={screen} grow={false}>
                  <EuiBadge color="hollow">{screen}</EuiBadge>
                </EuiFlexItem>
              ))}
              {session.screenNames.length > 12 && (
                <EuiFlexItem grow={false}>
                  <EuiText size="xs" color="subdued">
                    {i18n.translate('xpack.digitalExperience.mobileSessionDetail.moreScreens', {
                      defaultMessage: '+{count} more',
                      values: { count: session.screenNames.length - 12 },
                    })}
                  </EuiText>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          </>
        )}
      </EuiPanel>

      {isPartial && (
        <>
          <EuiSpacer size="s" />
          <KbnInfoCallout
            size="s"
            title={i18n.translate('xpack.digitalExperience.mobileSessionDetail.partialTitle', {
              defaultMessage: 'Partial session timeline',
            })}
            text={i18n.translate('xpack.digitalExperience.mobileSessionDetail.partialText', {
              defaultMessage:
                'You do not have read access to all mobile log, trace, or summary indices, so some events may be missing.',
            })}
          />
        </>
      )}

      {delayedCrashCount > 0 && (
        <>
          <EuiSpacer size="s" />
          <KbnInfoCallout
            size="s"
            data-test-subj="digitalExperienceMobileSessionDelayedCrashNotice"
            title={i18n.translate('xpack.digitalExperience.mobileSessionDetail.delayedCrashTitle', {
              defaultMessage: 'Delayed crash report placed at crash time',
            })}
            text={i18n.translate('xpack.digitalExperience.mobileSessionDetail.delayedCrashText', {
              defaultMessage:
                'EDOT iOS exports crashes on the next launch (within {hours} hours). The timeline places {count, plural, one {this crash} other {these # crashes}} when the crash occurred and notes when it was reported.',
              values: { hours: MOBILE_MAX_CRASH_DELAY_HOURS, count: delayedCrashCount },
            })}
          />
        </>
      )}

      {eventsTruncated && (
        <>
          <EuiSpacer size="s" />
          <KbnInfoCallout
            size="s"
            data-test-subj="digitalExperienceMobileSessionTruncatedNotice"
            title={i18n.translate('xpack.digitalExperience.mobileSessionDetail.truncatedTitle', {
              defaultMessage: 'Showing {limit} events',
              values: { limit: formatters.formatNumber(MOBILE_SESSION_TIMELINE_LIMIT) },
            })}
            text={
              discoverHref ? (
                <>
                  {i18n.translate('xpack.digitalExperience.mobileSessionDetail.truncatedText', {
                    defaultMessage:
                      'This session recorded more events than the timeline displays at once. It lists the crashes, ANRs, hangs and errors first, then the earliest of the other events. ',
                  })}
                  <EuiLink
                    data-test-subj="digitalExperienceMobileSessionSummaryPanelOpenAllEventsInDiscoverLink"
                    href={discoverHref}
                    {...getEbtProps({
                      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_IN_DISCOVER,
                      element: MOBILE_SESSIONS_EBT_ELEMENTS.OPEN_IN_DISCOVER,
                    })}
                  >
                    {i18n.translate(
                      'xpack.digitalExperience.mobileSessionDetail.truncatedDiscoverLink',
                      { defaultMessage: 'Open all events in Discover' }
                    )}
                  </EuiLink>
                </>
              ) : (
                i18n.translate('xpack.digitalExperience.mobileSessionDetail.truncatedTextNoLink', {
                  defaultMessage:
                    'This session recorded more events than the timeline displays at once. It lists the crashes, ANRs, hangs and errors first, then the earliest of the other events.',
                })
              )
            }
          />
        </>
      )}

      {showAndroidScreenHint && (
        <>
          <EuiSpacer size="s" />
          <KbnInfoCallout
            size="s"
            title={i18n.translate('xpack.digitalExperience.mobileSessionDetail.androidHintTitle', {
              defaultMessage: 'No screen views or taps recorded',
            })}
            text={i18n.translate('xpack.digitalExperience.mobileSessionDetail.androidHintText', {
              defaultMessage:
                'EDOT Android does not emit screen view spans or widget taps by default unless instrumented. Crashes, ANRs, HTTP requests, exceptions, and logs still appear on the timeline.',
            })}
          />
        </>
      )}
    </div>
  );
}
