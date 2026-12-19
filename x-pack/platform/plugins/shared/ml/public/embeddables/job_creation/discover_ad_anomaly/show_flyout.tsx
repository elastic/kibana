/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC, PropsWithChildren } from 'react';
import React from 'react';
import type { CoreStart } from '@kbn/core/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { DashboardStart } from '@kbn/dashboard-plugin/public';
import { KibanaContextProvider, useKibana } from '@kbn/kibana-react-plugin/public';
import type { DiscoverADAnomalyContext } from '@kbn/ml-ui-actions';
import type { MlStartDependencies } from '../../../plugin';
import type { FlyoutComponentProps } from '../common/create_flyout';
import { createPushFlyout } from '../common/create_push_flyout';
import { DiscoverADAnomalyFlyout } from './flyout';
import type { AnomalyFlyoutCache } from './anomaly_flyout_cache';
import { AnomalyFlyoutCacheProvider, createAnomalyFlyoutCache } from './anomaly_flyout_cache';

// The charts and table use the other plugins' services, as the Anomaly Explorer page provides them
const WithPluginServices: FC<PropsWithChildren<{ pluginsStart: MlStartDependencies }>> = ({
  pluginsStart,
  children,
}) => {
  const { services } = useKibana();
  return (
    <KibanaContextProvider services={{ ...services, ...pluginsStart }}>
      {children}
    </KibanaContextProvider>
  );
};

// The anomaly flyout which is open. Clicking another anomaly opens a flyout which replaces it,
// and keeps what it has loaded, until the flyout is closed.
let openFlyout: { cache: AnomalyFlyoutCache } | undefined;

export async function showDiscoverADAnomalyFlyout(
  coreStart: CoreStart,
  share: SharePluginStart,
  data: DataPublicPluginStart,
  dashboardService: DashboardStart,
  pluginsStart: MlStartDependencies,
  { jobId, timestamp, endTimestamp, score, onClose }: DiscoverADAnomalyContext,
  isAiAvailable = false
): Promise<void> {
  const cache = openFlyout?.cache ?? createAnomalyFlyoutCache();
  const thisFlyout = { cache };
  openFlyout = thisFlyout;

  const Comp: FC<FlyoutComponentProps> = () => (
    <AnomalyFlyoutCacheProvider value={cache}>
      <WithPluginServices pluginsStart={pluginsStart}>
        <DiscoverADAnomalyFlyout
          jobId={jobId}
          timestamp={timestamp}
          endTimestamp={endTimestamp}
          score={score}
          isAiAvailable={isAiAvailable}
        />
      </WithPluginServices>
    </AnomalyFlyoutCacheProvider>
  );

  // A push flyout, so the chart stays usable beside it
  await createPushFlyout({
    FlyoutComponent: Comp,
    coreStart,
    share,
    data,
    dashboardService,
    size: '35vw',
    ariaLabelledBy: 'mlDiscoverADAnomalyFlyoutTitle',
    'data-test-subj': 'mlDiscoverADAnomalyFlyout',
  });
  // Unless another anomaly's flyout replaced it, the flyout is closed and its cache is dropped
  if (openFlyout === thisFlyout) {
    openFlyout = undefined;
  }
  onClose?.();
}
