/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY } from '@kbn/agent-builder-browser';
import { AlertEpisodeDetailsFlyout } from '@kbn/alerting-v2-episodes-ui/components/details/details_flyout';
import type { AlertSubjectSnapshot } from '../../../common/subjects/subject';
import { isUniversalAlertSnapshot } from '../../../common/subjects/subject';
import { ClassicAlertDetailsFlyout } from './classic_alert_details_flyout';
import type { SubjectFlyoutServices } from './subject_services';
import { hasEpisodeFlyoutServices } from './subject_services';

export interface SubjectDetailsFlyoutProps {
  /** `kibana.alert.uuid` of a classic alert, or the episode id of an alerting v2 alert. */
  alertId: string;
  /** `snapshot.source`: set only on an alerting v2 alert, which opens the episode flyout. */
  source?: string;
  /** The alert as it was when the investigation started; handed to a registered flyout. */
  snapshot?: AlertSubjectSnapshot;
  /** The subject's details page, shown as the flyout's "View details" link. */
  detailsHref?: string;
  onClose: () => void;
  services: SubjectFlyoutServices;
}

/**
 * One query client per flyout: the episode flyout and the classic alert fetch below are the only
 * consumers, so their cache lives and dies with the flyout.
 */
const createQueryClient = (): QueryClient =>
  new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });

/**
 * The alert behind a subject, in a flyout: the one registered for its source, else the shared
 * alerting v2 episode flyout for a v2 episode, a thin classic-alert flyout otherwise. The last two
 * keep a link to the full details page.
 */
export const SubjectDetailsFlyout = ({
  alertId,
  source,
  snapshot,
  detailsHref,
  onClose,
  services,
}: SubjectDetailsFlyoutProps) => {
  // Created once per mount; the flyout is unmounted when it closes.
  const [queryClient] = React.useState(createQueryClient);

  // A solution that registered a flyout for this source owns it and brings its own providers.
  const RegisteredFlyout = services.getAlertFlyout?.(source, snapshot);
  if (RegisteredFlyout) {
    return (
      <RegisteredFlyout
        alertId={alertId}
        snapshot={snapshot}
        detailsHref={detailsHref}
        historyKey={CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY}
        onClose={onClose}
      />
    );
  }

  if (isUniversalAlertSnapshot({ source })) {
    if (!hasEpisodeFlyoutServices(services)) {
      return null;
    }
    const {
      http,
      notifications,
      application,
      uiSettings,
      userProfile,
      data,
      dataViews,
      expressions,
      spaces,
      unifiedDocViewer,
    } = services;
    return (
      <QueryClientProvider client={queryClient}>
        <AlertEpisodeDetailsFlyout
          episodeId={alertId}
          groupHash={undefined}
          onClose={onClose}
          getRuleDetailsHref={() => ''}
          getEpisodeDetailsHref={() => detailsHref ?? ''}
          historyKey={CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY}
          services={{
            http,
            notifications,
            application,
            uiSettings,
            userProfile,
            data,
            dataViews,
            expressions,
            spaces,
            unifiedDocViewer,
          }}
        />
      </QueryClientProvider>
    );
  }

  if (!services.http) {
    return null;
  }
  return (
    <QueryClientProvider client={queryClient}>
      <ClassicAlertDetailsFlyout
        alertId={alertId}
        detailsHref={detailsHref}
        onClose={onClose}
        historyKey={CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY}
        services={{ http: services.http, application: services.application }}
      />
    </QueryClientProvider>
  );
};
