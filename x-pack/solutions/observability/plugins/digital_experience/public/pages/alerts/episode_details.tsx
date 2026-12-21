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
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import type { HttpSetup } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { createRepositoryClient } from '@kbn/server-route-repository-client';
import type { DefaultClientOptions } from '@kbn/server-route-repository-client';
import type { EpisodeDetailsExtensionProps } from '@kbn/alerting-v2-plugin/public';
import type { DigitalExperienceServerRouteRepository } from '../../../server';
import type { ActiveAlertSummary } from '../../../common/types/alerts';

const formatSessionId = (sessionId: string): string =>
  sessionId.length <= 16 ? sessionId : `${sessionId.slice(0, 8)}…${sessionId.slice(-4)}`;

/**
 * Digital Experience context for an alert's details: the link back to the view the alert is about
 * and up to 5 sample sessions, with replay links when replays exist.
 */
export function DigitalExperienceEpisodeDetails({
  http,
  episode,
}: EpisodeDetailsExtensionProps & { http: HttpSetup }) {
  const episodeId = episode['episode.id'];
  const client = useMemo(
    () =>
      createRepositoryClient<DigitalExperienceServerRouteRepository, DefaultClientOptions>({
        http,
      }),
    [http]
  );
  const [alert, setAlert] = useState<ActiveAlertSummary | undefined>();

  useEffect(() => {
    const controller = new AbortController();
    setAlert(undefined);
    client
      .fetch('GET /internal/digital_experience/alerts/active', {
        params: { query: { episodeId } },
        signal: controller.signal,
      })
      .then((response) => {
        if (!controller.signal.aborted) {
          setAlert(response.alerts[0]);
        }
      })
      .catch(() => {
        // The details are context only, so the rest of the alert shows without them.
      });
    return () => controller.abort();
  }, [client, episodeId]);

  if (!alert) {
    return null;
  }

  // Server-generated view and session URLs already carry `/s/{spaceId}` in a non-default space.
  const prependServerBasePath = (path: string) => `${http.basePath.serverBasePath}${path}`;

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj="digitalExperienceEpisodeDetails">
      <EuiTitle size="xxs">
        <h3>
          {i18n.translate('xpack.digitalExperience.alerts.episodeDetails.title', {
            defaultMessage: 'Digital Experience',
          })}
        </h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiButton
        size="s"
        iconType="external"
        href={prependServerBasePath(alert.viewUrl)}
        data-test-subj="digitalExperienceEpisodeOpenView"
      >
        {i18n.translate('xpack.digitalExperience.alerts.episodeDetails.openView', {
          defaultMessage: 'Open view',
        })}
      </EuiButton>
      {alert.sampleSessions.length > 0 && (
        <>
          <EuiSpacer size="m" />
          <EuiText size="xs" color="subdued">
            {i18n.translate('xpack.digitalExperience.alerts.episodeDetails.sampleSessionsLabel', {
              defaultMessage: 'Sample sessions',
            })}
          </EuiText>
          <EuiSpacer size="xs" />
          <EuiFlexGroup direction="column" gutterSize="xs">
            {alert.sampleSessions.map((sample) => (
              <EuiFlexItem key={sample.sessionId} grow={false}>
                <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                  <EuiFlexItem grow={false}>
                    <EuiLink
                      href={prependServerBasePath(sample.sessionUrl)}
                      title={sample.sessionId}
                      data-test-subj="digitalExperienceEpisodeSampleSessionLink"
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
                        data-test-subj="digitalExperienceEpisodeSampleReplayLink"
                      >
                        {i18n.translate('xpack.digitalExperience.alerts.episodeDetails.replay', {
                          defaultMessage: 'Replay',
                        })}
                      </EuiBadge>
                    </EuiFlexItem>
                  )}
                </EuiFlexGroup>
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        </>
      )}
    </EuiPanel>
  );
}
