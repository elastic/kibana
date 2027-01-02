/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React from 'react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { toMountPoint } from '@kbn/react-kibana-mount';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { CoreStart, OverlayFlyoutOpenOptions } from '@kbn/core/public';
import type { DashboardStart } from '@kbn/dashboard-plugin/public';
import type { CPSPluginStart } from '@kbn/cps/public/types';
import { getMlGlobalServices } from '../../../application/util/get_services';
import type { FlyoutComponentProps } from './create_flyout';

export interface CreatePushFlyoutParams {
  FlyoutComponent: FC<FlyoutComponentProps>;
  coreStart: CoreStart;
  share: SharePluginStart;
  data: DataPublicPluginStart;
  dashboardService: DashboardStart;
  cps?: CPSPluginStart;
  /**
   * The width the flyout opens at, before it is resized: pixels, a CSS width such as '40vw',
   * or one of the named sizes 's', 'm' and 'l'.
   */
  size?: OverlayFlyoutOpenOptions['size'];
  /** The id of the flyout's title element */
  ariaLabelledBy: string;
  'data-test-subj': string;
}

/**
 * Opens a resizable push flyout, which the page shrinks beside rather than being covered by,
 * and resolves once it is closed, including when another flyout replaces it.
 */
export const createPushFlyout = ({
  FlyoutComponent,
  coreStart,
  share,
  data,
  dashboardService,
  cps,
  size = '35vw',
  ariaLabelledBy,
  'data-test-subj': dataTestSubj,
}: CreatePushFlyoutParams): Promise<void> => {
  const { overlays, ...startServices } = coreStart;

  return new Promise((resolve, reject) => {
    try {
      const onFlyoutClose = () => {
        flyoutSession.close();
      };

      const flyoutSession = overlays.openFlyout(
        toMountPoint(
          <KibanaContextProvider
            services={{
              ...coreStart,
              share,
              data,
              cps,
              dashboardService,
              mlServices: getMlGlobalServices(coreStart, data.dataViews),
            }}
          >
            <FlyoutComponent onClose={onFlyoutClose} />
          </KibanaContextProvider>,
          startServices
        ),
        {
          type: 'push',
          resizable: true,
          // The page beside the flyout stays usable
          ownFocus: false,
          size,
          'aria-labelledby': ariaLabelledBy,
          'data-test-subj': dataTestSubj,
          onClose: onFlyoutClose,
        }
      );
      flyoutSession.onClose.then(() => resolve());
    } catch (error) {
      reject(error);
    }
  });
};
