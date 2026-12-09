/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppBadge } from './app_badge';
import { APP_HEADER_TEST_SUBJECTS } from './test_subjects';

describe('AppBadge', () => {
  it('does not put a static text badge in the tab order', () => {
    render(<AppBadge badge={{ label: 'Beta' }} />);

    const badge = screen.getByTestId(APP_HEADER_TEST_SUBJECTS.badge);
    expect(badge).not.toHaveAttribute('tabindex');
    expect(screen.queryByRole('button', { name: 'Beta' })).not.toBeInTheDocument();
  });

  it('makes a tooltip-only badge keyboard focusable in addition to existing interactive badges', () => {
    render(
      <AppBadge
        badge={{
          label: 'System watch',
          tooltip: 'You cannot deactivate or delete a system watch.',
        }}
      />
    );

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.badge)).toHaveAttribute('tabindex', '0');
  });

  it('keeps a clickable badge as a button that still fires onClick, including with a tooltip', () => {
    const onClick = jest.fn();
    render(
      <AppBadge
        badge={{
          label: 'Tech Preview',
          tooltip: 'This feature is in tech preview.',
          onClick,
          onClickAriaLabel: 'Learn more',
        }}
      />
    );

    const badge = screen.getByRole('button', { name: 'Learn more' });
    expect(badge).toBeInTheDocument();
    fireEvent.click(badge);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('keeps a menu badge as a button that still opens its menu', async () => {
    const onItemClick = jest.fn();
    render(
      <AppBadge
        badge={{
          label: 'Managed',
          tooltip: 'Managed by Elastic.',
          items: [{ name: 'View details', onClick: onItemClick }],
        }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Click Managed badge' }));
    fireEvent.click(await screen.findByText('View details'));
    await waitFor(() => expect(onItemClick).toHaveBeenCalledTimes(1));
  });

  it('closes the menu and calls onClick when a leaf item is clicked', async () => {
    const onItemClick = jest.fn();
    render(
      <AppBadge badge={{ label: 'Enabled', items: [{ name: 'Disable', onClick: onItemClick }] }} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Click Enabled badge' }));
    fireEvent.click(await screen.findByText('Disable'));

    expect(onItemClick).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText('Disable')).not.toBeInTheDocument());
  });

  it('keeps the menu open and shows the child panel when an item with child items is clicked', async () => {
    const onParentClick = jest.fn();
    render(
      <AppBadge
        badge={{
          label: 'Managed',
          items: [{ name: 'More', onClick: onParentClick, items: [{ name: 'Child action' }] }],
        }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Click Managed badge' }));
    fireEvent.click(await screen.findByText('More'));

    expect(await screen.findByText('Child action')).toBeInTheDocument();
    expect(onParentClick).toHaveBeenCalledTimes(1);
  });

  it('keeps the menu open and does not call onClick when a disabled item is clicked', async () => {
    const onItemClick = jest.fn();
    render(
      <AppBadge
        badge={{
          label: 'Enabled',
          items: [{ name: 'Disable', onClick: onItemClick, disabled: true }],
        }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Click Enabled badge' }));
    fireEvent.click(await screen.findByText('Disable'));

    expect(onItemClick).not.toHaveBeenCalled();
    expect(screen.getByText('Disable')).toBeInTheDocument();
  });

  it('renders a leaf item without onClick as inert text and keeps the menu open when clicked', async () => {
    render(<AppBadge badge={{ label: 'Managed', items: [{ name: 'Read only' }] }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Click Managed badge' }));
    const item = await screen.findByText('Read only');
    expect(item.closest('button')).toBeNull();
    fireEvent.click(item);

    expect(screen.getByText('Read only')).toBeInTheDocument();
  });

  describe('when isLoading is true', () => {
    it('shows a loading spinner and ignores clicks on a menu badge without disabling focus', () => {
      render(
        <AppBadge
          badge={{
            label: 'Enabled',
            isLoading: true,
            items: [{ name: 'Disable', onClick: jest.fn() }],
          }}
        />
      );

      const badge = screen.getByRole('button', { name: 'Click Enabled badge' });
      expect(badge).not.toBeDisabled();
      expect(badge).toHaveAttribute('aria-disabled', 'true');
      expect(badge).toHaveAttribute('aria-busy', 'true');
      expect(badge.querySelector('[data-euiicon-type="BadgeLoadingSpinner"]')).toBeInTheDocument();

      fireEvent.click(badge);
      expect(screen.queryByText('Disable')).not.toBeInTheDocument();
    });

    it('does not call onClick on a clickable badge while loading', () => {
      const onClick = jest.fn();
      render(
        <AppBadge
          badge={{
            label: 'Syncing',
            isLoading: true,
            onClick,
            onClickAriaLabel: 'Sync now',
          }}
        />
      );

      const badge = screen.getByRole('button', { name: 'Sync now' });
      expect(badge).not.toBeDisabled();
      expect(badge).toHaveAttribute('aria-disabled', 'true');
      fireEvent.click(badge);
      expect(onClick).not.toHaveBeenCalled();
    });
  });
});
