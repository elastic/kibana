/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type {
  AppUpdater,
  ApplicationStart,
  ChromeStart,
  PluginInitializerContext,
} from '@kbn/core/public';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '@kbn/nightshift-investigations-plugin/common';
import type { NightshiftInvestigationsPublicStart } from '@kbn/nightshift-investigations-plugin/public';
import type { NightshiftLinkId } from '@kbn/deeplinks-observability';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import {
  catchError,
  combineLatest,
  from,
  map,
  of,
  Subscription,
  tap,
  type BehaviorSubject,
} from 'rxjs';
import type { FocusedSignificantEventService } from './chat/focused_significant_event_service';
import type { NightshiftStartDependencies } from './types';

const LazySlackDeliveryFailureCallout = React.lazy(async () => {
  const { SlackDeliveryFailureCallout } =
    await import('./components/entities/investigation/slack_delivery_failure_callout');
  return { default: SlackDeliveryFailureCallout };
});

/**
 * Retries an investigation from its flyout. Loaded on first use, because this file loads on every
 * page and the retry is rarely clicked.
 */
const retryFromFlyout = async (
  investigationsClient: NightshiftInvestigationsPublicStart['investigationsClient'],
  investigationId: string
): Promise<void> => {
  const [{ retryInvestigation }, { nightshiftQueryClient }] = await Promise.all([
    import('./data/investigations/retry_investigation'),
    import('./data/query_client'),
  ]);
  await retryInvestigation(investigationsClient, nightshiftQueryClient, investigationId);
};

const SECTION_LINK_IDS: readonly string[] = [
  'automations',
  'detections',
  'knowledge',
  'rules',
  'knowledge_indicators',
] satisfies NightshiftLinkId[];

/** Starts focused-event auto-attach and updates app visibility from the detection availability API. */

export const startNightshiftServices = ({
  pluginsStart,
  appUpdater$,
  context,
  chrome,
  application,
  focusedSignificantEventService,
  hidesSectionLinks$,
  onAvailabilityChange,
}: {
  pluginsStart: NightshiftStartDependencies;
  appUpdater$: BehaviorSubject<AppUpdater>;
  context: PluginInitializerContext;
  chrome: ChromeStart;
  application: ApplicationStart;
  focusedSignificantEventService: FocusedSignificantEventService;
  hidesSectionLinks$: BehaviorSubject<boolean>;
  onAvailabilityChange: (isAvailable: boolean) => void;
}): Subscription => {
  const subscription = new Subscription();
  const { agenticInvestigations, nightshiftInvestigations } = pluginsStart;
  const { canShow, canManageAndConfigure } = getNightshiftCapabilities(
    application.capabilities.nightshift
  );
  if (agenticInvestigations && nightshiftInvestigations && canShow) {
    subscription.add(
      agenticInvestigations.registerInvestigationOverviewCallout(
        NIGHTSHIFT_INVESTIGATION_AGENT_ID,
        ({ investigationId }) =>
          React.createElement(
            React.Suspense,
            { fallback: null },
            React.createElement(LazySlackDeliveryFailureCallout, {
              investigationId,
              investigationsClient: nightshiftInvestigations.investigationsClient,
              getUrlForApp: application.getUrlForApp,
            })
          )
      )
    );
    subscription.add(
      agenticInvestigations.registerInvestigationRetry(NIGHTSHIFT_INVESTIGATION_AGENT_ID, (id) =>
        retryFromFlyout(nightshiftInvestigations.investigationsClient, id)
      )
    );
  }

  // Single source of truth: aggregates rollout flag, project type, pricing tier, license and
  // required plugins. The flag alone would surface the app where the feature cannot run.
  const isAvailable$ = from(
    pluginsStart.significantEvents.significantEventsRepositoryClient.fetch(
      'GET /internal/significant_events/availability',
      { signal: null }
    )
  ).pipe(
    map(({ available }) => available),
    catchError((error) => {
      context.logger
        .get('nightshiftAvailability')
        .error(`Failed to fetch Significant Events availability: ${error}`);
      return of(false);
    }),
    tap(onAvailabilityChange)
  );
  subscription.add(
    combineLatest([isAvailable$, hidesSectionLinks$])
      .pipe(
        map(([isAvailable, hidesSectionLinks]): AppUpdater => (app) => ({
          visibleIn: isAvailable ? ['globalSearch', 'projectSideNav'] : [],
          deepLinks: (app.deepLinks ?? [])
            .filter(({ id }) => id !== 'settings' || canManageAndConfigure)
            .filter(({ id }) => id !== 'automations' || nightshiftInvestigations)
            .filter(({ id }) => !hidesSectionLinks || !SECTION_LINK_IDS.includes(id))
            .map((link) => ({
              ...link,
              visibleIn: isAvailable ? ['globalSearch', 'projectSideNav'] : [],
            })),
        }))
      )
      .subscribe(appUpdater$)
  );

  const { agentBuilder } = pluginsStart;
  if (agentBuilder) {
    const logger = context.logger.get('nightshiftAgentBuilderAttachments');
    void import('./chat/agent_builder/significant_event_attachments')
      .then(({ registerNightshiftAgentBuilderAttachments }) => {
        const cleanup = registerNightshiftAgentBuilderAttachments({
          agentBuilder,
          chrome,
          share: pluginsStart.share,
          focusedSignificantEventService,
          logger,
        });
        subscription.add(cleanup);
      })
      .catch((error) => {
        logger.error(`Failed to register agent builder attachments: ${error}`);
      });
  }

  return subscription;
};
