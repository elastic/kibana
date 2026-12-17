/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, useCallback, useMemo } from 'react';
import { EuiLoadingSpinner, EuiFlexGroup } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { SessionReplayPlayer, parseReplayEvents } from '@kbn/session-replay-player';
import type { ReplayEventsLoader, ReplayMarker, ReplayRecording } from '@kbn/session-replay-player';
import { useApiClient } from '../../../hooks/use_api_client';
import { REPLAY_MARKER_STYLES } from '../utils/replay_markers';

/** The player fills its parent, which gives it this height. */
const REPLAY_HEIGHT_PX = 520;

const loadingFallback = (
  <EuiFlexGroup
    alignItems="center"
    justifyContent="center"
    css={{ height: '100%' }}
    data-test-subj="digitalExperienceSessionReplayLoading"
  >
    <EuiLoadingSpinner
      size="xl"
      aria-label={i18n.translate('xpack.digitalExperience.sessionDetail.replayLoadingLabel', {
        defaultMessage: 'Loading the replay',
      })}
    />
  </EuiFlexGroup>
);

/** The recording of a session, played from the pages the server reads from its replay records. */
export function SessionReplay({
  serviceName,
  sessionId,
  cluster,
  tabId,
  markers,
  initialOffsetMs,
}: {
  serviceName: string;
  sessionId: string;
  /** The remote cluster the session lives on, whose records the recording is read from. */
  cluster?: string | null;
  /** The browser tab whose recording is played; the session's first when left out. */
  tabId?: string | null;
  markers: ReplayMarker[];
  initialOffsetMs?: number;
}) {
  const apiClient = useApiClient();

  const loadEvents = useCallback<ReplayEventsLoader>(
    async ({ cursor, signal }) => {
      const page = await apiClient.fetch(
        'GET /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}/replay/events',
        {
          signal,
          params: {
            path: { serviceName, sessionId },
            query: {
              ...(cursor ? { cursor } : {}),
              ...(cluster ? { cluster } : {}),
              ...(tabId ? { tab: tabId } : {}),
            },
          },
        }
      );
      return { events: parseReplayEvents(page.events), nextCursor: page.nextCursor };
    },
    [apiClient, serviceName, sessionId, cluster, tabId]
  );
  const recording = useMemo<ReplayRecording>(
    () => ({ status: 'available', loadEvents }),
    [loadEvents]
  );

  return (
    <div css={{ height: REPLAY_HEIGHT_PX }} data-test-subj="digitalExperienceSessionReplay">
      <Suspense fallback={loadingFallback}>
        <SessionReplayPlayer
          // Each tab is its own recording, so changing it starts the player over.
          key={tabId ?? undefined}
          sessionId={sessionId}
          recording={recording}
          initialOffsetMs={initialOffsetMs}
          markers={markers}
          markerStyles={REPLAY_MARKER_STYLES}
          hasBorder
          borderRadius="m"
        />
      </Suspense>
    </div>
  );
}
