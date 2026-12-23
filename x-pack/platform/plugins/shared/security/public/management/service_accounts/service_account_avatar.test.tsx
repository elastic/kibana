/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import React from 'react';

import { ServiceAccountAvatar } from './service_account_avatar';

const renderAvatar = (account: React.ComponentProps<typeof ServiceAccountAvatar>['account']) =>
  render(
    <EuiProvider>
      <ServiceAccountAvatar account={account} />
    </EuiProvider>
  );

const getBackground = (container: HTMLElement) =>
  window.getComputedStyle(container.querySelector('[role="img"]')!).backgroundColor;

describe('ServiceAccountAvatar', () => {
  it('shows the initials and color of the account', () => {
    renderAvatar({ name: 'Night Operator', initials: 'AZ', color: '#1a2b3c' });

    const avatar = screen.getByText('AZ').closest('[role="img"]');
    expect(avatar).toHaveStyle({ backgroundColor: '#1a2b3c' });
    expect(screen.queryByText('NO')).not.toBeInTheDocument();
  });

  it('shows an emoji as initials', () => {
    renderAvatar({ name: 'Night Operator', initials: '🙂' });

    expect(screen.getByText('🙂')).toBeInTheDocument();
  });

  it('derives the initials from the name when the account has none', () => {
    renderAvatar({ name: 'Night Operator' });

    expect(screen.getByText('NO')).toBeInTheDocument();
  });

  it('derives the color from the name when the account has none, as a user does', () => {
    const { container } = renderAvatar({ name: 'Night Operator' });
    const derived = getBackground(container);

    expect(derived).not.toBe('');
    expect(derived).not.toBe('rgb(26, 43, 60)');
    // The same name always gets the same color.
    expect(getBackground(renderAvatar({ name: 'Night Operator' }).container)).toBe(derived);
  });

  it('draws the default color for a stored color that is not a valid color', () => {
    const derived = getBackground(renderAvatar({ name: 'Night Operator' }).container);
    const { container } = renderAvatar({ name: 'Night Operator', color: 'not-a-color' });

    expect(getBackground(container)).toBe(derived);
    expect(screen.getAllByText('NO')).toHaveLength(2);
  });

  it('is hidden from assistive technology, since the name is always shown beside it', () => {
    const { container } = renderAvatar({ name: 'Night Operator', initials: 'AZ' });

    expect(container.querySelector('[role="img"]')).toHaveAttribute('aria-hidden', 'true');
  });
});
