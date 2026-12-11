/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { HttpStart } from '@kbn/core/public';
import { getValueByFieldPath, parseEpisodeDataJson } from '@kbn/alerting-v2-utils';
import type { EpisodeAction } from '@kbn/alerting-v2-episodes-ui/actions';
import {
  isSourceEpisode,
  type AlertEpisode,
} from '@kbn/alerting-v2-episodes-ui/queries/episodes_query';

export const OPEN_IN_APM_EPISODE_ACTION_ID = 'OBSERVABILITY_ALERTING_OPEN_IN_APM';

export const OPEN_IN_APM = i18n.translate('xpack.observability.episodeActions.openInApm', {
  defaultMessage: 'Open in APM',
});

const APM_SERVICES_PATH = '/app/apm/services';
const ENVIRONMENT_ALL = 'ENVIRONMENT_ALL';

const getStringField = (data: Record<string, unknown>, path: string): string | undefined => {
  const value = getValueByFieldPath(data, path);
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

/**
 * Builds an APM deep-link URL for a native Universal alerting episode carrying `service.name`
 * in its `episode_data`. Routes to dependencies, errors, or service overview based on context.
 */
export const buildApmEpisodeUrl = (
  episode: AlertEpisode,
  prependBasePath: (path: string) => string
): string | undefined => {
  if (isSourceEpisode(episode)) return undefined;

  const data = parseEpisodeDataJson(episode.episode_data);
  const serviceName = getStringField(data, 'service.name');
  if (!serviceName) return undefined;

  const environment = getStringField(data, 'service.environment') ?? ENVIRONMENT_ALL;
  const transactionType = getStringField(data, 'transaction.type');
  const dependencyResource = getStringField(data, 'span.destination.service.resource');
  const hasErrorsContext =
    getValueByFieldPath(data, 'errors') !== undefined || episode.tags?.includes('errors') === true;

  const encodedService = encodeURIComponent(serviceName);
  const params = new URLSearchParams({ environment });

  let pathname = `${APM_SERVICES_PATH}/${encodedService}`;
  if (dependencyResource) {
    pathname = `${APM_SERVICES_PATH}/${encodedService}/dependencies`;
  } else if (hasErrorsContext && !transactionType) {
    pathname = `${APM_SERVICES_PATH}/${encodedService}/errors`;
  } else if (transactionType) {
    params.set('transactionType', transactionType);
  }

  return prependBasePath(`${pathname}?${params.toString()}`);
};

export interface OpenInApmActionDeps {
  http: HttpStart;
}

/** Opens a native Universal alerting episode in APM using grouping fields from `episode_data`. */
export const createOpenInApmAction = ({ http }: OpenInApmActionDeps): EpisodeAction => ({
  id: OPEN_IN_APM_EPISODE_ACTION_ID,
  order: 26,
  displayName: OPEN_IN_APM,
  iconType: 'magnify',
  isNavigationAction: true,
  supportsBulk: false,
  enforcesOwnPrivileges: true,
  isCompatible: ({ episodes }) =>
    episodes.length === 1 && buildApmEpisodeUrl(episodes[0], http.basePath.prepend) !== undefined,
  execute: ({ episodes }) => {
    if (episodes.length !== 1) return;
    const url = buildApmEpisodeUrl(episodes[0], http.basePath.prepend);
    if (!url) return;
    window.open(url, '_blank', 'noopener,noreferrer');
  },
});
