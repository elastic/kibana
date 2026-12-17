/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppMenuPopover } from './app_menu_popover';

describe('AppMenuPopover', () => {
  const defaultItems = [
    { id: 'item1', label: 'Item 1', run: jest.fn(), order: 1 },
    { id: 'item2', label: 'Item 2', run: jest.fn(), order: 2 },
  ];

  const defaultAnchorElement = <button data-test-subj="anchor-button">Anchor</button>;

  const defaultProps = {
    items: defaultItems,
    anchorElement: defaultAnchorElement,
    isOpen: false,
    onClose: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should render the popover with anchor element', () => {
    render(<AppMenuPopover {...defaultProps} />);

    expect(screen.getByTestId('anchor-button')).toBeInTheDocument();
  });

  it('should render anchor element even with empty items', () => {
    render(<AppMenuPopover {...defaultProps} items={[]} />);

    expect(screen.getByTestId('anchor-button')).toBeInTheDocument();
  });

  it('should render menu items when popover is open', async () => {
    render(<AppMenuPopover {...defaultProps} isOpen={true} />);

    await waitFor(() => {
      expect(screen.getByText('Item 1')).toBeInTheDocument();
      expect(screen.getByText('Item 2')).toBeInTheDocument();
    });
  });

  it('should not render menu items when popover is closed', () => {
    render(<AppMenuPopover {...defaultProps} isOpen={false} />);

    expect(screen.queryByText('Item 1')).not.toBeInTheDocument();
    expect(screen.queryByText('Item 2')).not.toBeInTheDocument();
  });

  it('should wrap anchor in tooltip when tooltipContent is provided', () => {
    render(<AppMenuPopover {...defaultProps} tooltipContent="Tooltip content" />);

    const anchorButton = screen.getByTestId('anchor-button');
    expect(anchorButton.closest('.euiToolTipAnchor')).toBeInTheDocument();
  });

  it('should wrap anchor in tooltip when tooltipTitle is provided', () => {
    render(<AppMenuPopover {...defaultProps} tooltipTitle="Tooltip title" />);

    const anchorButton = screen.getByTestId('anchor-button');
    expect(anchorButton.closest('.euiToolTipAnchor')).toBeInTheDocument();
  });

  it('should wrap anchor in tooltip when both tooltipContent and tooltipTitle are provided', () => {
    render(
      <AppMenuPopover
        {...defaultProps}
        tooltipContent="Tooltip content"
        tooltipTitle="Tooltip title"
      />
    );

    const anchorButton = screen.getByTestId('anchor-button');
    expect(anchorButton.closest('.euiToolTipAnchor')).toBeInTheDocument();
  });

  it('should not wrap anchor in tooltip when neither tooltipContent nor tooltipTitle is provided', () => {
    render(<AppMenuPopover {...defaultProps} />);

    const anchorButton = screen.getByTestId('anchor-button');
    expect(anchorButton.closest('.euiToolTipAnchor')).not.toBeInTheDocument();
  });

  it('should apply popoverWidth to the context menu', async () => {
    const { baseElement } = render(
      <AppMenuPopover {...defaultProps} isOpen={true} popoverWidth={300} />
    );

    await waitFor(() => {
      const contextMenu = baseElement.querySelector('.euiContextMenu');
      expect(contextMenu).toHaveStyle({ width: '300px' });
    });
  });

  it('should render item descriptions when provided', async () => {
    render(
      <AppMenuPopover
        {...defaultProps}
        isOpen={true}
        items={[
          {
            id: 'item1',
            label: 'Item 1',
            run: jest.fn(),
            order: 1,
            testId: 'described-item',
            description: 'Supporting text',
          },
        ]}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Item 1')).toBeInTheDocument();
      expect(screen.getByTestId('described-item-description')).toBeInTheDocument();
    });
  });

  it('should render item descriptions on disabled items', async () => {
    render(
      <AppMenuPopover
        {...defaultProps}
        isOpen={true}
        items={[
          {
            id: 'item1',
            label: 'Item 1',
            run: jest.fn(),
            order: 1,
            testId: 'disabled-described-item',
            description: 'Unavailable right now',
            disableButton: true,
          },
        ]}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Item 1')).toBeInTheDocument();
      expect(screen.getByTestId('disabled-described-item-description')).toBeInTheDocument();
    });
  });

  it('filters a searchable list and keeps pinned items', async () => {
    render(
      <AppMenuPopover
        {...defaultProps}
        isOpen={true}
        searchable
        searchPlaceholder="Search views"
        items={[
          { id: 'alpha', label: 'Alpha', description: 'Production', run: jest.fn(), order: 1 },
          { id: 'beta', label: 'Beta', run: jest.fn(), order: 2 },
          { id: 'manage', label: 'Manage saved views', pinned: true, run: jest.fn(), order: 3 },
        ]}
      />
    );

    expect(await screen.findByPlaceholderText('Search views')).toBeInTheDocument();
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
    expect(screen.getByText('Manage saved views')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Search views'), {
      target: { value: 'prod' },
    });

    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.queryByText('Beta')).not.toBeInTheDocument();
    expect(screen.getByText('Manage saved views')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Search views'), {
      target: { value: 'missing' },
    });

    expect(screen.getByText('No matching items')).toBeInTheDocument();
    expect(screen.getByText('Manage saved views')).toBeInTheDocument();
  });
});
