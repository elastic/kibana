/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonIcon,
  EuiCopy,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiPanel,
  EuiSpacer,
  EuiStat,
  EuiText,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { SessionSummary as Session } from '../../../../common/sessions';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';
import type { Formatters } from '../../../hooks/use_formatters';
import { formatSessionDuration } from '../../../utils/format_session_duration';
import { clientOf, locationOf } from '../../../utils/describe_session';
import { WebVitalBadges } from '../../../components/web_vital_badges';

const UNKNOWN = i18n.translate('xpack.digitalExperience.sessionDetail.summary.unknownValue', {
  defaultMessage: 'Unknown',
});

/** The session's totals, who and what it ran on, and its Core Web Vitals. */
export function SessionSummary({
  session,
  formatters: { formatDate, formatNumber },
}: {
  session: Session;
  formatters: Formatters;
}) {
  const stats = [
    {
      id: 'duration',
      title: formatSessionDuration(session.durationMs),
      description: i18n.translate('xpack.digitalExperience.sessionDetail.summary.durationLabel', {
        defaultMessage: 'Duration',
      }),
    },
    {
      id: 'pages',
      title: formatNumber(session.pageViewCount),
      // Page views, not page loads: in-app navigations count too.
      description: i18n.translate('xpack.digitalExperience.sessionDetail.summary.pagesLabel', {
        defaultMessage: 'Page views',
      }),
    },
    {
      id: 'pageLoads',
      title: formatNumber(session.pageLoadCount),
      description: i18n.translate('xpack.digitalExperience.sessionDetail.summary.pageLoadsLabel', {
        defaultMessage: 'Page loads',
      }),
    },
    {
      id: 'clicks',
      title: formatNumber(session.clickCount),
      description: i18n.translate('xpack.digitalExperience.sessionDetail.summary.clicksLabel', {
        defaultMessage: 'Clicks',
      }),
    },
    {
      id: 'jsErrors',
      title: formatNumber(session.jsErrorCount),
      titleColor: session.jsErrorCount > 0 ? ('danger' as const) : undefined,
      description: i18n.translate('xpack.digitalExperience.sessionDetail.summary.jsErrorsLabel', {
        defaultMessage: 'JS errors',
      }),
    },
    {
      id: 'failedRequests',
      title: formatNumber(session.failedRequestCount),
      titleColor: session.failedRequestCount > 0 ? ('danger' as const) : undefined,
      description: i18n.translate(
        'xpack.digitalExperience.sessionDetail.summary.failedRequestsLabel',
        {
          defaultMessage: 'Failed requests of {count}',
          values: { count: formatNumber(session.httpRequestCount) },
        }
      ),
    },
    {
      id: 'frustration',
      title: formatNumber(session.frustration.total),
      titleColor: session.frustration.total > 0 ? ('danger' as const) : undefined,
      description: i18n.translate(
        'xpack.digitalExperience.sessionDetail.summary.frustrationLabel',
        {
          defaultMessage: 'Frustration signals',
        }
      ),
      breakdown:
        session.frustration.total === 0
          ? i18n.translate('xpack.digitalExperience.sessionDetail.summary.frustrationHint', {
              defaultMessage: 'None. Reported by EDOT Browser with frustration detection.',
            })
          : i18n.translate('xpack.digitalExperience.sessionDetail.summary.frustrationBreakdown', {
              defaultMessage: '{rage} rage, {dead} dead, {error} error clicks',
              values: {
                rage: formatNumber(session.frustration.rageClicks),
                dead: formatNumber(session.frustration.deadClicks),
                error: formatNumber(session.frustration.errorClicks),
              },
            }),
    },
  ];

  // The user, start, environment and outcome are in the page header.
  const metadata = [
    {
      title: i18n.translate('xpack.digitalExperience.sessionDetail.summary.sessionIdLabel', {
        defaultMessage: 'Session ID',
      }),
      description: (
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
          <EuiFlexItem grow={false} css={{ minWidth: 0, wordBreak: 'break-all' }}>
            {session.sessionId}
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiCopy textToCopy={session.sessionId}>
              {(copy) => (
                <EuiButtonIcon
                  size="xs"
                  color="text"
                  iconType="copy"
                  aria-label={i18n.translate(
                    'xpack.digitalExperience.sessionDetail.summary.copySessionIdLabel',
                    { defaultMessage: 'Copy session ID' }
                  )}
                  data-test-subj="digitalExperienceSessionCopyId"
                  {...getEbtProps({
                    action: DIGITAL_EXPERIENCE_EBT_ACTIONS.COPY_SESSION_ID,
                    element: SESSIONS_EBT_ELEMENTS.COPY_SESSION_ID,
                  })}
                  onClick={copy}
                />
              )}
            </EuiCopy>
          </EuiFlexItem>
        </EuiFlexGroup>
      ),
    },
    {
      title: i18n.translate('xpack.digitalExperience.sessionDetail.summary.endTimeLabel', {
        defaultMessage: 'Last activity',
      }),
      description: formatDate(session.endTime),
    },
    {
      title: i18n.translate('xpack.digitalExperience.sessionDetail.summary.clientLabel', {
        defaultMessage: 'Browser and OS',
      }),
      description: clientOf(session) || UNKNOWN,
    },
    {
      title: i18n.translate('xpack.digitalExperience.sessionDetail.summary.locationLabel', {
        defaultMessage: 'Location',
      }),
      description: locationOf(session) ?? UNKNOWN,
    },
    {
      title: i18n.translate('xpack.digitalExperience.sessionDetail.summary.entryExitLabel', {
        defaultMessage: 'Entry and exit pages',
      }),
      description: [session.entryPage ?? UNKNOWN, session.exitPage ?? UNKNOWN].join(' → '),
    },
  ];

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj="digitalExperienceSessionSummary">
      <EuiFlexGroup gutterSize="l" wrap responsive={false}>
        {stats.map(({ id, title, titleColor, description, breakdown }) => (
          <EuiFlexItem key={id} grow={false} css={{ minWidth: 120 }}>
            <EuiStat
              data-test-subj={`digitalExperienceSessionStat-${id}`}
              title={title}
              titleColor={titleColor}
              titleSize="s"
              description={description}
            />
            {breakdown && (
              <EuiText
                size="xs"
                color="subdued"
                data-test-subj={`digitalExperienceSessionStatBreakdown-${id}`}
              >
                {breakdown}
              </EuiText>
            )}
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
      <EuiHorizontalRule margin="m" />
      <EuiDescriptionList
        data-test-subj="digitalExperienceSessionMetadata"
        type="responsiveColumn"
        compressed
        listItems={metadata}
      />
      <WebVitalsSection session={session} />
    </EuiPanel>
  );
}

const WebVitalsSection = ({ session }: { session: Session }) =>
  Object.values(session.webVitals).some((value) => value !== null) ? (
    <>
      <EuiSpacer size="m" />
      <EuiText size="xs" color="subdued">
        {i18n.translate('xpack.digitalExperience.sessionDetail.summary.webVitalsLabel', {
          defaultMessage: 'Core Web Vitals',
        })}
      </EuiText>
      <EuiSpacer size="xs" />
      <WebVitalBadges
        webVitals={session.webVitals}
        data-test-subj="digitalExperienceSessionVitals"
      />
    </>
  ) : null;
