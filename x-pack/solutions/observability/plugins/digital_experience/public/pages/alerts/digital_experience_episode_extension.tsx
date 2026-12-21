/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import type { EpisodeDetailsExtensionProps } from '@kbn/alerting-v2-episodes-ui/episode_details_extensions';
import type { HttpStart } from '@kbn/core-http-browser';
import { i18n } from '@kbn/i18n';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { readDigitalExperienceViewArtifact } from '../../../common/alert_artifact';
import { buildAlertGroupViewUrl } from '../../../common/alert_templates';
import type { AlertSampleSession, AlertSampleSessionsResponse } from '../../../common/types/alerts';

const GROUP_VALUE_KEYS = [
  'page',
  'version',
  'environment',
  'exception_type',
  'exception_message',
] as const;

const SAMPLE_SESSIONS_PATH = '/internal/digital_experience/alerts/sample_sessions';

const formatSessionId = (sessionId: string): string =>
  sessionId.length <= 16 ? sessionId : `${sessionId.slice(0, 8)}…${sessionId.slice(-4)}`;

const toNonEmptyString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value : undefined;

const parseEpisodeData = (raw: string | null | undefined): Record<string, unknown> => {
  if (!raw) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
};

/**
 * Renders Digital Experience investigation context inside Universal Alerting's episode details
 * flyout and page: an "Open view" link that restores the rule's filters, firing group, and time
 * window, plus up to 5 sample sessions (with Session Replay links) for web apps.
 */
export function DigitalExperienceEpisodeExtension({
  episode,
  rule,
  compressed,
}: EpisodeDetailsExtensionProps) {
  const { http } = useKibana<{ http: HttpStart }>().services;
  const artifact = useMemo(
    () => readDigitalExperienceViewArtifact(rule.artifacts),
    [rule.artifacts]
  );

  const context = useMemo(() => {
    if (!artifact) {
      return null;
    }
    const data = parseEpisodeData(episode.episode_data);
    const groupValues: Record<string, string> = {};
    for (const key of GROUP_VALUE_KEYS) {
      const value = toNonEmptyString(data[key]);
      if (value) {
        groupValues[key] = value;
      }
    }
    const serviceName = toNonEmptyString(data.application) ?? artifact.service_name;
    const environment = groupValues.environment ?? artifact.environment;
    const rangeFrom = toNonEmptyString(data.range_from) ?? episode.first_timestamp;
    const rangeTo = toNonEmptyString(data.range_to) ?? episode.last_timestamp;
    const viewPath = buildAlertGroupViewUrl({
      serviceName,
      templateId: artifact.template_id,
      baseViewUrl: artifact.view_path,
      groupValues,
      rangeFrom,
      rangeTo,
    });
    return {
      serviceName,
      environment,
      page: groupValues.page,
      version: groupValues.version,
      rangeFrom,
      rangeTo,
      // A release regression compares versions, so the sessions of the day say little; a mobile
      // application has no sample sessions.
      hasSampleSessions: !artifact.is_mobile && artifact.template_id !== 'release_regression',
      viewHref: http.basePath.prepend(viewPath),
    };
  }, [artifact, episode.episode_data, episode.first_timestamp, episode.last_timestamp, http]);

  const [sampleSessions, setSampleSessions] = useState<AlertSampleSession[]>([]);
  const [isLoadingSessions, setIsLoadingSessions] = useState(false);

  useEffect(() => {
    if (!context || !context.hasSampleSessions) {
      setSampleSessions([]);
      setIsLoadingSessions(false);
      return;
    }

    const controller = new AbortController();
    setIsLoadingSessions(true);
    http
      .post<AlertSampleSessionsResponse>(SAMPLE_SESSIONS_PATH, {
        body: JSON.stringify({
          serviceName: context.serviceName,
          ...(context.environment ? { environment: context.environment } : {}),
          ...(context.page ? { page: context.page } : {}),
          ...(context.version ? { version: context.version } : {}),
          rangeFrom: context.rangeFrom,
          rangeTo: context.rangeTo,
        }),
        signal: controller.signal,
      })
      .then((response) => {
        if (!controller.signal.aborted) {
          setSampleSessions(response.sampleSessions);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSampleSessions([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingSessions(false);
        }
      });

    return () => controller.abort();
  }, [context, http]);

  if (!context) {
    return null;
  }

  // Server-generated session URLs already carry `/s/{spaceId}` when in a non-default space.
  const prependServerBasePath = (path: string) => `${http.basePath.serverBasePath}${path}`;

  return (
    <EuiPanel
      hasBorder
      paddingSize={compressed ? 's' : 'm'}
      data-test-subj="digitalExperienceEpisodeExtension"
    >
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" gutterSize="s" wrap>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xxs">
            <h3>
              {i18n.translate('xpack.digitalExperience.alerts.extension.title', {
                defaultMessage: 'Digital Experience',
              })}
            </h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton
            size="s"
            iconType="external"
            href={context.viewHref}
            data-test-subj="digitalExperienceActiveAlertOpenView"
          >
            {i18n.translate('xpack.digitalExperience.alerts.tab.openView', {
              defaultMessage: 'Open view',
            })}
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>

      {context.hasSampleSessions && (isLoadingSessions || sampleSessions.length > 0) && (
        <>
          <EuiSpacer size="s" />
          <EuiFlexGroup alignItems="center" gutterSize="s" wrap responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {i18n.translate('xpack.digitalExperience.alerts.tab.sampleSessionsLabel', {
                  defaultMessage: 'Sample sessions:',
                })}
              </EuiText>
            </EuiFlexItem>
            {isLoadingSessions ? (
              <EuiFlexItem grow={false}>
                <EuiLoadingSpinner size="s" />
              </EuiFlexItem>
            ) : (
              sampleSessions.map((sample) => (
                <EuiFlexItem key={sample.sessionId} grow={false}>
                  <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
                    <EuiFlexItem grow={false}>
                      <EuiLink
                        href={prependServerBasePath(sample.sessionUrl)}
                        title={sample.sessionId}
                        data-test-subj="digitalExperienceAlertSampleSessionLink"
                      >
                        <code>{formatSessionId(sample.sessionId)}</code>
                      </EuiLink>
                    </EuiFlexItem>
                    {sample.hasReplay && sample.replayUrl && (
                      <EuiFlexItem grow={false}>
                        <EuiBadge
                          color="primary"
                          iconType="play"
                          href={prependServerBasePath(sample.replayUrl)}
                          data-test-subj="digitalExperienceAlertSampleReplayLink"
                        >
                          {i18n.translate('xpack.digitalExperience.alerts.tab.replay', {
                            defaultMessage: 'Replay',
                          })}
                        </EuiBadge>
                      </EuiFlexItem>
                    )}
                  </EuiFlexGroup>
                </EuiFlexItem>
              ))
            )}
          </EuiFlexGroup>
        </>
      )}
    </EuiPanel>
  );
}
