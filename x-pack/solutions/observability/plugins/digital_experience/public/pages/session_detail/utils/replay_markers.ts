/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReplayMarker, ReplayMarkerStyles } from '@kbn/session-replay-player';
import type { SessionPageVisit, SessionTimelineEvent } from '../../../../common/sessions';
import { CLICK_LABEL, UNKNOWN_PAGE } from '../../../labels';

/**
 * How the markers of a session look on the replay's seekbar: each page visit starts a segment of
 * the bar, in the colour of its page, and is drawn as a page icon, or as pages when several
 * merge. Errors and clicks keep the player's defaults.
 */
export const REPLAY_MARKER_STYLES: ReplayMarkerStyles = {
  navigation: { splitsLine: true, icon: 'document', clusterIcon: 'documents' },
};

const parseTimestamp = (timestamp: string): number | null => {
  const ms = Date.parse(timestamp);
  return Number.isFinite(ms) ? ms : null;
};

/**
 * The markers of a replay: a page change for each page visit, in the colour the rest of the
 * session details gives the page, an error for each error and a click for each click. Events with
 * a timestamp that does not parse are left out.
 */
export const toReplayMarkers = (
  pageVisits: SessionPageVisit[],
  timeline: SessionTimelineEvent[],
  pageColors: ReadonlyMap<string, string>
): ReplayMarker[] => {
  const navigation = pageVisits.flatMap((visit, index): ReplayMarker[] => {
    const timestamp = parseTimestamp(visit.startTime);
    const page = visit.page ?? UNKNOWN_PAGE;
    return timestamp === null
      ? []
      : [
          {
            id: `visit-${index}`,
            kind: 'navigation',
            timestamp,
            label: page,
            color: pageColors.get(page),
          },
        ];
  });

  const events = timeline.flatMap((event, index): ReplayMarker[] => {
    const timestamp = parseTimestamp(event.timestamp);
    if (timestamp === null || (event.kind !== 'error' && event.kind !== 'click')) {
      return [];
    }
    return [
      {
        id: `${event.kind}-${index}`,
        kind: event.kind,
        timestamp,
        // A click with no selector or XPath would otherwise read as the raw event name.
        label: event.detail ?? (event.kind === 'click' ? CLICK_LABEL : event.name),
      },
    ];
  });

  return [...navigation, ...events];
};
