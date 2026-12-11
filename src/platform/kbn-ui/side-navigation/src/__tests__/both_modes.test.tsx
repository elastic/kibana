/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import axe from 'axe-core';
import { fireEvent, screen, waitFor, within, act, render } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';

import { TestComponent } from './test_component';
import { flushPopoverTimers } from './flush_popover_timers';
import { basicMock } from '../mocks/basic_navigation';
import { elasticsearchMock } from '../mocks/elasticsearch';
import { mockClientHeight } from './mock_client_height';
import { observabilityMock } from '../mocks/observability';
import { resizeWindow } from './resize_window';
import { securityMock } from '../mocks/security';
import type { MenuItem, NavigationStructure } from '../../types';

const mockMenuItemHeight = 51;

// Basic mock reusable IDs
const dashboardsItemId = basicMock.navItems.primaryItems[0].id;
const tlsCertificatesItemId = basicMock.navItems.primaryItems[2].sections?.[0].items[1].id!;
const settingsItemId = basicMock.navItems.footerItems[2].id;
const advancedSettingsItemId = basicMock.navItems.footerItems[2].sections?.[0].items[1].id!;

// Security mock reusable IDs
const detectionRulesItemId = securityMock.navItems.primaryItems[2].id;
const alertsItemId = securityMock.navItems.primaryItems[3].id;
const mlItemId = securityMock.navItems.primaryItems[11].id;
const itemsWithLateDeepLink: NavigationStructure = {
  ...securityMock.navItems,
  primaryItems: [
    ...securityMock.navItems.primaryItems,
    { id: 'late-deep-link', label: 'Late deep link', href: '/late-deep-link', iconType: 'empty' },
  ],
};

// Observability mock reusable IDs
const appsItemId = observabilityMock.navItems.primaryItems[6].id;
const infrastructureItemId = observabilityMock.navItems.primaryItems[7].id;
const machineLearningItemId = observabilityMock.navItems.primaryItems[10].id;

const primaryItemId = (id: string) => `kbnChromeNav-primaryItem-${id}`;
const secondaryItemId = (id: string) => `kbnChromeNav-secondaryItem-${id}`;
const sidePanelId = /\bkbnChromeNav-sidePanel\b/;
const sidePanelItemId = (id: string) => `kbnChromeNav-sidePanelItem-${id}`;
const moreMenuId = 'kbnChromeNav-moreMenuTrigger';
const morePopoverId = 'side-nav-popover-More';
const popoverId = (label: string) => `side-nav-popover-${label}`;
const popoverItemId = (id: string) => `kbnChromeNav-popoverItem-${id}`;
const footerContainerId = 'kbnChromeNav-footer';
const footerItemId = (id: string) => `kbnChromeNav-footerItem-${id}`;
const nestedMenuItemId = (id: string) => `kbnChromeNav-nestedMenuItem-${id}`;
const primaryNavigationId = 'kbnChromeNav-primaryNavigation';

