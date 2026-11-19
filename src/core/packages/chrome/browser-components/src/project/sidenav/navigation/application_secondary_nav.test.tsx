/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { isValidElement } from 'react';
import '@testing-library/jest-dom';
import { BehaviorSubject } from 'rxjs';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { chromeServiceMock } from '@kbn/core-chrome-browser-mocks';
import { ChromeServiceProvider } from '@kbn/core-chrome-browser-context';
import type { MenuItem } from '@kbn/ui-side-navigation';
import { ApplicationSecondaryNav } from './application_secondary_nav';
import { SecondaryNavHeaderToggle } from './secondary_nav_header_toggle';
import { useNavigationItems } from './use_navigation_items';

const mockUpdateLayout = jest.fn();
let mockPanelWidth: number | undefined = 1400;

jest.mock('./use_navigation_items', () => ({ useNavigationItems: jest.fn() }));
jest.mock('@kbn/ui-chrome-layout', () => ({
  ...jest.requireActual('@kbn/ui-chrome-layout'),
  useLayoutUpdate: () => mockUpdateLayout,
  useChromeApplicationPanelWidth: () => mockPanelWidth,
}));

const rulesItem: MenuItem = {
  id: 'rules',
  label: 'Alerts',
  href: '/rules',
  iconType: 'warning',
  sections: [
    {
      id: 'management',
      label: 'Rule management',
      items: [
        { id: 'rules', label: 'Rules', href: '/rules' },
        { id: 'rule_library', label: 'Rule library', href: '/rule_library' },
      ],
    },
  ],
};
const discoverItem: MenuItem = {
  id: 'discover',
  label: 'Discover',
  href: '/discover',
  iconType: 'discoverApp',
};

const setNavigation = (activeItemId: string) => {
  jest.mocked(useNavigationItems).mockReturnValue({
    solutionId: 'oblt',
    activeItemId,
    navItems: { primaryItems: [rulesItem, discoverItem], footerItems: [] },
  });
};

const renderNav = (isPinned: boolean) => {
  const chrome = chromeServiceMock.createStartContract();
  chrome.secondaryNav.getIsPinned$.mockReturnValue(new BehaviorSubject(isPinned));
  render(
    <I18nProvider>
      <ChromeServiceProvider value={{ chrome }}>
        <ApplicationSecondaryNav />
      </ChromeServiceProvider>
    </I18nProvider>
  );
  return chrome;
};

const getPublishedToggle = (chrome: ReturnType<typeof renderNav>) => {
  const { calls } = chrome.secondaryNav.setHeaderToggle.mock;
  const toggle = calls[calls.length - 1][0];
  return isValidElement<React.ComponentProps<typeof SecondaryNavHeaderToggle>>(toggle)
    ? toggle
    : null;
};

describe('ApplicationSecondaryNav', () => {
  beforeEach(() => {
    mockUpdateLayout.mockClear();
    mockPanelWidth = 1400;
  });

  it('docks the menu when pinned and the panel is wide enough', () => {
    setNavigation('rule_library');
    const chrome = renderNav(true);

    expect(screen.getByRole('navigation', { name: 'Alerts menu' })).toBeInTheDocument();
    expect(getPublishedToggle(chrome)).toBeNull();
    expect(mockUpdateLayout).toHaveBeenLastCalledWith({ applicationNavigationWidth: 248 });
    expect(chrome.secondaryNav.setIsDocked).toHaveBeenLastCalledWith(true);
  });

  it('publishes a pinnable header toggle when unpinned', () => {
    setNavigation('rule_library');
    const chrome = renderNav(false);

    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(mockUpdateLayout).toHaveBeenLastCalledWith({ applicationNavigationWidth: 0 });
    expect(chrome.secondaryNav.setIsDocked).toHaveBeenLastCalledWith(false);
    const toggle = getPublishedToggle(chrome);
    expect(toggle?.type).toBe(SecondaryNavHeaderToggle);
    expect(toggle?.props.item).toBe(rulesItem);
    expect(toggle?.props.activeItemId).toBe('rule_library');

    toggle?.props.onPin?.();
    expect(chrome.secondaryNav.setIsPinned).toHaveBeenCalledWith(true);
  });

  it('publishes a header toggle without pinning when the panel is too narrow', () => {
    mockPanelWidth = 600;
    setNavigation('rule_library');
    const chrome = renderNav(true);

    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    const toggle = getPublishedToggle(chrome);
    expect(toggle?.type).toBe(SecondaryNavHeaderToggle);
    expect(toggle?.props.onPin).toBeUndefined();
  });

  it('renders nothing when the active item has no secondary menu', () => {
    setNavigation('discover');
    const chrome = renderNav(true);

    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(getPublishedToggle(chrome)).toBeNull();
  });
});
