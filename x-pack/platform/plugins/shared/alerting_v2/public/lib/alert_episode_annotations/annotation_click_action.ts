/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { AnnotationClickDatum } from '@kbn/charts-plugin/public';
import type { Action } from '@kbn/ui-actions-plugin/public';
import { ANNOTATION_CLICK_TRIGGER } from '@kbn/ui-actions-plugin/common/trigger_ids';
import {
  ALERT_EPISODES_GROUP_ID_PREFIX,
  EPISODE_ID_COLUMN,
  EPISODE_STATE_COLUMN,
  RULE_ID_COLUMN,
  restoreEpisodeColumnNames,
} from '../../../common/alert_episode_annotations';

interface AnnotationClickContext {
  data: { annotations: AnnotationClickDatum[] };
}

export interface ClickedEpisode {
  episodeId: string;
  /** The annotation label, the rule ID. */
  label?: string;
  state?: string;
  /** The rule that produced the episode, when the annotation carries it. */
  ruleId?: string;
  icon?: string;
  color?: string;
  /** Every extra column the annotation carries, as the hover lists them. */
  extras: Record<string, unknown>;
  isRange: boolean;
  time: string;
  endTime?: string;
}

export interface EpisodeClick {
  /** The clicked rows, in the order and number the chart's hover lists them. */
  episodes: ClickedEpisode[];
  /** Rows of the clicked bucket the query left out, as the hover counts them. */
  skippedCount: number;
  episodeIds: string[];
  timeRange: { from: string; to: string };
}

const isEpisodeAnnotation = ({ groupId }: AnnotationClickDatum): boolean =>
  groupId?.startsWith(ALERT_EPISODES_GROUP_ID_PREFIX) ?? false;

const toClickedEpisode = ({
  extras: annotationExtras = {},
  label,
  time,
  endTime,
  icon,
  color,
  type,
}: AnnotationClickDatum): ClickedEpisode | undefined => {
  // The library group's columns carry display names; the rest of the code reads column names
  const extras = restoreEpisodeColumnNames(annotationExtras);
  const id = extras[EPISODE_ID_COLUMN];
  if (typeof id !== 'string') {
    return undefined;
  }
  const state = extras[EPISODE_STATE_COLUMN];
  const ruleId = extras[RULE_ID_COLUMN];
  return {
    episodeId: id,
    label,
    icon,
    color,
    extras,
    isRange: type === 'range',
    time,
    endTime,
    ...(typeof state === 'string' ? { state } : {}),
    ...(typeof ruleId === 'string' ? { ruleId } : {}),
  };
};

/** Reads the clicked episodes and the time span they cover, or `undefined` when there are none. */
const toEpisodeClick = (annotations: AnnotationClickDatum[]): EpisodeClick | undefined => {
  // A marker click also reports the episode ranges under it; the hover lists only the marker's
  // rows, so ranges count only when no marker was hit.
  const points = annotations.filter(({ type }) => type === 'point');
  const clicked = points.length > 0 ? points : annotations;
  const episodes = clicked.flatMap((datum) => {
    const episode = toClickedEpisode(datum);
    return episode ? [episode] : [];
  });
  if (episodes.length === 0) {
    return undefined;
  }
  const episodeIds = [...new Set(episodes.map(({ episodeId }) => episodeId))];
  const skippedCount = clicked.reduce((sum, { skippedCount: skipped = 0 }) => sum + skipped, 0);
  const times = clicked.flatMap(({ time, endTime }) => (endTime ? [time, endTime] : [time]));
  const sorted = [...times].sort();
  return {
    episodes,
    skippedCount,
    episodeIds,
    timeRange: { from: sorted[0], to: sorted[sorted.length - 1] },
  };
};

/** Reads a library group click: only the alert episodes group's annotations count. */
export const getEpisodeClick = (annotations: AnnotationClickDatum[]): EpisodeClick | undefined =>
  toEpisodeClick(annotations.filter(isEpisodeAnnotation));

/**
 * The group's annotation IDs start with its own ID. A hover has no group ID (Lens adds it to a
 * click from the panel's saved state), so it is matched by annotation ID.
 */
const isEpisodeAnnotationId = ({ id }: AnnotationClickDatum): boolean =>
  id.startsWith(ALERT_EPISODES_GROUP_ID_PREFIX);

/** Reads the annotations under the pointer as a click on them would, for the chart's hover. */
export const getEpisodeHover = (annotations: AnnotationClickDatum[]): EpisodeClick | undefined =>
  toEpisodeClick(annotations.filter(isEpisodeAnnotationId));

/** Hands the clicked episodes to `onEpisodesClick`, which decides what to show. */
export const createAlertEpisodesAnnotationClickAction = (
  onEpisodesClick: (click: EpisodeClick) => void
): Action<AnnotationClickContext> => ({
  id: 'alertingV2.annotationClick.openEpisodes',
  type: ANNOTATION_CLICK_TRIGGER,
  getDisplayName: () =>
    i18n.translate('xpack.alertingV2.alertEpisodesAnnotationClick.displayName', {
      defaultMessage: 'Open alert episodes',
    }),
  isCompatible: async ({ data }) => getEpisodeClick(data.annotations) !== undefined,
  execute: async ({ data }) => {
    const click = getEpisodeClick(data.annotations);
    if (click) {
      onEpisodesClick(click);
    }
  },
});
