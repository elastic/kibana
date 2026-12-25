/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React from 'react';
import type { CoreStart } from '@kbn/core/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { DashboardStart } from '@kbn/dashboard-plugin/public';
import type { CPSPluginStart } from '@kbn/cps/public/types';
import type { DiscoverADManagementContext } from '@kbn/ml-ui-actions';
import type { FlyoutComponentProps } from '../common/create_flyout';
import { createPushFlyout } from '../common/create_push_flyout';
import { DiscoverADManagementFlyout } from './flyout/flyout';

export async function showDiscoverADManagementFlyout(
  coreStart: CoreStart,
  share: SharePluginStart,
  data: DataPublicPluginStart,
  dashboardService: DashboardStart,
  cps: CPSPluginStart | undefined,
  { indexPattern, dataViewId, onClose }: DiscoverADManagementContext
): Promise<void> {
  const Comp: FC<FlyoutComponentProps> = ({ onClose: closeFlyout }) => (
    <DiscoverADManagementFlyout
      indexPattern={indexPattern}
      dataViewId={dataViewId}
      onClose={() => {
        closeFlyout();
        onClose?.();
      }}
    />
  );
  return createPushFlyout({
    FlyoutComponent: Comp,
    coreStart,
    share,
    data,
    dashboardService,
    cps,
    size: '35vw',
    ariaLabelledBy: 'ml-flyout-layer-title',
    'data-test-subj': 'mlDiscoverADManagementFlyout',
  });
}