describe('Both modes', () => {
  let user: ReturnType<typeof userEvent.setup>;

  let restoreWindowSize: (() => void) | undefined;

  beforeAll(() => {
    mockClientHeight(mockMenuItemHeight);
  });

  beforeEach(() => {
    user = userEvent.setup({
      advanceTimers: jest.advanceTimersByTime,
      pointerEventsCheck: 0,
    });
  });

  afterEach(() => {
    if (restoreWindowSize) restoreWindowSize();
  });

  it('should render the side navigation', () => {
    const { container } = render(<TestComponent items={basicMock.navItems} />);

    expect(container).toMatchSnapshot();
  });

  it('should have no axe violations in the primary menu', async () => {
    jest.useRealTimers();
    render(<TestComponent items={basicMock.navItems} />);

    const { violations } = await axe.run(screen.getByTestId(primaryNavigationId), {
      rules: { 'color-contrast': { enabled: false } },
    });

    expect(violations.map(({ id }) => id)).toEqual([]);
  });

  describe('Responsive mode', () => {
    /**
     * GIVEN the screen size is less than `s` (767px)
     * WHEN the navigation renders
     * THEN it shows in collapsed mode
     */
    it('should render in collapsed mode if the screen size is less than `s` (767px)', () => {
      restoreWindowSize = resizeWindow(640, 480);

      render(<TestComponent items={basicMock.navItems} initialActiveItemId={dashboardsItemId} />);

      const dashboardsLink = screen.getByTestId(primaryItemId(dashboardsItemId));

      // The label is wrapped with `<EuiScreenReaderOnly />` in collapsed mode
      // See: https://eui.elastic.co/docs/utilities/accessibility/#screen-reader-only
      expect(dashboardsLink.children[1].className).toContain('euiScreenReaderOnly');
    });

    /**
     * GIVEN the screen size is more or equal to `s` (767px)
     * WHEN the navigation renders
     * THEN the navigation should be in expanded mode
     */
    it('should render in expanded mode if the screen size is more or equal to `s` (767px)', () => {
      restoreWindowSize = resizeWindow(1024, 768);

      render(<TestComponent items={basicMock.navItems} initialActiveItemId={dashboardsItemId} />);

      const dashboardsLink = screen.getByTestId(primaryItemId(dashboardsItemId));

      // The label is NOT wrapped with `<EuiScreenReaderOnly />` in expanded mode
      // See: https://eui.elastic.co/docs/utilities/accessibility/#screen-reader-only
      expect(dashboardsLink.children[1].className).not.toContain('euiScreenReaderOnly');
    });
  });

  describe('Primary menu', () => {
    describe('Primary menu item', () => {
      /**
       * GIVEN the initial active item is a primary menu item
       * WHEN the navigation renders
       * THEN this primary menu item is in an active state
       */
      it('should have active state if the initial active item is the primary menu item', () => {
        render(<TestComponent items={basicMock.navItems} initialActiveItemId={dashboardsItemId} />);

        const dashboardsLink = screen.getByTestId(primaryItemId(dashboardsItemId));

        // Current item should have both aria-current and be highlighted
        expect(dashboardsLink).toHaveAttribute('aria-current', 'page');
        expect(dashboardsLink).toHaveAttribute('data-highlighted', 'true');

        const discoverLink = screen.getByTestId(
          primaryItemId(basicMock.navItems.primaryItems[1].id)
        );

        // Non-current item should not have aria-current and not be highlighted
        expect(discoverLink).not.toHaveAttribute('aria-current', 'page');
        expect(discoverLink).toHaveAttribute('data-highlighted', 'false');
      });

      /**
       * GIVEN the initial active item is a submenu item
       * WHEN the navigation renders
       * THEN its parent primary menu item is in a visually active state
       * AND a side panel with the submenu opens
       * AND the submenu item is in an active state (`aria-current="page"`)
       */
      it('should have active state if the initial active item is the submenu item', async () => {
        render(
          <TestComponent items={basicMock.navItems} initialActiveItemId={tlsCertificatesItemId} />
        );

        const appsLink = screen.getByTestId(primaryItemId(basicMock.navItems.primaryItems[2].id));

        expect(appsLink).toHaveAttribute('data-highlighted', 'true');
        expect(appsLink).not.toHaveAttribute('aria-current', 'page');

        const sidePanel = screen.getByTestId(sidePanelId);

        const tlsCertificatesLink = within(sidePanel).getByTestId(
          sidePanelItemId(tlsCertificatesItemId)
        );

        // Only the actual active submenu item should have aria-current="page"
        expect(tlsCertificatesLink).toHaveAttribute('aria-current', 'page');
        expect(tlsCertificatesLink).toHaveAttribute('data-highlighted', 'true');
      });

      /**
       * GIVEN a primary menu item without a submenu is not active
       * WHEN I click on it
       * THEN this primary menu item becomes active
       */
      it('(without submenu) should have active state after clicking on it', async () => {
        render(<TestComponent items={basicMock.navItems} initialActiveItemId={dashboardsItemId} />);

        const discoverLink = screen.getByTestId(primaryItemId('discover'));

        // Initially not current and not highlighted
        expect(discoverLink).not.toHaveAttribute('aria-current', 'page');
        expect(discoverLink).toHaveAttribute('data-highlighted', 'false');

        await user.click(discoverLink);

        // After clicking, should be both current and highlighted
        expect(discoverLink).toHaveAttribute('aria-current', 'page');
        expect(discoverLink).toHaveAttribute('data-highlighted', 'true');
      });

      /**
       * GIVEN a primary menu item with a submenu is not active
       * WHEN I click on it
       * THEN the primary menu item becomes active
       * AND a side panel with its submenu opens
       * AND the first item in the submenu is in an active state by default
       */
      it('(with submenu) should have active state after clicking on it, and a side panel should open', async () => {
        render(<TestComponent items={basicMock.navItems} initialActiveItemId={settingsItemId} />);

        const appsLink = screen.getByTestId(primaryItemId('apps_overview'));

        await user.click(appsLink);

        expect(appsLink).toHaveAttribute('aria-current', 'page');
        expect(appsLink).toHaveAttribute('data-highlighted', 'true');

        const sidePanel = screen.getByTestId(sidePanelId);

        expect(sidePanel).toBeInTheDocument();

        const overviewLink = within(sidePanel).getByTestId(sidePanelItemId('apps_overview'));

        // First submenu item should be current and highlighted
        expect(overviewLink).toHaveAttribute('aria-current', 'page');
        expect(overviewLink).toHaveAttribute('data-highlighted', 'true');
      });

      /**
       * GIVEN a primary menu item with a submenu where parent and child have different IDs
       * WHEN I click on it to activate the child
       * THEN the parent should be highlighted but NOT current
       * AND the child should be both current and highlighted
       */
      it('(with submenu) should show correct states when parent and child have different IDs', async () => {
        // Create a modified navigation structure where parent and child have different IDs
        const modifiedNavItems = {
          ...basicMock.navItems,
          primaryItems: [
            ...basicMock.navItems.primaryItems.slice(0, 2),
            {
              ...basicMock.navItems.primaryItems[2],
              id: 'parent_different_id',
              sections: [
                {
                  ...basicMock.navItems.primaryItems[2].sections![0],
                  items: [
                    {
                      id: 'child_different_id',
                      label: 'Child with different ID',
                      href: '/child_different',
                    },
                    ...basicMock.navItems.primaryItems[2].sections![0].items.slice(1),
                  ],
                },
              ],
            },
          ],
        };

        render(<TestComponent items={modifiedNavItems} initialActiveItemId="child_different_id" />);

        const parentLink = screen.getByTestId(primaryItemId('parent_different_id'));

        const sidePanel = screen.getByTestId(sidePanelId);

        const childLink = within(sidePanel).getByTestId(sidePanelItemId('child_different_id'));

        // Parent should be highlighted but NOT current (since child has different ID and is the active one)
        expect(parentLink).not.toHaveAttribute('aria-current', 'page');
        expect(parentLink).toHaveAttribute('data-highlighted', 'true');

        // Child should be both current and highlighted
        expect(childLink).toHaveAttribute('aria-current', 'page');
        expect(childLink).toHaveAttribute('data-highlighted', 'true');
      });

      /**
       * GIVEN a primary menu item with a submenu is active
       * WHEN I click on a different item in its submenu
       * THEN the parent primary menu item remains in an active state
       * AND the clicked submenu item becomes active
       */
      it('(with submenu) should still have active state after clicking on another submenu item', async () => {
        render(
          <TestComponent items={basicMock.navItems} initialActiveItemId={tlsCertificatesItemId} />
        );

        const appsLink = screen.getByTestId(primaryItemId('apps_overview'));

        const sidePanel = screen.getByTestId(sidePanelId);

        const overviewLink = within(sidePanel).getByTestId(sidePanelItemId('apps_overview'));

        const tlsCertificatesLink = within(sidePanel).getByTestId(
          sidePanelItemId('tls_certificates')
        );

        expect(appsLink).toHaveAttribute('data-highlighted', 'true');
        expect(appsLink).not.toHaveAttribute('aria-current', 'page');

        expect(tlsCertificatesLink).toHaveAttribute('aria-current', 'page');
        expect(tlsCertificatesLink).toHaveAttribute('data-highlighted', 'true');

        await user.click(overviewLink);

        expect(appsLink).toHaveAttribute('data-highlighted', 'true');
        expect(appsLink).toHaveAttribute('aria-current', 'page');

        // The same element is updated in place; a remount would restart the label slide.
        expect(overviewLink).toBe(within(sidePanel).getByTestId(sidePanelItemId('apps_overview')));
        expect(overviewLink).toHaveAttribute('aria-current', 'page');
        expect(overviewLink).toHaveAttribute('data-highlighted', 'true');
      });

      it('should switch popover when hovering from one item to another', async () => {
        const customNavItems = {
          ...basicMock.navItems,
          primaryItems: [
            ...basicMock.navItems.primaryItems,
            {
              id: 'analytics',
              label: 'Analytics',
              href: '/analytics',
              iconType: 'productTSVB',
              sections: [
                {
                  id: 'analytics_section',
                  label: 'Analytics Section',
                  items: [{ id: 'analytics_sub', label: 'Sub Item', href: '/sub' }],
                },
              ],
            },
          ],
        };

        render(<TestComponent items={customNavItems} />);

        const appsLink = screen.getByTestId(primaryItemId('apps_overview'));
        const analyticsLink = screen.getByTestId(primaryItemId('analytics'));

        await user.hover(appsLink);
        flushPopoverTimers();

        const appsPopover = await screen.findByTestId(popoverId('Apps'));
        expect(appsPopover).toBeInTheDocument();

        await user.hover(analyticsLink);
        flushPopoverTimers();

        await waitFor(() => {
          expect(screen.queryByTestId(popoverId('Apps'))).not.toBeInTheDocument();
        });

        const analyticsPopover = await screen.findByTestId(popoverId('Analytics'));
        expect(analyticsPopover).toBeInTheDocument();
      });
    });

    describe('Show more', () => {
      const listItems = (count: number) =>
        Array.from({ length: count }, (_, index) => ({
          id: `recent-${index + 1}`,
          label: `Recent ${index + 1}`,
          href: `/recent/${index + 1}`,
        }));

      const withDashboardsSections = (
        sections: Pick<MenuItem, 'supplementarySections' | 'sections'>
      ): NavigationStructure => ({
        ...basicMock.navItems,
        primaryItems: basicMock.navItems.primaryItems.map((item) =>
          item.id === dashboardsItemId ? { ...item, ...sections } : item
        ),
      });

      const withAppsSections = (
        sections: Pick<MenuItem, 'supplementarySections' | 'sections'>
      ): NavigationStructure => ({
        ...basicMock.navItems,
        primaryItems: basicMock.navItems.primaryItems.map((item) =>
          item.id === 'apps_overview' ? { ...item, ...sections } : item
        ),
      });

      const openDashboardsPopover = async () => {
        await user.hover(screen.getByTestId(primaryItemId(dashboardsItemId)));
        flushPopoverTimers();
        return screen.findByTestId(popoverId('Dashboards'));
      };

      const visibleItemCount = (popover: HTMLElement) =>
        within(popover).queryAllByRole('link', { name: /^Recent \d+$/ }).length;

      const showMoreButton = (popover: HTMLElement) =>
        within(popover).queryByRole('button', { name: 'Show more' });

      /**
       * GIVEN a hover list longer than the first page
       * WHEN "Show more" is clicked until the list is exhausted
       * THEN the list grows 5 → 15 → all and the button disappears
       */
      it('should page hover lists by 5, then 10 more per click', async () => {
        render(
          <TestComponent
            items={withDashboardsSections({
              supplementarySections: [
                { id: 'recent', label: 'Recent', isPaginated: true, items: listItems(22) },
              ],
            })}
          />
        );

        const popover = await openDashboardsPopover();
        expect(visibleItemCount(popover)).toBe(5);

        await user.click(showMoreButton(popover)!);
        expect(visibleItemCount(popover)).toBe(15);

        await user.click(showMoreButton(popover)!);
        expect(visibleItemCount(popover)).toBe(22);
        expect(showMoreButton(popover)).not.toBeInTheDocument();
      });

      /**
       * GIVEN a hover list with no more items than the first page
       * WHEN the popover opens
       * THEN all items show and there is no "Show more"
       */
      it('should not show "Show more" when the list fits the first page', async () => {
        render(
          <TestComponent
            items={withDashboardsSections({
              supplementarySections: [
                { id: 'recent', label: 'Recent', isPaginated: true, items: listItems(5) },
              ],
            })}
          />
        );

        const popover = await openDashboardsPopover();
        expect(visibleItemCount(popover)).toBe(5);
        expect(showMoreButton(popover)).not.toBeInTheDocument();
      });

      /**
       * GIVEN a long section without `isPaginated` shown in the hover popover
       * WHEN the popover opens
       * THEN the section is not paged
       */
      it('should not page sections without `isPaginated`', async () => {
        render(
          <TestComponent
            items={withDashboardsSections({
              sections: [{ id: 'recent', label: 'Recent', items: listItems(12) }],
            })}
          />
        );

        const popover = await openDashboardsPopover();
        expect(visibleItemCount(popover)).toBe(12);
        expect(showMoreButton(popover)).not.toBeInTheDocument();
      });

      /**
       * GIVEN keyboard focus on "Show more"
       * WHEN it is activated with Enter
       * THEN focus moves to the first revealed item
       */
      it('should move keyboard focus to the first revealed item', async () => {
        render(
          <TestComponent
            items={withDashboardsSections({
              supplementarySections: [
                { id: 'recent', label: 'Recent', isPaginated: true, items: listItems(8) },
              ],
            })}
          />
        );

        const popover = await openDashboardsPopover();
        act(() => showMoreButton(popover)!.focus());
        await user.keyboard('{Enter}');

        expect(within(popover).getByRole('link', { name: 'Recent 6' })).toHaveFocus();
      });

      /**
       * GIVEN a panel opener has a paginated supplementary section
       * WHEN its side panel opens and "Show more" is clicked
       * THEN the supplementary list grows without affecting its structural section
       */
      it('should page supplementary sections in a side panel', async () => {
        render(
          <TestComponent
            items={withAppsSections({
              supplementarySections: [
                { id: 'recent', label: 'Recent', isPaginated: true, items: listItems(8) },
              ],
            })}
            initialActiveItemId={tlsCertificatesItemId}
          />
        );

        const sidePanel = screen.getByTestId(sidePanelId);

        expect(within(sidePanel).getByTestId(sidePanelItemId('apps_overview'))).toBeInTheDocument();
        expect(visibleItemCount(sidePanel)).toBe(5);

        await user.click(showMoreButton(sidePanel)!);

        expect(visibleItemCount(sidePanel)).toBe(8);
        expect(showMoreButton(sidePanel)).not.toBeInTheDocument();
        expect(within(sidePanel).getByTestId(sidePanelItemId('apps_overview'))).toBeInTheDocument();
      });
    });

    describe('Primary menu item limit', () => {
      /**
       * GIVEN fewer than 12 primary menu items exist (e.g. 10)
       * WHEN the navigation renders
       * THEN all provided items are displayed
       */
      it('should display all provided items when fewer than 12 exist', () => {
        // Elasticsearch mock has exactly 10 primary menu items
        render(
          <TestComponent
            items={elasticsearchMock.navItems}
            initialActiveItemId={dashboardsItemId}
          />
        );

        elasticsearchMock.navItems.primaryItems.forEach((item) => {
          const link = screen.getByTestId(primaryItemId(item.id));

          expect(link).toBeInTheDocument();
        });

        const moreButton = screen.queryByTestId(moreMenuId);

        expect(moreButton).not.toBeInTheDocument();
      });

      /**
       * GIVEN exactly 12 primary menu items exist
       * WHEN the navigation renders
       * THEN all provided items are displayed
       */
      it('should display all 12 provided items when exactly 12 exist', () => {
        // Observability mock has exactly 11 primary menu items
        const navigationWithTwelveItems = {
          ...observabilityMock,
          navItems: {
            ...observabilityMock.navItems,
            primaryItems: [
              ...observabilityMock.navItems.primaryItems,
              {
                id: 'new-item',
                label: 'New Item',
                icon: 'new_item',
                href: '/new-item',
                iconType: 'star',
              },
            ],
          },
        };

        // Renders exactly 12 primary menu items
        render(
          <TestComponent
            items={navigationWithTwelveItems.navItems}
            initialActiveItemId={dashboardsItemId}
          />
        );

        observabilityMock.navItems.primaryItems.forEach((item) => {
          const link = screen.getByTestId(primaryItemId(item.id));

          expect(link).toBeInTheDocument();
        });

        const moreButton = screen.queryByTestId(moreMenuId);

        expect(moreButton).not.toBeInTheDocument();
      });

      /**
       * GIVEN more than 12 primary menu items exist (e.g. 13)
       * WHEN the navigation renders
       * THEN only 11 of those primary menu items display
       * AND a "More" menu item displays
       * AND it has a submenu with the 2 primary menu items left
       */
      it('should display a "More" menu item with a submenu when more than 12 exist', async () => {
        // Security mock has exactly 13 primary menu items
        render(
          <TestComponent items={securityMock.navItems} initialActiveItemId={dashboardsItemId} />
        );

        securityMock.navItems.primaryItems.slice(0, 11).forEach((item) => {
          const link = screen.getByTestId(primaryItemId(item.id));

          expect(link).toBeInTheDocument();
        });

        await waitFor(() => {
          const twelfthLink = screen.queryByTestId(
            primaryItemId(securityMock.navItems.primaryItems[11].id)
          );

          expect(twelfthLink).not.toBeInTheDocument();
        });

        const moreButton = screen.getByTestId(moreMenuId);

        expect(moreButton).toBeInTheDocument();

        await user.hover(moreButton);
        flushPopoverTimers();

        const morePopover = await screen.findByTestId(morePopoverId);

        // We can have both `link` and `button` in the "More" menu
        securityMock.navItems.primaryItems.slice(11).forEach((item) => {
          // `button` -> item with a submenu, `link` -> item without a submenu
          const role = !!item.sections?.length ? 'button' : 'link';
          const element = within(morePopover).getByRole(role, {
            name: item.label,
          });

          expect(element).toBeInTheDocument();
        });
      });
    });

    describe('More menu', () => {
      /**
       * GIVEN not all primary menu items fit the menu height
       * WHEN I click on the "More" primary menu
       * THEN a popover should appear with the submenu
       * AND when I hover out the popover should persist
       */
      it('should have persistent popover on hover out after the trigger was clicked', async () => {
        // Security mock has exactly 13 primary menu items
        render(
          <TestComponent items={securityMock.navItems} initialActiveItemId={dashboardsItemId} />
        );

        const moreButton = await screen.findByTestId(moreMenuId);

        await user.hover(moreButton);
        flushPopoverTimers();

        const morePopover = await screen.findByTestId(morePopoverId);

        expect(morePopover).toBeInTheDocument();

        await user.click(moreButton);

        expect(morePopover).toBeInTheDocument();

        await user.unhover(moreButton);

        expect(morePopover).toBeInTheDocument();

        const dashboardsLink = screen.getByTestId(primaryItemId(dashboardsItemId));

        await user.click(dashboardsLink);

        // Popover has a delay on hover out so we need to await the assertion
        await waitFor(() => {
          expect(morePopover).not.toBeInTheDocument();
        });
      });

      /**
       * GIVEN not all primary menu items fit the menu height
       * WHEN I hover over the "More" primary menu
       * AND I click on an item that has a submenu
       * AND I hover out (the shorter nested panel can shrink out from under the cursor)
       * THEN the popover should persist
       */
      it('should have persistent popover on hover out after opening a nested panel', async () => {
        render(<TestComponent items={securityMock.navItems} />);

        const moreButton = await screen.findByTestId(moreMenuId);

        await user.hover(moreButton);
        flushPopoverTimers();

        const morePopover = await screen.findByTestId(morePopoverId);

        await user.click(within(morePopover).getByTestId(secondaryItemId(mlItemId)));

        const nestedPanelTitle = within(morePopover).getByRole('heading');
        await user.hover(nestedPanelTitle);
        await user.unhover(nestedPanelTitle);
        flushPopoverTimers();

        // The closed popover stays in the DOM while it transitions out
        expect(moreButton).toHaveAttribute('aria-expanded', 'true');
      });

      /**
       * GIVEN not all primary menu items fit the menu height
       * WHEN I hover over the "More" primary menu
       * AND I click on an item without a submenu
       * THEN the popover should close
       * AND when I hover over the "More" primary menu again
       * THEN the popover should show again
       */
      it('should show the popover on hover again after clicking an item in it', async () => {
        render(<TestComponent items={securityMock.navItems} />);

        const moreButton = await screen.findByTestId(moreMenuId);

        await user.hover(moreButton);
        flushPopoverTimers();

        const morePopover = await screen.findByTestId(morePopoverId);

        await user.click(within(morePopover).getByTestId(secondaryItemId('coverage')));

        await waitFor(() => {
          expect(morePopover).not.toBeInTheDocument();
        });

        await user.unhover(moreButton);
        await user.hover(moreButton);
        flushPopoverTimers();

        expect(await screen.findByTestId(morePopoverId)).toBeInTheDocument();
      });

      /**
       * GIVEN not all primary menu items fit the menu height
       * WHEN I click on the “More” primary menu
       * AND when I hover over another popover trigger
       * THEN the popover attached to that trigger should not show
       */
      it('should not show another popover when the "More" popover is open', async () => {
        // Security mock has exactly 13 primary menu items
        render(<TestComponent items={securityMock.navItems} />);

        const moreButton = await screen.findByTestId(moreMenuId);

        await user.click(moreButton);

        const morePopover = screen.getByTestId(morePopoverId);

        expect(morePopover).toBeInTheDocument();

        const investigationsLink = screen.getByTestId(primaryItemId('investigations-timelines'));

        await user.hover(investigationsLink);
        flushPopoverTimers();

        const investigationsPopover = screen.queryByTestId(popoverId('Investigations'));

        expect(investigationsPopover).not.toBeInTheDocument();
      });

      /**
       * GIVEN not all primary menu items fit the menu height
       * AND the initial active item is a primary menu item within the "More" menu
       * WHEN the navigation renders
       * THEN the "More" primary menu item itself is in an active state
       */
      it('should show correct active states when active item is in "More" menu', async () => {
        // Security mock has exactly 13 primary menu items
        render(<TestComponent items={securityMock.navItems} initialActiveItemId={mlItemId} />);

        const moreButton = await screen.findByTestId(moreMenuId);

        expect(moreButton).toHaveAttribute('data-highlighted', 'true');

        await user.hover(moreButton);
        flushPopoverTimers();

        const morePopover = await screen.findByTestId(morePopoverId);

        const mlButton = within(morePopover).getByTestId(secondaryItemId('ml-overview'));

        expect(mlButton).toHaveAttribute('data-highlighted', 'true');

        await user.click(mlButton);

        const mlHeader = await within(morePopover).findByText('Machine learning');

        expect(mlHeader).toBeInTheDocument();
      });

      /**
       * GIVEN the "More" popover was opened by a click
       * WHEN the navigation publishes a new primary item set
       * THEN the popover stays open with its items across the remeasure it triggers
       */
      it('should keep the popover open when the primary item set changes', async () => {
        const { rerender } = render(<TestComponent items={securityMock.navItems} />);

        const moreButton = await screen.findByTestId(moreMenuId);

        await user.click(moreButton);

        expect(screen.getByTestId(morePopoverId)).toBeInTheDocument();

        act(() => {
          rerender(<TestComponent items={itemsWithLateDeepLink} />);
        });

        expect(screen.getByTestId(moreMenuId)).toHaveAttribute('aria-expanded', 'true');
        expect(
          within(screen.getByTestId(morePopoverId)).getByTestId(secondaryItemId('late-deep-link'))
        ).toBeInTheDocument();
      });

      /**
       * GIVEN a nested panel of the "More" popover is open
       * WHEN the navigation publishes a new primary item set
       * THEN the nested panel and its focus survive the remeasure
       */
      it('should keep an open nested panel when the primary item set changes', async () => {
        const { rerender } = render(<TestComponent items={securityMock.navItems} />);

        await user.click(await screen.findByTestId(moreMenuId));
        await user.click(
          within(screen.getByTestId(morePopoverId)).getByTestId(secondaryItemId(mlItemId))
        );

        const focusedElement = document.activeElement;

        act(() => {
          rerender(<TestComponent items={itemsWithLateDeepLink} />);
        });

        expect(within(screen.getByTestId(morePopoverId)).getByRole('heading')).toHaveTextContent(
          'Machine learning'
        );
        expect(focusedElement).not.toBe(document.body);
        expect(document.activeElement).toBe(focusedElement);
      });
    });
  });

  describe('Footer', () => {
    describe('Footer item', () => {
      /**
       * GIVEN the initial active item is a footer item
       * WHEN the navigation renders
       * THEN this footer item is in an active state
       */
      it('should have active state if the initial active item is the footer item', () => {
        render(<TestComponent items={basicMock.navItems} initialActiveItemId={settingsItemId} />);

        const settingsLink = screen.getByTestId(footerItemId('integrations'));

        expect(settingsLink).toHaveAttribute('aria-current', 'page');
      });

      /**
       * GIVEN the initial active item is a footer submenu item
       * WHEN the navigation renders
       * THEN its parent footer item is in an active state
       * AND a side panel with the submenu opens
       * AND the footer submenu item is in an active state
       */
      it('should have active state if the initial active item is the footer submenu item', async () => {
        render(
          <TestComponent items={basicMock.navItems} initialActiveItemId={advancedSettingsItemId} />
        );

        const settingsLink = screen.getByTestId(footerItemId('integrations'));

        expect(settingsLink).toHaveAttribute('data-highlighted', 'true');
        expect(settingsLink).not.toHaveAttribute('aria-current', 'page');

        const sidePanel = screen.getByTestId(sidePanelId);

        expect(sidePanel).toBeInTheDocument();

        const advancedSettings = within(sidePanel).getByTestId(
          sidePanelItemId('advanced_settings')
        );

        expect(advancedSettings).toHaveAttribute('aria-current', 'page');
        expect(advancedSettings).toHaveAttribute('data-highlighted', 'true');
      });

      /**
       * GIVEN a footer item with a submenu is not active
       * WHEN I click on it
       * THEN the footer item becomes active
       * AND a side panel with its submenu opens
       * AND the first item in the submenu is in an active state by default
       */
      it('(with submenu) should have active state after clicking on it, and a side panel should open', async () => {
        render(<TestComponent items={basicMock.navItems} initialActiveItemId={settingsItemId} />);

        const settingsLink = screen.getByTestId(footerItemId('integrations'));

        await user.click(settingsLink);

        expect(settingsLink).toHaveAttribute('aria-current', 'page');
        expect(settingsLink).toHaveAttribute('data-highlighted', 'true');

        const sidePanel = screen.getByTestId(sidePanelId);

        expect(sidePanel).toBeInTheDocument();

        const integrationsLink = within(sidePanel).getByTestId(sidePanelItemId('integrations'));

        // First submenu item should be current and highlighted (same ID as parent = same page)
        expect(integrationsLink).toHaveAttribute('aria-current', 'page');
        expect(integrationsLink).toHaveAttribute('data-highlighted', 'true');
      });

      /**
       * GIVEN a footer panel opener has structural and supplementary sections
       * WHEN its side panel opens
       * THEN the supplementary section is appended to the footer item's structural sections
       */
      it('should append supplementary sections in a footer side panel', () => {
        const navItems: NavigationStructure = {
          ...basicMock.navItems,
          footerItems: basicMock.navItems.footerItems.map((item) =>
            item.id === 'integrations'
              ? {
                  ...item,
                  supplementarySections: [
                    {
                      id: 'recent-settings',
                      label: 'Recent',
                      items: [
                        {
                          id: 'recent-setting',
                          label: 'Recent setting',
                          href: '/recent-setting',
                        },
                      ],
                    },
                  ],
                }
              : item
          ),
        };

        render(<TestComponent items={navItems} initialActiveItemId={advancedSettingsItemId} />);

        const sidePanel = screen.getByTestId(sidePanelId);

        expect(within(sidePanel).getByTestId(sidePanelItemId('integrations'))).toBeInTheDocument();
        expect(
          within(sidePanel).getByTestId(sidePanelItemId('recent-setting'))
        ).toBeInTheDocument();
      });

      /**
       * GIVEN a footer item with a submenu is active
       * WHEN I click on a different item in its submenu
       * THEN the parent footer item remains in an active state
       * AND the clicked submenu item becomes active
       */
      it('(with submenu) should still have active state after clicking on another submenu item', async () => {
        render(
          <TestComponent items={basicMock.navItems} initialActiveItemId={advancedSettingsItemId} />
        );

        const settingsLink = screen.getByTestId(footerItemId('integrations'));

        const sidePanel = screen.getByTestId(sidePanelId);

        let integrationsLink = within(sidePanel).getByTestId(sidePanelItemId('integrations'));

        await user.click(integrationsLink);

        // Parent should be highlighted and current (because it represents the same page)
        expect(settingsLink).toHaveAttribute('data-highlighted', 'true');
        expect(settingsLink).toHaveAttribute('aria-current', 'page');

        // "Integrations" becomes stale and leads to incorrect assertions, we need to re-query the link
        integrationsLink = within(sidePanel).getByTestId(sidePanelItemId('integrations'));

        // Clicked submenu item should be current and highlighted (same ID as parent = same page)
        expect(integrationsLink).toHaveAttribute('aria-current', 'page');
        expect(integrationsLink).toHaveAttribute('data-highlighted', 'true');
      });

      it('should switch popover when hovering from one item to another', async () => {
        const customNavItems = {
          ...basicMock.navItems,
          footerItems: [
            {
              id: 'footer1',
              label: 'Footer 1',
              href: '/footer1',
              iconType: 'user',
              sections: [
                {
                  id: 'section1',
                  label: 'Section 1',
                  items: [{ id: 'sub1', label: 'Sub 1', href: '/sub1' }],
                },
              ],
            },
            {
              id: 'footer2',
              label: 'Footer 2',
              href: '/footer2',
              iconType: 'gear',
              sections: [
                {
                  id: 'section2',
                  label: 'Section 2',
                  items: [{ id: 'sub2', label: 'Sub 2', href: '/sub2' }],
                },
              ],
            },
          ],
        };

        render(<TestComponent items={customNavItems} />);

        const footer1Link = screen.getByTestId(footerItemId('footer1'));
        const footer2Link = screen.getByTestId(footerItemId('footer2'));

        await user.hover(footer1Link);
        flushPopoverTimers();

        const popover1 = await screen.findByTestId(popoverId('Footer 1'));
        expect(popover1).toBeInTheDocument();

        await user.hover(footer2Link);
        flushPopoverTimers();

        await waitFor(() => {
          expect(screen.queryByTestId(popoverId('Footer 1'))).not.toBeInTheDocument();
        });

        const popover2 = await screen.findByTestId(popoverId('Footer 2'));
        expect(popover2).toBeInTheDocument();
      });
    });

    describe('Footer item limit', () => {
      /**
       * GIVEN fewer than 5 footer items exist
       * WHEN the navigation renders
       * THEN all existing footer items are displayed
       */
      it('should display all existing footer items if fewer than 5 exist', () => {
        // Renders 4 footer items
        render(<TestComponent items={observabilityMock.navItems} />);

        const footer = screen.getByTestId(footerContainerId);
        const footerItems = within(footer).getAllByTestId(/^kbnChromeNav-footerItem-/);

        expect(footerItems.length).toBe(4);
      });

      /**
       * GIVEN exactly 5 footer items exist
       * WHEN the navigation renders
       * THEN all 5 items are displayed
       */
      it('should display all 5 footer items if exactly 5 exist', () => {
        // Renders 5 footer items
        render(<TestComponent items={basicMock.navItems} />);

        const footer = screen.getByTestId(footerContainerId);
        const footerItems = within(footer).getAllByTestId(/^kbnChromeNav-footerItem-/);

        expect(footerItems.length).toBe(5);
      });

      /**
       * GIVEN 6 footer items exist
       * WHEN the navigation renders
       * THEN only 5 footer items are displayed
       */
      it('should display only 5 footer items if 6 or more exist', () => {
        const navItemsWithSixFooterItems = {
          ...basicMock.navItems,
          footerItems: [
            ...basicMock.navItems.footerItems,
            {
              id: 'extra_footer_item',
              label: 'Extra footer',
              href: '/extra-footer',
              iconType: 'extra',
            },
          ],
        };

        render(<TestComponent items={navItemsWithSixFooterItems} />);

        const footer = screen.getByTestId(footerContainerId);
        const footerItems = within(footer).getAllByTestId(/^kbnChromeNav-footerItem-/);

        expect(footerItems.length).toBe(5);
      });
    });

    describe('Beta badge', () => {
      /**
       * GIVEN a footer item is in beta
       * WHEN I hover over that item
       * THEN a tooltip shows up with the item label
       * AND a beta badge with beta icon
       */
      it('should render a tooltip with the item label and a beta badge with beta icon', async () => {
        render(<TestComponent items={observabilityMock.navItems} />);

        const footer = screen.getByTestId(footerContainerId);

        const gettingStartedLink = within(footer).getByTestId(footerItemId('getting_started'));

        await user.hover(gettingStartedLink);
        flushPopoverTimers();

        const tooltip = await screen.findByRole('tooltip');

        expect(tooltip).toHaveTextContent('Getting started');

        const betaIcon = tooltip.querySelector('[data-euiicon-type="beta"]');

        expect(betaIcon).toBeInTheDocument();
      });
    });

    describe('Tech preview badge', () => {
      /**
       * GIVEN a footer item is in tech preview
       * WHEN I hover over that item
       * THEN a tooltip shows up with the item label
       * AND a beta badge with flask icon
       */
      it('should render a tooltip with the item label and a beta badge with flask icon', async () => {
        render(<TestComponent items={observabilityMock.navItems} />);

        const gettingStartedLink = screen.getByTestId(footerItemId('developer_tools'));

        await user.hover(gettingStartedLink);
        flushPopoverTimers();

        const tooltip = await screen.findByRole('tooltip');

        expect(tooltip).toHaveTextContent('Developer tools');

        const flaskIcon = tooltip.querySelector('[data-euiicon-type="flask"]');

        expect(flaskIcon).toBeInTheDocument();
      });
    });
    describe('New badge', () => {
      /**
       * GIVEN a footer item is new
       * WHEN I hover over that item
       * THEN a tooltip shows up with the item label
       * AND a badge reading "New"
       */
      it('should render a tooltip with the item label and a beta badge reading "New"', async () => {
        render(<TestComponent items={observabilityMock.navItems} />);

        const whatsNewLink = screen.getByTestId(footerItemId('whats_new'));

        await user.hover(whatsNewLink);
        flushPopoverTimers();

        const tooltip = await screen.findByRole('tooltip');

        expect(tooltip).toBeInTheDocument();
        expect(tooltip).toHaveTextContent("What's new");

        const badge = tooltip.querySelector('.euiBadge');
        expect(badge).toBeInTheDocument();
        expect(badge).toHaveTextContent('New');
      });

      /**
       * GIVEN a footer item is new
       * WHEN I visit that item and navigate away
       * THEN hovering it shows the label without a New badge
       */
      it('should hide new badge from tooltip after visiting the item and navigating away', async () => {
        render(<TestComponent items={observabilityMock.navItems} />);

        const whatsNewLink = screen.getByTestId(footerItemId('whats_new'));

        await user.click(whatsNewLink);
        await user.click(screen.getByTestId(primaryItemId('discover')));
        await user.hover(whatsNewLink);
        flushPopoverTimers();

        const tooltip = await screen.findByRole('tooltip');

        expect(tooltip).toHaveTextContent("What's new");
        expect(tooltip.querySelector('.euiBadge')).not.toBeInTheDocument();
      });
    });
  });

  describe('Secondary menu', () => {
    describe('Beta badge', () => {
      /**
       * GIVEN a primary menu item is in beta
       * WHEN the navigation renders the secondary menu header
       * THEN a beta badge with beta icon appears next to the menu title
       */
      it('should render a beta badge with beta icon next to the menu title', async () => {
        render(
          <TestComponent items={observabilityMock.navItems} initialActiveItemId={appsItemId} />
        );

        const sidePanel = screen.getByTestId(sidePanelId);
        const panelHeader = within(sidePanel).getByRole('heading', {
          name: 'Apps',
        });
        const betaBadge = await within(panelHeader.parentElement!).findByTitle('Beta');

        expect(betaBadge).toBeInTheDocument();
      });

      /**
       * GIVEN a menu item is in beta
       * WHEN the navigation renders the secondary menu items
       * THEN a beta badge with beta icon appears next to the menu item label
       */
      it('should render a beta badge with beta icon next to the menu item label', async () => {
        render(
          <TestComponent items={observabilityMock.navItems} initialActiveItemId={appsItemId} />
        );

        const sidePanel = screen.getByTestId(sidePanelId);
        const tlsCertificatesLink = within(sidePanel).getByTestId(
          sidePanelItemId('tls-certificates')
        );
        const betaBadge = await within(tlsCertificatesLink).findByTitle('Beta');

        expect(betaBadge).toBeInTheDocument();
      });
    });

    describe('Tech preview badge', () => {
      /**
       * GIVEN a primary menu item is in tech preview
       * WHEN the navigation renders the secondary menu header
       * THEN a beta badge with flask icon appears next to the menu title
       */
      it('should render a beta badge with flask icon next to the menu title', async () => {
        render(
          <TestComponent
            items={observabilityMock.navItems}
            initialActiveItemId={machineLearningItemId}
          />
        );

        const sidePanel = screen.getByTestId(sidePanelId);
        const panelHeader = within(sidePanel).getByRole('heading', {
          name: 'Machine learning',
        });
        const techPreviewBadge = await within(panelHeader.parentElement!).findByTitle(
          'Tech preview'
        );

        expect(techPreviewBadge).toBeInTheDocument();
      });

      /**
       * GIVEN a menu item is in tech preview
       * WHEN the navigation renders the secondary menu items
       * THEN a beta badge with flask icon appears next to the menu item label
       */
      it('should render a beta badge with flask icon next to the menu item label', async () => {
        render(
          <TestComponent
            items={observabilityMock.navItems}
            initialActiveItemId={infrastructureItemId}
          />
        );

        const sidePanel = screen.getByTestId(sidePanelId);
        const hostsLink = within(sidePanel).getByTestId(sidePanelItemId('hosts'));
        const techPreviewBadge = await within(hostsLink).findByTitle('Tech preview');

        expect(techPreviewBadge).toBeInTheDocument();
      });
    });

    describe('New badge', () => {
      /**
       * GIVEN a primary menu item is new
       * WHEN the navigation renders the secondary menu header
       * THEN a beta badge reading "New" appears next to the menu title
       */
      it('should render a beta badge reading "New" next to the menu title', async () => {
        render(
          <TestComponent items={securityMock.navItems} initialActiveItemId={detectionRulesItemId} />
        );

        const sidePanel = screen.getByTestId(sidePanelId);
        const panelHeader = within(sidePanel).getByRole('heading', {
          name: 'Rules',
        });
        const newBadge = await within(panelHeader.parentElement!).findByTitle('New');

        expect(newBadge).toBeInTheDocument();
      });

      /**
       * GIVEN a menu item is new
       * WHEN the navigation renders the secondary menu items
       * THEN a beta badge reading "New" appears next to the menu item label
       */
      it('should render a beta badge reading "New" next to the menu item label', async () => {
        render(<TestComponent items={securityMock.navItems} initialActiveItemId={alertsItemId} />);

        const sidePanel = screen.getByTestId(sidePanelId);
        const attacksLink = within(sidePanel).getByTestId(sidePanelItemId('attacks'));
        const newBadge = await within(attacksLink).findByTitle('New');

        expect(newBadge).toBeInTheDocument();
      });
    });

    describe('External links', () => {
      /**
       * GIVEN a menu item is an external link
       * WHEN the navigation renders the menu item
       * THEN a popout icon is displayed next to the link text
       */
      it('should render a popout icon next to the link text', async () => {
        render(
          <TestComponent items={observabilityMock.navItems} initialActiveItemId={appsItemId} />
        );

        const sidePanel = screen.getByTestId(sidePanelId);
        const tracesLink = within(sidePanel).getByTestId(sidePanelItemId('traces'));
        const externalIcon = tracesLink.querySelector('[data-euiicon-type="external"]');

        expect(externalIcon).toBeInTheDocument();
      });

      /**
       * GIVEN a menu item is an external link
       * WHEN I click on the link
       * THEN it is opened in a new tab
       */
      it('should open the link in a new tab', () => {
        render(
          <TestComponent items={observabilityMock.navItems} initialActiveItemId={appsItemId} />
        );

        const sidePanel = screen.getByTestId(sidePanelId);
        const tracesLink = within(sidePanel).getByTestId(sidePanelItemId('traces'));

        expect(tracesLink).toHaveAttribute('target', '_blank');
      });
    });

    describe('Custom secondary menu title', () => {
      const longTitle =
        'A very long custom secondary menu title that should still render fully in the header';

      const customTitleNav = {
        primaryItems: [
          {
            id: 'resource',
            label: 'Resources',
            iconType: 'grid',
            href: '/resource/overview',
            secondaryMenuTitle: longTitle,
            sections: [
              {
                id: 'resource-section',
                items: [
                  { id: 'resource-overview', label: 'Overview', href: '/resource/overview' },
                  { id: 'resource-settings', label: 'Settings', href: '/resource/settings' },
                ],
              },
            ],
          },
        ],
        overflowItems: [],
        footerItems: [],
      };

      /**
       * GIVEN a primary menu item defines a custom `secondaryMenuTitle`
       * WHEN its side panel is open
       * THEN the panel header shows the custom title instead of the item label
       */
      it('should render the custom title in the side panel header', () => {
        render(<TestComponent items={customTitleNav} initialActiveItemId="resource-overview" />);

        const sidePanel = screen.getByTestId(sidePanelId);

        expect(within(sidePanel).getByRole('heading', { name: longTitle })).toBeInTheDocument();
        expect(
          within(sidePanel).queryByRole('heading', { name: 'Resources' })
        ).not.toBeInTheDocument();
      });

      /**
       * GIVEN a primary menu item defines a custom `secondaryMenuTitle`
       * WHEN I hover the item to open its popover
       * THEN the popover header shows the custom title instead of the item label
       */
      it('should render the custom title in the hover popover header', async () => {
        render(<TestComponent items={customTitleNav} />);

        const resourceLink = screen.getByTestId(primaryItemId('resource'));

        await user.hover(resourceLink);
        flushPopoverTimers();

        const popover = await screen.findByTestId(popoverId('Resources'));

        expect(within(popover).getByRole('heading', { name: longTitle })).toBeInTheDocument();
      });

      /**
       * GIVEN a primary menu item does NOT define a custom `secondaryMenuTitle`
       * WHEN its side panel is open
       * THEN the panel header falls back to the item label
       */
      it('should fall back to the item label when no custom title is provided', () => {
        render(
          <TestComponent items={basicMock.navItems} initialActiveItemId={tlsCertificatesItemId} />
        );

        const sidePanel = screen.getByTestId(sidePanelId);

        expect(within(sidePanel).getByRole('heading', { name: 'Apps' })).toBeInTheDocument();
      });

      /**
       * GIVEN an overflow item (in the "More" menu) defines a custom `secondaryMenuTitle`
       * WHEN I open its nested panel
       * THEN the nested panel header shows the custom title instead of the item label
       */
      it('should render the custom title in the "More" nested panel header', async () => {
        const overflowNav = {
          primaryItems: [
            {
              id: 'dashboards',
              label: 'Dashboards',
              iconType: 'dashboardApp',
              href: '/dashboards',
            },
          ],
          footerItems: [],
          overflowItems: [
            {
              id: 'resource',
              label: 'Resources',
              iconType: 'grid',
              href: '/resource/overview',
              secondaryMenuTitle: longTitle,
              sections: [
                {
                  id: 'resource-section',
                  items: [
                    { id: 'resource-overview', label: 'Overview', href: '/resource/overview' },
                  ],
                },
              ],
            },
          ],
        };

        render(<TestComponent items={overflowNav} />);

        const moreButton = await screen.findByTestId(moreMenuId);

        await user.click(moreButton);
        flushPopoverTimers();

        const popover = await screen.findByTestId(popoverId('More'));
        const resourceTrigger = within(popover).getByTestId(secondaryItemId('resource'));

        await user.click(resourceTrigger);
        flushPopoverTimers();

        expect(
          await within(popover).findByRole('heading', { name: longTitle })
        ).toBeInTheDocument();
      });

      /**
       * GIVEN a primary menu item defines a custom `secondaryMenuTitle`
       * WHEN I open its popover
       * THEN the popover's accessible (screen-reader) label uses the custom title, not the item label
       */
      it('should use the custom title in the popover accessible label', async () => {
        render(<TestComponent items={customTitleNav} />);

        const resourceLink = screen.getByTestId(primaryItemId('resource'));

        await user.hover(resourceLink);
        flushPopoverTimers();

        const popover = await screen.findByTestId(popoverId('Resources'));
        const instructions = within(popover).getByText(/secondary menu dialog/i);

        expect(instructions).toHaveTextContent(longTitle);
      });
    });

    describe('Supplementary sections', () => {
      const supplementarySection = {
        id: 'recentlyViewed',
        label: 'Recently viewed',
        items: [{ id: 'recent-app', label: 'Recent app', href: '/apps/recent' }],
      };

      const appsWithSupplementarySections: NavigationStructure = {
        ...basicMock.navItems,
        primaryItems: basicMock.navItems.primaryItems.map((item) =>
          item.id === 'apps_overview'
            ? { ...item, supplementarySections: [supplementarySection] }
            : item
        ),
      };

      /**
       * GIVEN a panel opener has structural and supplementary sections
       * WHEN its side panel opens
       * THEN structural items render first and supplementary items are appended
       */
      it('should append supplementary sections in the side panel', () => {
        render(
          <TestComponent
            items={appsWithSupplementarySections}
            initialActiveItemId={tlsCertificatesItemId}
          />
        );

        const sidePanel = screen.getByTestId(sidePanelId);
        const items = within(sidePanel).getAllByTestId(/^kbnChromeNav-sidePanelItem-/);

        expect(items.map(({ dataset }) => dataset.testSubj)).toEqual([
          sidePanelItemId('apps_overview'),
          sidePanelItemId('tls_certificates'),
          sidePanelItemId('recent-app'),
        ]);
      });

      /**
       * GIVEN a panel opener has structural and supplementary sections
       * WHEN it is hovered in collapsed mode
       * THEN the popover contains the same structural-first composition
       */
      it('should append supplementary sections in the collapsed popover', async () => {
        render(
          <TestComponent
            isCollapsed
            items={appsWithSupplementarySections}
            initialActiveItemId={dashboardsItemId}
          />
        );

        await user.hover(screen.getByTestId(primaryItemId('apps_overview')));
        flushPopoverTimers();

        const popover = await screen.findByTestId(popoverId('Apps'));
        const items = within(popover).getAllByTestId(/^kbnChromeNav-popoverItem-/);

        expect(items.map(({ dataset }) => dataset.testSubj)).toEqual([
          popoverItemId('apps_overview'),
          popoverItemId('tls_certificates'),
          popoverItemId('recent-app'),
        ]);
      });

      /**
       * GIVEN a primary item has supplementary sections and an href
       * WHEN I hover it, click it, and stay hovered
       * THEN the popover must not reopen on the click's focus
       * AND hovering again after leaving still opens it
       */
      it('should not reopen the hover popover after clicking the parent while still hovering', async () => {
        const recentsNav = {
          primaryItems: [
            {
              id: 'dashboards',
              label: 'Dashboards',
              iconType: 'dashboardApp',
              href: '/dashboards',
              supplementarySections: [
                {
                  id: 'recentlyViewed',
                  label: 'Recently viewed',
                  items: [{ id: 'dash-1', label: 'One', href: '/dashboards/1' }],
                },
              ],
            },
          ],
          footerItems: [],
        };

        render(<TestComponent items={recentsNav} />);

        const dashboardsLink = screen.getByTestId(primaryItemId('dashboards'));

        await user.hover(dashboardsLink);
        flushPopoverTimers();

        expect(await screen.findByTestId(popoverId('Dashboards'))).toBeInTheDocument();

        await user.click(dashboardsLink);
        flushPopoverTimers();

        expect(screen.queryByTestId(popoverId('Dashboards'))).not.toBeInTheDocument();

        await user.unhover(dashboardsLink);
        await user.hover(dashboardsLink);
        flushPopoverTimers();

        expect(await screen.findByTestId(popoverId('Dashboards'))).toBeInTheDocument();
      });
    });

    describe('Supplementary sections in More', () => {
      /**
       * GIVEN an overflow item has supplementary sections but no structural `sections`
       * WHEN I open More
       * THEN it stays a normal link — recents do not become a nested submenu
       */
      it('should keep supplementary sections as a flat link in More', async () => {
        const overflowNav = {
          primaryItems: [
            {
              id: 'home',
              label: 'Home',
              iconType: 'home',
              href: '/home',
            },
          ],
          footerItems: [],
          overflowItems: [
            {
              id: 'dashboards',
              label: 'Dashboards',
              iconType: 'dashboardApp',
              href: '/dashboards',
              supplementarySections: [
                {
                  id: 'recentlyViewed',
                  label: 'Recently viewed',
                  items: [{ id: 'dash-1', label: 'One', href: '/dashboards/1' }],
                },
              ],
            },
          ],
        };

        render(<TestComponent items={overflowNav} />);

        const moreButton = await screen.findByTestId(moreMenuId);

        await user.click(moreButton);
        flushPopoverTimers();

        const popover = await screen.findByTestId(morePopoverId);
        const dashboardsLink = within(popover).getByTestId(secondaryItemId('dashboards'));

        expect(dashboardsLink).toHaveAttribute('href', '/dashboards');
        expect(within(popover).queryByText('Recently viewed')).not.toBeInTheDocument();
        expect(within(popover).queryByText('One')).not.toBeInTheDocument();
      });

      /**
       * GIVEN an overflow item has structural and supplementary sections
       * WHEN I open its nested submenu in More
       * THEN only its structural sections appear
       */
      it('should exclude supplementary sections from a nested More submenu', async () => {
        const overflowNav: NavigationStructure = {
          primaryItems: [
            {
              id: 'home',
              label: 'Home',
              iconType: 'home',
              href: '/home',
            },
          ],
          footerItems: [],
          overflowItems: [
            {
              id: 'resources',
              label: 'Resources',
              iconType: 'folderOpen',
              href: '/resources',
              sections: [
                {
                  id: 'resources-navigation',
                  label: 'Navigation',
                  items: [{ id: 'resources-overview', label: 'Overview', href: '/resources' }],
                },
              ],
              supplementarySections: [
                {
                  id: 'recentlyViewed',
                  label: 'Recently viewed',
                  items: [{ id: 'recent-resource', label: 'Recent resource', href: '/recent' }],
                },
              ],
            },
          ],
        };

        render(<TestComponent items={overflowNav} />);

        await user.click(await screen.findByTestId(moreMenuId));
        flushPopoverTimers();

        const popover = await screen.findByTestId(morePopoverId);
        await user.click(within(popover).getByTestId(secondaryItemId('resources')));

        expect(
          within(popover).getByTestId(nestedMenuItemId('resources-overview'))
        ).toBeInTheDocument();
        expect(within(popover).queryByText('Recently viewed')).not.toBeInTheDocument();
        expect(within(popover).queryByText('Recent resource')).not.toBeInTheDocument();
      });

      /**
       * GIVEN primary items with supplementary sections do not fit and are pushed into More
       * WHEN I open More and the nested submenu of the panel opener
       * THEN the plain link stays a link, the panel opener shows its structural sections only
       * AND no supplementary section is rendered
       */
      it('should exclude supplementary sections from items pushed into More', async () => {
        const pushedItemIds = ['ml-overview', 'coverage'];
        const pushedNav: NavigationStructure = {
          ...securityMock.navItems,
          primaryItems: securityMock.navItems.primaryItems.map((item) =>
            pushedItemIds.includes(item.id)
              ? {
                  ...item,
                  supplementarySections: [
                    {
                      id: `${item.id}-recent`,
                      label: `Recent ${item.label}`,
                      items: [
                        { id: `${item.id}-recent-1`, label: 'Recent entry', href: '/recent' },
                      ],
                    },
                  ],
                }
              : item
          ),
          overflowItems: [],
        };

        render(<TestComponent items={pushedNav} initialActiveItemId={dashboardsItemId} />);

        await waitFor(() => {
          pushedItemIds.forEach((id) => {
            expect(screen.queryByTestId(primaryItemId(id))).not.toBeInTheDocument();
          });
        });

        await user.click(screen.getByTestId(moreMenuId));
        flushPopoverTimers();

        const popover = await screen.findByTestId(morePopoverId);

        expect(within(popover).getByRole('link', { name: 'Coverage' })).toHaveAttribute(
          'href',
          '/coverage'
        );
        expect(within(popover).queryByText('Recent Coverage')).not.toBeInTheDocument();

        await user.click(within(popover).getByTestId(secondaryItemId('ml-overview')));

        expect(
          within(popover).getByTestId(nestedMenuItemId('data-visualizer'))
        ).toBeInTheDocument();
        expect(within(popover).queryByText('Recent Machine learning')).not.toBeInTheDocument();
        expect(within(popover).queryByText('Recent entry')).not.toBeInTheDocument();
      });
    });
  });

  describe('Keyboard navigation', () => {
    describe('Menu navigation', () => {
      /**
       * GIVEN focus is on any menu item within a menu (primary, footer, or submenu)
       * WHEN I press the Arrow Down or Arrow Up key
       * THEN focus moves to the next or previous item in that menu, respectively
       */
      it('should move focus to the next or previous item in the menu when pressing Arrow Down or Arrow Up', async () => {
        render(<TestComponent items={basicMock.navItems} />);

        const primaryMenu = screen.getByTestId(primaryNavigationId);
        const dashboardsLink = screen.getByTestId(primaryItemId('dashboards'));
        const discoverLink = screen.getByTestId(primaryItemId('discover'));

        act(() => {
          dashboardsLink.focus();
        });

        expect(dashboardsLink).toHaveFocus();

        fireEvent.keyDown(primaryMenu, { key: 'ArrowDown', code: 'ArrowDown' });

        expect(discoverLink).toHaveFocus();

        fireEvent.keyDown(primaryMenu, { key: 'ArrowUp', code: 'ArrowUp' });

        expect(dashboardsLink).toHaveFocus();
      });

      /**
       * GIVEN focus is on any menu item within a menu (primary, footer, or submenu)
       * AND I am navigating with a keyboard
       * WHEN I repeatedly press the Tab key
       * THEN focus moves sequentially through the primary menu, the footer menu,
       * and the side panel (if open), before moving to the main page content
       */
      it('should move focus through all navigable menus when pressing Tab', async () => {
        render(
          <TestComponent items={observabilityMock.navItems} initialActiveItemId={appsItemId} />
        );

        const discoverLink = screen.getByTestId(primaryItemId('discover'));
        const gettingStartedLink = screen.getByTestId(footerItemId('getting_started'));
        const sidePanel = screen.getByTestId(sidePanelId);
        const serviceInventoryLink = within(sidePanel).getByTestId(
          sidePanelItemId('service-inventory')
        );

        act(() => {
          discoverLink.focus();
        });

        expect(discoverLink).toHaveFocus();

        // Tab to footer menu - should land on first focusable item (Getting started)
        await user.tab();

        expect(gettingStartedLink).toHaveFocus();

        // Tab to side panel - should land on first focusable item (Service inventory)
        await user.tab();

        expect(serviceInventoryLink).toHaveFocus();
      });

      /**
       * GIVEN I am navigating with a keyboard
       * AND focus is in the primary menu, the footer menu, the popover or the side panel
       * WHEN I press the Home or End key
       * THEN focus moves to the first or last item in that menu, respectively
       */
      it('should move focus to the first or last item in the menu when pressing Home or End', async () => {
        render(<TestComponent items={basicMock.navItems} />);

        const dashboardsLink = screen.getByTestId(primaryItemId('dashboards'));
        const appsLink = screen.getByTestId(primaryItemId('apps_overview'));

        await user.tab();

        expect(dashboardsLink).toHaveFocus();

        await user.keyboard('{end}');

        expect(appsLink).toHaveFocus();

        await user.keyboard('{home}');

        expect(dashboardsLink).toHaveFocus();
      });
    });

    describe('Popover navigation', () => {
      /**
       * GIVEN I am navigating with a keyboard
       * AND focus is inside an open popover
       * WHEN I repeatedly press the Arrow Down or Arrow Up key
       * THEN focus cycles only through the interactive elements within that container
       * AND does not leave it
       */
      it('should cycle focus through interactive elements in the popover when pressing Arrow Down or Arrow Up', async () => {
        render(<TestComponent items={securityMock.navItems} />);

        const assetsLink = screen.getByTestId(primaryItemId('assets'));

        act(() => {
          assetsLink.focus();
        });

        const popover = await screen.findByTestId(popoverId('Assets'));
        const popoverLinks = within(popover).queryAllByTestId(/^kbnChromeNav-popoverItem-/);

        const firstItem = popoverLinks[0];
        const secondItem = popoverLinks[1];
        const penultimateItem = popoverLinks[popoverLinks.length - 2];
        const lastItem = popoverLinks[popoverLinks.length - 1];

        act(() => {
          firstItem.focus();
        });

        // Pressing Arrow Down from first item should move to the second
        await user.keyboard('{ArrowDown}');

        expect(secondItem).toHaveFocus();

        // Pressing Arrow Down from last item should wrap to first
        await user.keyboard('{end}');

        expect(lastItem).toHaveFocus();

        await user.keyboard('{ArrowDown}');

        expect(firstItem).toHaveFocus();

        // Pressing Arrow Up from first item should wrap to last
        await user.keyboard('{ArrowUp}');

        expect(lastItem).toHaveFocus();

        // Pressing Arrow Up from the last item should move to the penultimate item
        await user.keyboard('{ArrowUp}');

        expect(penultimateItem).toHaveFocus();
      });

      /**
       * GIVEN I am navigating with a keyboard
       * AND focus is in an open popover
       * WHEN I press the Home or End key
       * THEN focus moves to the first or last item in that popover, respectively
       */
      it('should move focus to the first or last item in the popover when pressing Home or End', async () => {
        render(<TestComponent items={securityMock.navItems} />);

        const moreButton = await screen.findByTestId(moreMenuId);

        act(() => {
          moreButton.focus();
        });

        await user.click(moreButton);

        const popover = screen.getByTestId(morePopoverId);
        const popoverLinks = within(popover).queryAllByRole('link');
        const popoverButtons = within(popover).queryAllByRole('button');
        const popoverItems = [...popoverButtons, ...popoverLinks];

        const firstItem = popoverItems[0];
        const lastItem = popoverItems[popoverItems.length - 1];

        act(() => {
          firstItem.focus();
        });

        // Pressing End should move focus to the last item
        await user.keyboard('{ArrowDown}');
        await user.keyboard('{end}');

        expect(lastItem).toHaveFocus();

        // Pressing Home should move focus to the first item
        await user.keyboard('{home}');

        expect(firstItem).toHaveFocus();
      });

      /**
       * GIVEN the focus is inside the popover
       * WHEN I press the Escape key
       * THEN the popover closes
       * AND focus returns to the menu item that originally opened it
       */
      it('should return focus to the menu item that opened the popover when it is closed', async () => {
        render(<TestComponent items={securityMock.navItems} />);

        const moreButton = await screen.findByTestId(moreMenuId);

        await user.click(moreButton);

        const popover = screen.getByTestId(morePopoverId);

        expect(popover).toBeInTheDocument();

        // Move focus to the first item in the popover
        await user.keyboard('{Enter}');

        // Exit the popover
        await user.keyboard('{Escape}');

        await waitFor(() => {
          expect(popover).not.toBeInTheDocument();
        });

        expect(moreButton).toHaveFocus();
      });

      /**
       * GIVEN the focus is inside the popover
       * WHEN I press the Tab key
       * THEN the popover closes
       * AND focus moves to the next primary menu or footer menu item
       */
      it('should move focus to the next primary menu or footer menu item when pressing Tab', async () => {
        render(<TestComponent items={securityMock.navItems} />);

        const moreButton = await screen.findByTestId(moreMenuId);

        act(() => {
          moreButton.focus();
        });

        const popover = await screen.findByTestId(morePopoverId);

        expect(popover).toBeInTheDocument();

        // Move focus to the first item in the popover
        await user.keyboard('{Enter}');

        // Move focus out of the popover to the next primary menu or footer menu item
        await user.tab();

        await waitFor(() => {
          expect(popover).not.toBeInTheDocument();
        });

        const gettingStartedLink = await screen.findByTestId(footerItemId('getting_started'));

        expect(gettingStartedLink).toHaveFocus();
      });

      /**
       * GIVEN the focus is inside the popover
       * WHEN I press the Shift + Tab key
       * THEN the popover closes
       * AND focus moves to the previous primary menu or footer menu item
       */
      it('should move focus to the previous primary menu or footer menu item when pressing Shift + Tab', async () => {
        render(<TestComponent items={securityMock.navItems} />);

        const moreButton = await screen.findByTestId(moreMenuId);

        act(() => {
          moreButton.focus();
        });

        const popover = await screen.findByTestId(morePopoverId);

        expect(popover).toBeInTheDocument();

        // Move focus to the first item in the popover
        await user.keyboard('{Enter}');

        // Move focus out of the popover to the previous primary menu or footer menu item
        await user.tab({ shift: true });

        await waitFor(() => {
          expect(popover).not.toBeInTheDocument();
        });

        const assetsLink = screen.getByTestId(primaryItemId('assets'));

        expect(assetsLink).toHaveFocus();
      });
    });

    describe('More menu navigation', () => {
      /**
       * GIVEN the focus is in the "More" popover
       * WHEN I press Enter on a menu item with a submenu
       * THEN the nested panel opens
       * AND the "Go back" button receives focus
       */
      it('should focus the "Go back" button when opening a nested panel with Enter', async () => {
        render(<TestComponent items={securityMock.navItems} />);

        const moreButton = await screen.findByTestId(moreMenuId);

        act(() => {
          moreButton.focus();
        });

        const popover = await screen.findByTestId(morePopoverId);

        expect(popover).toBeInTheDocument();

        // Move focus to the "More" popover
        await user.keyboard('{Enter}');

        const machineLearningButton = within(popover).getByTestId(secondaryItemId('ml-overview'));

        expect(machineLearningButton).toHaveFocus();
        expect(screen.getByRole('main')).not.toHaveFocus();

        // Open the "Machine learning" nested panel
        await user.keyboard('{Enter}');

        const goBackButton = within(popover).getByRole('button', { name: 'Go back' });

        expect(goBackButton).toHaveFocus();
      });

      /**
       * GIVEN the focus is in the "More" popover nested submenu
       * WHEN I press Arrow Down or Arrow Up
       * THEN focus moves between the submenu items
       * AND does not leave the panel
       */
      it('should keep focus within nested submenu items when using arrow keys', async () => {
        render(<TestComponent items={securityMock.navItems} />);

        const moreButton = await screen.findByTestId(moreMenuId);

        act(() => {
          moreButton.focus();
        });

        const popover = await screen.findByTestId(morePopoverId);

        expect(popover).toBeInTheDocument();

        // Move focus to the "More" popover
        await user.keyboard('{Enter}');

        const machineLearningButton = within(popover).getByTestId(secondaryItemId('ml-overview'));

        expect(machineLearningButton).toHaveFocus();

        // Open the "Machine learning" nested panel
        await user.keyboard('{Enter}');

        // Move focus to the first item in the nested panel
        await user.keyboard('{ArrowDown}');

        const firstItem = within(popover).getByTestId(nestedMenuItemId('ml-overview'));

        expect(firstItem).toHaveFocus();

        // Move focus to the last item in the nested panel
        await user.keyboard('{End}');

        const lastItem = within(popover).getByTestId(nestedMenuItemId('change-point-detection'));

        expect(lastItem).toHaveFocus();

        // Move focus to the penultimate item in the nested panel
        await user.keyboard('{ArrowUp}');

        const penultimateItem = within(popover).getByTestId(
          nestedMenuItemId('log-pattern-analysis')
        );

        expect(penultimateItem).toHaveFocus();

        // Move focus to the "Go back" button in the nested panel
        await user.keyboard('{Home}');

        const goBackButton = within(popover).getByRole('button', { name: 'Go back' });

        expect(goBackButton).toHaveFocus();
      });

      /**
       * GIVEN the focus is in the "More" popover nested submenu
       * WHEN I focus the "Go back" button
       * AND I press Enter
       * THEN the nested panel closes
       * AND focus returns to the menu item that opened it
       */
      it('should return focus to the trigger that opened the nested panel when activating the "Go back" button', async () => {
        render(<TestComponent items={securityMock.navItems} />);

        const moreButton = await screen.findByTestId(moreMenuId);

        act(() => {
          moreButton.focus();
        });

        const popover = await screen.findByTestId(morePopoverId);

        expect(popover).toBeInTheDocument();

        // Move focus to the "More" popover
        await user.keyboard('{Enter}');

        const machineLearningButton = within(popover).getByTestId(secondaryItemId('ml-overview'));

        expect(machineLearningButton).toHaveFocus();

        // Open the "Machine learning" nested panel
        await user.keyboard('{Enter}');

        const goBackButton = within(popover).getByRole('button', { name: 'Go back' });

        expect(goBackButton).toHaveFocus();

        await user.click(goBackButton);

        // Expect the "Machine learning" button to regain focus
        expect(within(popover).getByTestId(secondaryItemId('ml-overview'))).toHaveFocus();
      });

      // https://github.com/elastic/kibana/issues/239726
      it('does NOT close the popover when onBlur has relatedTarget === null (Safari quirk)', async () => {
        render(<TestComponent items={securityMock.navItems} />);

        const moreButton = await screen.findByTestId(moreMenuId);
        act(() => {
          moreButton.focus();
        });

        const popover = await screen.findByTestId(morePopoverId);
        expect(popover).toBeInTheDocument();

        // Enter to open the popover content
        await user.keyboard('{Enter}');

        // Focus an element inside the popover to make the blur meaningful
        const machineLearningButton = within(popover).getByTestId(secondaryItemId('ml-overview'));
        expect(machineLearningButton).toHaveFocus();

        // Simulate Safari: blur/focusout with null relatedTarget
        // Use focusout (bubbling) because React's onBlur maps to it.
        act(() => {
          fireEvent.focusOut(popover, { relatedTarget: null });
        });
        flushPopoverTimers(); // allow any delayed close to run

        // Blur handler should skip close when nextElement is null -> popover stays open
        expect(screen.getByTestId(morePopoverId)).toBeInTheDocument();
      });
    });
  });

  describe('Focus after navigation', () => {
    /**
     * GIVEN a primary menu item without a submenu
     * WHEN I click it
     * THEN focus moves to main content
     */
    it('should move focus to main after clicking a primary item', async () => {
      render(<TestComponent items={basicMock.navItems} />);

      await user.click(screen.getByTestId(primaryItemId('discover')));

      expect(screen.getByRole('main')).toHaveFocus();
    });

    /**
     * GIVEN a primary menu item with a submenu in expanded mode
     * WHEN I click it
     * THEN the side panel opens
     * AND focus moves to main content
     */
    it('should move focus to main after clicking a primary item with a submenu', async () => {
      render(<TestComponent items={basicMock.navItems} />);

      await user.click(screen.getByTestId(primaryItemId('apps_overview')));

      expect(screen.getByTestId(sidePanelId)).toBeInTheDocument();
      expect(screen.getByRole('main')).toHaveFocus();
    });

    /**
     * GIVEN a footer item without a submenu
     * WHEN I click it
     * THEN focus moves to main content
     */
    it('should move focus to main after clicking a footer item', async () => {
      render(<TestComponent items={basicMock.navItems} />);

      await user.click(screen.getByTestId(footerItemId('getting_started')));

      expect(screen.getByRole('main')).toHaveFocus();
    });

    /**
     * GIVEN a side panel is open
     * WHEN I click a side panel item
     * THEN focus moves to main content
     */
    it('should move focus to main after clicking a side panel item', async () => {
      render(
        <TestComponent items={basicMock.navItems} initialActiveItemId={tlsCertificatesItemId} />
      );

      await user.click(
        within(screen.getByTestId(sidePanelId)).getByTestId(sidePanelItemId(tlsCertificatesItemId))
      );

      expect(screen.getByRole('main')).toHaveFocus();
    });

    /**
     * GIVEN a hover popover is open
     * WHEN I click a popover item
     * THEN focus moves to main content
     */
    it('should move focus to main after clicking a popover item', async () => {
      render(<TestComponent items={basicMock.navItems} />);

      await user.hover(screen.getByTestId(primaryItemId('apps_overview')));
      flushPopoverTimers();

      const popover = await screen.findByTestId(popoverId('Apps'));

      await user.click(within(popover).getByTestId(popoverItemId(tlsCertificatesItemId)));

      expect(screen.getByRole('main')).toHaveFocus();
    });

    /**
     * GIVEN the More menu is open
     * WHEN I click a leaf item
     * THEN focus moves to main content
     */
    it('should move focus to main after clicking a More menu leaf item', async () => {
      const moreLeafNav = {
        primaryItems: [
          {
            id: 'dashboards',
            label: 'Dashboards',
            iconType: 'dashboardApp',
            href: '/dashboards',
          },
        ],
        overflowItems: [
          {
            id: 'maps',
            label: 'Maps',
            iconType: 'grid',
            href: '/maps',
          },
        ],
        footerItems: [],
      };

      render(<TestComponent items={moreLeafNav} />);

      await user.click(await screen.findByTestId(moreMenuId));
      flushPopoverTimers();

      const popover = screen.getByTestId(morePopoverId);

      await user.click(within(popover).getByTestId(secondaryItemId('maps')));

      expect(screen.getByRole('main')).toHaveFocus();
    });

    /**
     * GIVEN an external secondary item that is already active, so the click does not change nav state
     * AND it is in a collapsed-mode popover
     * WHEN I click it
     * THEN focus stays on the item
     * AND the popover stays open
     */
    it('should keep focus on an external popover item and leave the popover open', async () => {
      render(
        <TestComponent
          isCollapsed
          items={observabilityMock.navItems}
          initialActiveItemId="traces"
        />
      );

      await user.hover(screen.getByTestId(primaryItemId(appsItemId)));
      flushPopoverTimers();

      const popover = await screen.findByTestId(popoverId('Apps'));
      const tracesLink = within(popover).getByTestId(popoverItemId('traces'));

      await user.click(tracesLink);

      expect(tracesLink).toHaveFocus();
      expect(popover).toBeInTheDocument();
      expect(screen.getByRole('main')).not.toHaveFocus();
    });
  });

  describe('New items indicator', () => {
    /**
     * GIVEN a primary menu item is new
     * WHEN the navigation renders
     * THEN a new indicator should appear next to the menu item
     */
    it('should show a new indicator next to the new primary menu item', () => {
      render(<TestComponent items={observabilityMock.navItems} />);

      const alertsItem = screen.getByTestId(primaryItemId('alerts'));
      expect(alertsItem.querySelector('[data-euiicon-type="dot"]')).toBeInTheDocument();
    });

    /**
     * GIVEN a footer menu item is new
     * WHEN the navigation renders
     * THEN a new indicator should appear next to the menu item
     */
    it('should show a new indicator next to the new footer menu item', () => {
      render(<TestComponent items={observabilityMock.navItems} />);

      const whatsNewItem = screen.getByTestId(footerItemId('whats_new'));
      expect(
        whatsNewItem.parentElement?.querySelector('[data-euiicon-type="dot"]')
      ).toBeInTheDocument();
    });

    /**
     * GIVEN a secondary menu item is new
     * WHEN the navigation renders
     * THEN a new indicator should appear next to its primary parent item
     */
    it('should show a new indicator next to the new secondary menu item', async () => {
      render(<TestComponent items={securityMock.navItems} />);

      const alertsLink = screen.getByTestId(primaryItemId('alerts'));
      expect(alertsLink.querySelector('[data-euiicon-type="dot"]')).toBeInTheDocument();
    });

    /**
     * GIVEN a primary menu item is new
     * WHEN a user visits the item
     * AND navigates away from it
     * THEN the new indicator should disappear
     */
    it('should remove new indicator after visiting a new primary item and navigating away from it', async () => {
      render(<TestComponent items={elasticsearchMock.navItems} />);

      const webCrawlersItem = screen.getByTestId(primaryItemId('web_crawlers'));

      // Initially should have new indicator
      expect(webCrawlersItem.querySelector('[data-euiicon-type="dot"]')).toBeInTheDocument();

      // Click on the item
      await user.click(webCrawlersItem);

      // Navigate away from the item
      await user.click(screen.getByTestId(primaryItemId('dev_tools')));

      // New indicator should disappear
      expect(webCrawlersItem.querySelector('[data-euiicon-type="dot"]')).not.toBeInTheDocument();
    });

    /**
     * GIVEN two secondary menu items are new
     * WHEN a user visits both items
     * AND navigates away from them
     * THEN the new indicator should disappear
     */
    it('should remove new indicator after visiting two new secondary items and navigating away from them', async () => {
      render(<TestComponent items={elasticsearchMock.navItems} />);

      const performanceItem = screen.getByTestId(footerItemId('project-settings'));

      // Initially should have new indicator
      expect(
        performanceItem.parentElement?.querySelector('[data-euiicon-type="dot"]')
      ).toBeInTheDocument();

      // Click on the item to open side panel
      await user.click(performanceItem);

      // Click on the secondary new items
      const sidePanel = screen.getByTestId(sidePanelId);
      const performanceLink = within(sidePanel).getByTestId(sidePanelItemId('project-performance'));
      const integrationsLink = within(sidePanel).getByTestId(
        sidePanelItemId('project-integrations')
      );

      await user.click(performanceLink);
      await user.click(integrationsLink);

      // Navigate away from the items
      await user.click(within(sidePanel).getByTestId(sidePanelItemId('project-fleet')));

      // After clicking, new indicator should disappear
      expect(
        performanceItem.parentElement?.querySelector('[data-euiicon-type="dot"]')
      ).not.toBeInTheDocument();
    });
  });
});
