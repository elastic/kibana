/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  EuiButton,
  EuiButtonIcon,
  EuiLoadingSpinner,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { useAbortableAsync } from '@kbn/react-hooks';
import {
  SessionReplayThumbnail,
  extractThumbnailSnapshot,
  parseReplayEvents,
} from '@kbn/session-replay-player';
import type { ReplayThumbnailSnapshot } from '@kbn/session-replay-player';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';
import { useApiClient } from '../../../hooks/use_api_client';
import { cachePreview, getCachedPreview } from './replay_preview_cache';

const PREVIEW_WIDTH_PX = 360;
const PREVIEW_HEIGHT_PX = 225;
// EUI caps a tooltip at 256px; the picture and the tooltip's 8px of padding on each side need more.
const TOOLTIP_PADDING_PX = 8;
const TOOLTIP_MAX_WIDTH_PX = PREVIEW_WIDTH_PX + 2 * TOOLTIP_PADDING_PX;

const playLabel = (duration: string): string =>
  i18n.translate('xpack.digitalExperience.sessions.table.replayButtonLabel', {
    defaultMessage: 'Play the replay of this session, {duration} long',
    values: { duration },
  });

const PREVIEW_UNAVAILABLE = i18n.translate(
  'xpack.digitalExperience.sessions.table.replayPreviewUnavailable',
  { defaultMessage: 'Preview unavailable' }
);

// Moving the pointer down a table crosses many rows; the preview is fetched only for the one the
// pointer rests on.
const HOVER_INTENT_MS = 200;

const previewSize = { width: PREVIEW_WIDTH_PX, height: PREVIEW_HEIGHT_PX };

/**
 * The first frame of the session's recording, read from the first page of its replay records. The
 * tooltip mounts it only while it shows, and it fetches once the pointer or focus has stayed for
 * `HOVER_INTENT_MS`.
 */
function ReplayPreview({
  serviceName,
  sessionId,
  cluster,
  loaded,
  onLoaded,
}: {
  serviceName: string;
  sessionId: string;
  cluster?: string | null;
  /** What an earlier hover already read; `null` when the recording has no first frame. */
  loaded: ReplayThumbnailSnapshot | null | undefined;
  onLoaded: (snapshot: ReplayThumbnailSnapshot | null) => void;
}) {
  const apiClient = useApiClient();
  const [intended, setIntended] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIntended(true), HOVER_INTENT_MS);
    return () => clearTimeout(timer);
  }, []);
  // Read through a ref so that storing the result does not run the request effect again.
  const loadedRef = useRef(loaded);
  loadedRef.current = loaded;
  const { loading, error } = useAbortableAsync(
    async ({ signal }) => {
      if (!intended || loadedRef.current !== undefined) {
        return;
      }
      const page = await apiClient.fetch(
        'GET /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}/replay/events',
        {
          signal,
          params: {
            path: { serviceName, sessionId },
            query: cluster ? { cluster } : undefined,
          },
        }
      );
      onLoaded(extractThumbnailSnapshot(parseReplayEvents(page.events)) ?? null);
    },
    [apiClient, serviceName, sessionId, cluster, intended, onLoaded]
  );

  return (
    <div
      css={{
        width: PREVIEW_WIDTH_PX,
        height: PREVIEW_HEIGHT_PX,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
      data-test-subj="digitalExperienceSessionReplayPreview"
    >
      {loaded === undefined && error ? (
        <EuiText
          size="s"
          color="subdued"
          data-test-subj="digitalExperienceSessionReplayPreviewError"
        >
          {PREVIEW_UNAVAILABLE}
        </EuiText>
      ) : loaded === undefined && (loading || !intended) ? (
        <EuiLoadingSpinner size="l" />
      ) : (
        <Suspense fallback={<EuiLoadingSpinner size="l" />}>
          <SessionReplayThumbnail snapshot={loaded ?? undefined} {...previewSize} />
        </Suspense>
      )}
    </div>
  );
}

/**
 * The duration of a session that has a recording, as a button that opens the session with the
 * player in view. Hovering it previews the recording's first frame.
 */
export function ReplayDurationButton({
  serviceName,
  sessionId,
  cluster,
  duration,
  href,
  compact = false,
  iconOnly = false,
}: {
  serviceName: string;
  sessionId: string;
  /** The remote cluster the session lives on, whose records the preview is read from. */
  cluster?: string | null;
  /** The formatted duration. */
  duration: string;
  /** The session's page, with the player in focus. */
  href: string;
  /**
   * A smaller button for a list item, whose preview opens to the left of it, as such a list sits
   * at the right edge of the page.
   */
  compact?: boolean;
  /** Only the play icon, for a list that shows the duration elsewhere. */
  iconOnly?: boolean;
}) {
  const { euiTheme } = useEuiTheme();
  // Keyed by the session it was read for, so that the button is safe to reuse for another one.
  const sessionKey = `${serviceName}:${sessionId}`;
  const [cached, setCached] = useState<{
    key: string;
    snapshot: ReplayThumbnailSnapshot | null;
  }>();
  // Frames read by any row are shared, so paging the table and coming back reads nothing again.
  const snapshot = cached?.key === sessionKey ? cached.snapshot : getCachedPreview(sessionKey);
  // Stable between renders: the preview's request depends on it, and a new function would abort and
  // restart a read that is still in flight.
  const onLoaded = useCallback(
    (loadedSnapshot: ReplayThumbnailSnapshot | null) => {
      cachePreview(sessionKey, loadedSnapshot);
      setCached({ key: sessionKey, snapshot: loadedSnapshot });
    },
    [sessionKey]
  );

  return (
    <EuiToolTip
      // The button's own label describes it; the tooltip is a picture.
      disableScreenReaderOutput
      position={compact ? 'left' : 'right'}
      css={{ '&&': { maxInlineSize: TOOLTIP_MAX_WIDTH_PX } }}
      content={
        <ReplayPreview
          serviceName={serviceName}
          sessionId={sessionId}
          cluster={cluster}
          loaded={snapshot}
          onLoaded={onLoaded}
        />
      }
    >
      {iconOnly ? (
        <EuiButtonIcon
          size="xs"
          color="primary"
          iconType="play"
          href={href}
          aria-label={playLabel(duration)}
          data-test-subj="digitalExperienceSessionPlayReplay"
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.PLAY_REPLAY,
            element: SESSIONS_EBT_ELEMENTS.PLAY_REPLAY_BUTTON,
          })}
        />
      ) : (
        <EuiButton
          size="s"
          color="primary"
          iconType="play"
          iconSize={compact ? 's' : 'm'}
          minWidth={false}
          css={
            compact
              ? {
                  blockSize: euiTheme.size.l,
                  paddingInline: euiTheme.size.s,
                  fontSize: euiTheme.size.m,
                }
              : undefined
          }
          href={href}
          aria-label={playLabel(duration)}
          data-test-subj="digitalExperienceSessionPlayReplay"
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.PLAY_REPLAY,
            element: compact
              ? SESSIONS_EBT_ELEMENTS.RAIL_PLAY_REPLAY_BUTTON
              : SESSIONS_EBT_ELEMENTS.PLAY_REPLAY_BUTTON,
          })}
        >
          {duration}
        </EuiButton>
      )}
    </EuiToolTip>
  );
}
