/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useContext, useEffect } from 'react';
import { render, waitFor } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import type { AppMenuConfig } from '@kbn/core-chrome-app-menu-components';
import { createDiscoverSessionMock } from '@kbn/saved-search-plugin/common/mocks';
import { createDiscoverServicesMock } from '../../../../__mocks__/services';
import { getDiscoverInternalStateMock } from '../../../../__mocks__/discover_state.mock';
import { DiscoverToolkitTestProvider } from '../../../../__mocks__/test_provider';
import { DiscoverTopNavMenuProvider, discoverTopNavMenuContext } from './discover_topnav_menu';
import { DiscoverSessionTopNavMenu } from './discover_session_topnav_menu';

let capturedTopNavMenu: AppMenuConfig | undefined;

const TopNavMenuCapture = () => {
  const { topNavMenu$ } = useContext(discoverTopNavMenuContext);

  useEffect(() => {
    const subscription = topNavMenu$.subscribe((menu) => {
      capturedTopNavMenu = menu;
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [topNavMenu$]);

  return null;
};

describe('DiscoverSessionTopNavMenu', () => {
  it('sets a menu with only the session actions', async () => {
    const services = createDiscoverServicesMock();
    services.application.currentAppId$ = new BehaviorSubject('discover');
    services.data.search.isBackgroundSearchEnabled = true;
    services.capabilities.discover_v2 = { save: true, storeSearchSession: true };
    const toolkit = getDiscoverInternalStateMock({ services });
    await toolkit.initializeTabs();

    render(
      <DiscoverToolkitTestProvider toolkit={toolkit}>
        <DiscoverTopNavMenuProvider customizationContext={toolkit.customizationContext}>
          <TopNavMenuCapture />
          <DiscoverSessionTopNavMenu />
        </DiscoverTopNavMenuProvider>
      </DiscoverToolkitTestProvider>
    );

    await waitFor(() => {
      expect(capturedTopNavMenu).toBeDefined();
    });

    expect(capturedTopNavMenu?.items?.map(({ id }) => id)).toEqual([
      'backgroundSearch',
      'new',
      'open',
    ]);
    expect(capturedTopNavMenu?.primaryActionItem).toBeUndefined();

    const [, newSessionItem] = capturedTopNavMenu?.items ?? [];
    newSessionItem.run?.({ triggerElement: document.createElement('div'), returnFocus: jest.fn() });

    await waitFor(() => {
      expect(services.application.navigateToApp).toHaveBeenCalledWith('discover');
    });
  });

  it('adds the delete action for a persisted session', async () => {
    const services = createDiscoverServicesMock();
    services.application.currentAppId$ = new BehaviorSubject('discover');
    services.capabilities.discover_v2 = { save: true, storeSearchSession: false };
    const toolkit = getDiscoverInternalStateMock({ services });
    await toolkit.initializeTabs({
      persistedDiscoverSession: createDiscoverSessionMock({ id: 'test-session' }),
    });

    render(
      <DiscoverToolkitTestProvider toolkit={toolkit}>
        <DiscoverTopNavMenuProvider customizationContext={toolkit.customizationContext}>
          <TopNavMenuCapture />
          <DiscoverSessionTopNavMenu />
        </DiscoverTopNavMenuProvider>
      </DiscoverToolkitTestProvider>
    );

    await waitFor(() => {
      expect(capturedTopNavMenu?.items?.map(({ id }) => id)).toEqual([
        'new',
        'open',
        'deleteSession',
      ]);
    });
  });
});
