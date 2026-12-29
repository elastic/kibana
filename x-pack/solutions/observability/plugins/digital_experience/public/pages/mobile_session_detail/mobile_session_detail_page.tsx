/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiButton,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPageSection,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { AppHeader, type AppHeaderBadge } from '@kbn/app-header';
import { getDateISORange } from '@kbn/timerange';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, MOBILE_SESSIONS_EBT_ELEMENTS } from '../../ebt_constants';
import { APPLICATION_SOURCE } from '../../../common/application_source';
import { CRASH_DELAY_MS } from '../../../common/mobile/crash_time';
import { mobileSessionDiscoverEsql } from '../../../common/mobile/discover';
import { sessionTimeRange } from '../session_detail/utils/session_discover';
import { useRouteBreadcrumb } from '../../breadcrumbs/use_route_breadcrumb';
import { LoadErrorPrompt } from '../../components/load_error_prompt';
import { useApplicationLinks } from '../../hooks/use_application_links';
import { useDigitalExperienceParams } from '../../hooks/use_digital_experience_params';
import { useDiscoverHref } from '../../hooks/use_discover_href';
import { useFormatters } from '../../hooks/use_formatters';
import { useIndices } from '../../hooks/use_indices';
import { useProjectRouting } from '../../hooks/use_project_routing';
import { useTimeRange } from '../../hooks/use_time_range';
import { OPEN_IN_DISCOVER_LABEL, PLATFORM_LABELS } from '../../labels';
import { shortSessionId } from '../../utils/describe_session';
import { pickSessionsListQuery } from '../../utils/sessions_list_query';
import { MobileSessionSummaryPanel } from './components/mobile_session_summary';
import { MobileSessionTimeline } from './components/mobile_session_timeline';
import { useMobileSession } from './hooks/use_mobile_session';

