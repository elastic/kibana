/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppHeaderMenu } from '@kbn/app-header';
import type { CoreStart } from '@kbn/core/public';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { AlertEpisode } from '@kbn/alerting-v2-episodes-ui/queries/episodes_query';
import {
  buildApmEpisodeUrl,
  OPEN_IN_APM,
  OPEN_IN_APM_EPISODE_ACTION_ID,
} from '@kbn/observability-plugin/public';
import { useInvestigateEpisodeHeaderMenuItems } from './use_investigate_episode_header_menu_items';

/** Supplies Observability-specific actions (Investigate, Open in APM) for the alert details header. */
export const useObservabilityEpisodeHeaderMenuItems = (
  episode: AlertEpisode | undefined
): NonNullable<AppHeaderMenu['items']> => {
  const { services } = useKibana<Pick<CoreStart, 'http'>>();
  const investigateItems = useInvestigateEpisodeHeaderMenuItems(episode);

  const apmUrl = episode ? buildApmEpisodeUrl(episode, services.http.basePath.prepend) : undefined;
  if (!apmUrl) {
    return investigateItems;
  }

  return [
    ...investigateItems,
    {
      id: OPEN_IN_APM_EPISODE_ACTION_ID,
      label: OPEN_IN_APM,
      iconType: 'magnify',
      order: 26,
      overflow: false,
      href: apmUrl,
      run: () => {
        window.open(apmUrl, '_blank', 'noopener,noreferrer');
      },
      testId: 'episodeDetailsOpenInApm',
    },
  ];
};
