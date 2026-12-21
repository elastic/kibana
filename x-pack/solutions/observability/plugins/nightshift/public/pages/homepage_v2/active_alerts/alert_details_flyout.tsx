/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { ALERTING_V2_EPISODES_LOCATOR } from '@kbn/alerting-v2-constants';
import { ClassicAlertDetailsFlyout } from '@kbn/alerting-v2-episodes-ui/components/classic_alert_details_flyout';
import { AlertEpisodeDetailsFlyout } from '@kbn/alerting-v2-episodes-ui/components/details/details_flyout';
import { createObservabilityAlertingV2Host } from '@kbn/deeplinks-observability';
import { useKibana } from '../../../hooks/use_kibana';
import { hasUniversalAlertDetailsServices } from './can_view_alert_details';
import type { ActiveAlert } from './use_active_alerts';

/** Where Universal alert details live: the alerts page of the Observability Alerting app. */
const OBSERVABILITY_ALERTING_EPISODES_HOST = createObservabilityAlertingV2Host(
  (app, { alerts }) => ({ app, pathPrefix: alerts })
);

const NO_HREF = () => '';

export interface AlertDetailsFlyoutProps {
  alert: Pick<ActiveAlert, 'id' | 'family'>;
  onClose: () => void;
}

/**
 * The alert details flyout of the Alerting page: the classic one for a classic alert, the
 * Universal one for an alerting v2 episode. Loaded on demand, see `active_alerts_section.tsx`.
 */
export function AlertDetailsFlyout({ alert, onClose }: AlertDetailsFlyoutProps) {
  const { services } = useKibana();

  if (alert.family === 'classic') {
    return (
      <ClassicAlertDetailsFlyout
        alertId={alert.id}
        onClose={onClose}
        services={{ http: services.http }}
      />
    );
  }
  if (!hasUniversalAlertDetailsServices(services)) {
    return null;
  }
  const { http, application, uiSettings, userProfile, data, dataViews, notifications } = services;
  const { expressions, spaces, unifiedDocViewer, agentBuilder, share } = services;
  const episodesLocator = share.url.locators.get(ALERTING_V2_EPISODES_LOCATOR);
  return (
    <AlertEpisodeDetailsFlyout
      episodeId={alert.id}
      groupHash={undefined}
      onClose={onClose}
      getRuleDetailsHref={NO_HREF}
      getEpisodeDetailsHref={(episodeId) =>
        episodesLocator?.getRedirectUrl({
          episodeId,
          host: OBSERVABILITY_ALERTING_EPISODES_HOST,
        }) ?? ''
      }
      services={{
        http,
        application,
        uiSettings,
        userProfile,
        data,
        dataViews,
        notifications,
        expressions,
        spaces,
        unifiedDocViewer,
        agentBuilder,
      }}
    />
  );
}