export function MobileSessionDetailPage({
  serviceName,
  sessionId,
}: {
  serviceName: string;
  sessionId: string;
}) {
  const formatters = useFormatters();
  const { timeRange } = useTimeRange();
  const { query } = useDigitalExperienceParams('/{serviceName}/sessions/{sessionId}');
  const { overviewHref, sessionsHref, crashesGroupHref } = useApplicationLinks(
    serviceName,
    APPLICATION_SOURCE.otel
  );
  const { detail, isLoading, isNotFound, error, refresh } = useMobileSession(
    serviceName,
    sessionId,
    query.cluster
  );

  const listQuery = useMemo(() => pickSessionsListQuery(query), [query]);
  const backHref = query.fromCrash ? crashesGroupHref(query.fromCrash) : sessionsHref(listQuery);
  const backLabel = query.fromCrash
    ? i18n.translate('xpack.digitalExperience.mobileSessionDetail.backToCrashes', {
        defaultMessage: 'Crashes',
      })
    : i18n.translate('xpack.digitalExperience.mobileSessionDetail.backToSessions', {
        defaultMessage: 'Sessions',
      });

  const sessionCluster = detail?.session.cluster ?? query.cluster;
  // Under cross-project search the events were read from the space's projects, so Discover has to
  // search the same ones rather than its own selection.
  const { isCrossProjectSearch } = useIndices();
  const spaceRouting = useProjectRouting();
  const projectRouting = isCrossProjectSearch ? spaceRouting : undefined;
  const discoverEsql = useMemo(
    () =>
      mobileSessionDiscoverEsql({
        serviceName,
        sessionId,
        cluster: sessionCluster,
        projectRouting,
      }),
    [serviceName, sessionId, sessionCluster, projectRouting]
  );
  const discoverTimeRange = useMemo(() => {
    if (detail) {
      const endMs = Date.parse(detail.session.endTime);
      const endWithDelay = Number.isFinite(endMs)
        ? new Date(endMs + CRASH_DELAY_MS).toISOString()
        : detail.session.endTime;
      return sessionTimeRange({ startTime: detail.session.startTime, endTime: endWithDelay });
    }
    const resolved = getDateISORange({ from: timeRange.rangeFrom, to: timeRange.rangeTo });
    const endMs = Date.parse(resolved.endDate);
    const endWithDelay = Number.isFinite(endMs)
      ? new Date(endMs + CRASH_DELAY_MS).toISOString()
      : resolved.endDate;
    return sessionTimeRange({ startTime: resolved.startDate, endTime: endWithDelay });
  }, [detail, timeRange]);
  const discoverHref = useDiscoverHref(discoverEsql, discoverTimeRange);

  const shortId = shortSessionId(sessionId);
  const title = i18n.translate('xpack.digitalExperience.mobileSessionDetail.title', {
    defaultMessage: 'Session {id}',
    values: { id: shortId },
  });

  useRouteBreadcrumb([
    { text: serviceName, href: overviewHref },
    { text: backLabel, href: backHref },
    { text: shortId },
  ]);

  const badges = useMemo<AppHeaderBadge[]>(() => {
    if (!detail) return [];
    const { session } = detail;
    const list: AppHeaderBadge[] = [];
    if (session.platform) {
      list.push({ label: PLATFORM_LABELS[session.platform], color: 'hollow' });
    }
    if (session.crashCount > 0) {
      list.push({
        label: i18n.translate('xpack.digitalExperience.mobileSessionDetail.badge.crashed', {
          defaultMessage: 'Crashed',
        }),
        color: 'danger',
      });
    }
    if (session.anrCount + session.hangCount > 0) {
      list.push({
        label: i18n.translate('xpack.digitalExperience.mobileSessionDetail.badge.freeze', {
          defaultMessage: 'ANR / Hang',
        }),
        color: 'warning',
      });
    }
    if (session.backgroundOnly) {
      list.push({
        label: i18n.translate('xpack.digitalExperience.mobileSessionDetail.badge.background', {
          defaultMessage: 'Background-only',
        }),
        color: 'hollow',
      });
    }
    if (session.cluster) {
      list.push({ label: session.cluster, color: 'hollow' });
    }
    return list;
  }, [detail]);

  return (
    <>
      <AppHeader
        title={title}
        back={{ href: backHref, label: backLabel }}
        badges={badges}
        menu={{
          items: discoverHref
            ? [
                {
                  id: 'openInDiscover',
                  order: 1,
                  label: OPEN_IN_DISCOVER_LABEL,
                  iconType: 'discoverApp',
                  href: discoverHref,
                  testId: 'digitalExperienceMobileSessionOpenDiscover',
                },
              ]
            : [],
        }}
      />

      <EuiPageSection paddingSize="l" data-test-subj="digitalExperienceMobileSessionDetailPage">
        {isLoading && <EuiSkeletonText lines={6} isLoading />}

        {isNotFound && (
          <EuiEmptyPrompt
            iconType="magnify"
            title={
              <h3>
                {i18n.translate('xpack.digitalExperience.mobileSessionDetail.notFoundTitle', {
                  defaultMessage: 'Mobile session not found',
                })}
              </h3>
            }
            body={
              <EuiText size="s" color="subdued">
                {i18n.translate('xpack.digitalExperience.mobileSessionDetail.notFoundBody', {
                  defaultMessage:
                    'No session summary exists for session {sessionId}. It may have expired past retention, not been summarized yet, or belong to another application.',
                  values: { sessionId },
                })}
              </EuiText>
            }
            actions={
              <EuiFlexGroup gutterSize="s" justifyContent="center" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiButton
                    data-test-subj="digitalExperienceMobileSessionDetailBackButton"
                    size="s"
                    href={backHref}
                    {...getEbtProps({
                      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.BACK_TO_SESSIONS,
                      element: MOBILE_SESSIONS_EBT_ELEMENTS.BACK_TO_SESSIONS,
                    })}
                  >
                    {backLabel}
                  </EuiButton>
                </EuiFlexItem>
                {discoverHref && (
                  <EuiFlexItem grow={false}>
                    <EuiButton
                      data-test-subj="digitalExperienceMobileSessionDetailDiscoverButton"
                      size="s"
                      fill
                      iconType="discoverApp"
                      href={discoverHref}
                      {...getEbtProps({
                        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_IN_DISCOVER,
                        element: MOBILE_SESSIONS_EBT_ELEMENTS.OPEN_IN_DISCOVER,
                      })}
                    >
                      {OPEN_IN_DISCOVER_LABEL}
                    </EuiButton>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            }
          />
        )}

        {error && (
          <LoadErrorPrompt
            data-test-subj="digitalExperienceMobileSessionDetailError"
            retryDataTestSubj="digitalExperienceMobileSessionDetailRetry"
            retryEbtElement="mobileSessionDetailRetry"
            title={i18n.translate('xpack.digitalExperience.mobileSessionDetail.loadErrorTitle', {
              defaultMessage: 'Could not load mobile session',
            })}
            error={error}
            onRetry={refresh}
          />
        )}

        {detail && (
          <>
            <MobileSessionSummaryPanel
              detail={detail}
              formatters={formatters}
              discoverHref={discoverHref}
            />
            <EuiSpacer size="m" />
            <MobileSessionTimeline
              key={detail.session.sessionId}
              session={detail.session}
              events={detail.events}
              counts={detail.counts}
              formatters={formatters}
            />
          </>
        )}
      </EuiPageSection>
    </>
  );
}
