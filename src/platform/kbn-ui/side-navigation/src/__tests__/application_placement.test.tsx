/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';

import { TestComponent } from './test_component';
import { flushPopoverTimers } from './flush_popover_timers';
import { mockClientHeight } from './mock_client_height';
import { basicMock } from '../mocks/basic_navigation';
import { SecondaryNavigation } from '../components/secondary_navigation';

const appsItem = basicMock.navItems.primaryItems[2];
const tlsCertificatesItemId = 'tls_certificates';

const primaryItemId = (id: string) => `kbnChromeNav-primaryItem-${id}`;
const footerItemId = (id: string) => `kbnChromeNav-footerItem-${id}`;
const popoverId = (label: string) => `side-nav-popover-${label}`;
const sidePanelId = /\bkbnChromeNav-sidePanel\b/;
const secondaryNavigationItemId = (id: string) => `kbnChromeNav-secondaryNavigationItem-${id}`;

describe('Application secondary menu placement', () => {
  let user: ReturnType<typeof userEvent.setup>;

  beforeAll(() => {
    mockClientHeight(32);
  });

  beforeEach(() => {
    user = userEvent.setup({
      advanceTimers: jest.advanceTimersByTime,
      pointerEventsCheck: 0,
    });
  });

  it('does not render the side panel for the active item in expanded mode', () => {
    render(
      <TestComponent
        items={basicMock.navItems}
        initialActiveItemId={tlsCertificatesItemId}
        secondaryMenuPlacement="application"
      />
    );

    expect(screen.queryByTestId(sidePanelId)).not.toBeInTheDocument();
  });

  it('does not open the popover when hovering the active item', async () => {
    render(
      <TestComponent
        isCollapsed
        items={basicMock.navItems}
        initialActiveItemId={tlsCertificatesItemId}
        secondaryMenuPlacement="application"
      />
    );

    await user.hover(screen.getByTestId(primaryItemId(appsItem.id)));
    flushPopoverTimers();

    expect(screen.queryByTestId(popoverId(appsItem.label))).not.toBeInTheDocument();
  });

  it('still opens the popover when hovering an inactive item', async () => {
    render(
      <TestComponent
        isCollapsed
        items={basicMock.navItems}
        initialActiveItemId={tlsCertificatesItemId}
        secondaryMenuPlacement="application"
      />
    );

    await user.hover(screen.getByTestId(footerItemId('integrations')));
    flushPopoverTimers();

    expect(await screen.findByTestId(popoverId('Settings'))).toBeInTheDocument();
  });
});

describe('SecondaryNavigation', () => {
  it('renders the sections, marks the active item, and renders the header action', () => {
    render(
      <I18nProvider>
        <SecondaryNavigation
          variant="panel"
          item={appsItem}
          activeItemId={tlsCertificatesItemId}
          headerAction={<button type="button">Unpin</button>}
        />
      </I18nProvider>
    );

    expect(screen.getByRole('navigation', { name: 'Apps menu' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unpin' })).toBeInTheDocument();
    expect(screen.getByTestId(secondaryNavigationItemId(tlsCertificatesItemId))).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(screen.getByTestId(secondaryNavigationItemId('apps_overview'))).not.toHaveAttribute(
      'aria-current'
    );
  });

  it('calls onItemClick with the clicked item', async () => {
    const onItemClick = jest.fn();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    render(
      <I18nProvider>
        {/* jsdom does not implement link navigation */}
        <div onClickCapture={(e) => e.preventDefault()}>
          <SecondaryNavigation variant="popover" item={appsItem} onItemClick={onItemClick} />
        </div>
      </I18nProvider>
    );

    await user.click(screen.getByTestId(secondaryNavigationItemId(tlsCertificatesItemId)));

    expect(onItemClick).toHaveBeenCalledWith(
      expect.objectContaining({ id: tlsCertificatesItemId })
    );
  });
});
