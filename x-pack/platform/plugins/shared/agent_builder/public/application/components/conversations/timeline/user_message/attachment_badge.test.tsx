/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EuiProvider } from '@elastic/eui';
import { AttachmentBadge } from './attachment_badge';

const styles = { hollowBadge: css``, attachmentBadgeInner: css`` };

const mockLabelWidths = ({
  scrollWidth,
  clientWidth,
}: {
  scrollWidth: number;
  clientWidth: number;
}) => {
  jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(scrollWidth);
  jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(clientWidth);
};

const renderBadge = (name: string, iconType: 'image' | 'document' = 'image') =>
  render(
    <EuiProvider>
      <AttachmentBadge name={name} iconType={iconType} styles={styles} />
    </EuiProvider>
  );

describe('AttachmentBadge', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows the tooltip with the full name when the label is truncated', async () => {
    mockLabelWidths({ scrollWidth: 200, clientWidth: 100 });
    renderBadge('a-very-long-screenshot-name.png');

    await userEvent.hover(screen.getByText('a-very-long-screenshot-name.png').parentElement!);

    expect(await screen.findByRole('tooltip')).toHaveTextContent('a-very-long-screenshot-name.png');
  });

  it('has no native title next to the tooltip', () => {
    renderBadge('a-very-long-screenshot-name.png');

    expect(
      screen.getByText('a-very-long-screenshot-name.png').closest('.euiBadge')
    ).not.toHaveAttribute('title');
  });

  it('does not show a tooltip when the label fits', async () => {
    mockLabelWidths({ scrollWidth: 100, clientWidth: 100 });
    renderBadge('photo.png');

    const badge = screen.getByText('photo.png').parentElement!;
    fireEvent.mouseEnter(badge);
    fireEvent.mouseOver(badge);

    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
  });

  it('shows the tooltip when a truncated badge gets keyboard focus', async () => {
    mockLabelWidths({ scrollWidth: 200, clientWidth: 100 });
    renderBadge('a-very-long-screenshot-name.png');

    // EUI opens the tooltip on focus only for a focused element, so use a real focus.
    act(() =>
      screen.getByText('a-very-long-screenshot-name.png').closest<HTMLElement>('.euiBadge')!.focus()
    );

    expect(await screen.findByRole('tooltip')).toHaveTextContent('a-very-long-screenshot-name.png');
  });

  it('shows the tooltip for a truncated file name too', async () => {
    mockLabelWidths({ scrollWidth: 200, clientWidth: 100 });
    renderBadge('a-very-long-quarterly-report.pdf', 'document');

    await userEvent.hover(screen.getByText('a-very-long-quarterly-report.pdf').parentElement!);

    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'a-very-long-quarterly-report.pdf'
    );
  });
});
