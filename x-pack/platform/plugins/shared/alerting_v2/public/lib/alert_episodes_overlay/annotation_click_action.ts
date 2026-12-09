/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { AnnotationClickDatum } from '@kbn/charts-plugin/public';
import type { Action } from '@kbn/ui-actions-plugin/public';
import { isPocSettingEnabled } from '../poc_settings';
import { ANNOTATION_CLICK_TRIGGER } from '@kbn/ui-actions-plugin/common/trigger_ids';

/** Prefix of the library groups the annotation group task creates, one per space. */
export const ALERT_EPISODES_GROUP_ID_PREFIX = 'alerting-v2-alert-episodes-';
const EPISODE_ID_EXTRA = 'episode.id';
const EPISODE_STATE_EXTRA = 'episode_state';
const RULE_ID_EXTRA = 'rule.id';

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
  episodes: ClickedEpisode[];
  episodeIds: string[];
  timeRange: { from: string; to: string };
}

const isEpisodeAnnotation = ({ groupId }: AnnotationClickDatum): boolean =>
  groupId?.startsWith(ALERT_EPISODES_GROUP_ID_PREFIX) ?? false;

/** Reads the clicked episodes and the time span they cover, or `undefined` for another group. */
export const getEpisodeClick = (annotations: AnnotationClickDatum[]): EpisodeClick | undefined => {
  const episodes = annotations.filter(isEpisodeAnnotation);
  const clicked = new Map<string, ClickedEpisode>();
  episodes.forEach(({ extras, label, time, endTime, icon, color, type }) => {
    const id = extras?.[EPISODE_ID_EXTRA];
    if (typeof id !== 'string' || clicked.has(id)) {
      return;
    }
    const state = extras?.[EPISODE_STATE_EXTRA];
    const ruleId = extras?.[RULE_ID_EXTRA];
    clicked.set(id, {
      episodeId: id,
      label,
      icon,
      color,
      extras: extras ?? {},
      isRange: type === 'range',
      time,
      endTime,
      ...(typeof state === 'string' ? { state } : {}),
      ...(typeof ruleId === 'string' ? { ruleId } : {}),
    });
  });
  const episodeIds = [...clicked.keys()];
  if (episodeIds.length === 0) {
    return undefined;
  }
  const times = episodes.flatMap(({ time, endTime }) => (endTime ? [time, endTime] : [time]));
  const sorted = [...times].sort();
  return { episodes: [...clicked.values()], episodeIds, timeRange: { from: sorted[0], to: sorted[sorted.length - 1] } };
};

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
  isCompatible: async ({ data }) =>
    isPocSettingEnabled('annotationClick') && getEpisodeClick(data.annotations) !== undefined,
  execute: async ({ data }) => {
    const click = getEpisodeClick(data.annotations);
    if (click) {
      onEpisodesClick(click);
    }
  },
});
