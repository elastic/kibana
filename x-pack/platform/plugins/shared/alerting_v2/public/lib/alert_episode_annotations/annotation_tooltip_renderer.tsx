/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiPanel } from '@elastic/eui';
import type { AnnotationTooltipRenderer } from '@kbn/charts-plugin/public';
import { getEpisodeHover } from './annotation_click_action';
import { EpisodeSummary } from './episode_summary';

/**
 * Draws the chart's hover of the alert episodes group: each episode's status, duration and end
 * time. A click opens the full summary with its actions.
 */
export const createAlertEpisodesAnnotationTooltip = (): AnnotationTooltipRenderer => ({
  id: 'alertingV2.alertEpisodes',
  render: (annotations) => {
    const hover = getEpisodeHover(annotations);
    if (!hover) {
      return undefined;
    }
    return (
      <EuiPanel
        color="plain"
        hasShadow={false}
        hasBorder={false}
        paddingSize="none"
        borderRadius="none"
      >
        <EpisodeSummary click={hover} />
      </EuiPanel>
    );
  },
});
