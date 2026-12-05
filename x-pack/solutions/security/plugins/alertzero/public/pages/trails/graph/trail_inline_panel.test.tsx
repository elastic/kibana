/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Make sure expect().toHaveStyleRule is using emotion's matchers
import { matchers as emotionMatchers } from '@emotion/jest';

expect.extend(emotionMatchers);

import React from 'react';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TrailInlinePanel } from './trail_inline_panel';
import { renderWithProviders } from './__fixtures__/render_with_providers';

const renderPanel = (props: Partial<React.ComponentProps<typeof TrailInlinePanel>> = {}) => {
  const onClose = jest.fn();
  renderWithProviders(
    <TrailInlinePanel title="Evidence" onClose={onClose} {...props}>
      <p data-test-subj="panelBodyText">The body</p>
    </TrailInlinePanel>
  );
  return { onClose };
};

describe('trail_inline_panel', () => {
  it('is a panel named by its title, with a heading, a separator under it and the body', () => {
    renderPanel();

    const panel = screen.getByRole('dialog', { name: 'Evidence' });
    expect(within(panel).getByRole('heading', { name: 'Evidence' })).toBeInTheDocument();
    expect(within(panel).getByRole('separator')).toBeInTheDocument();
    expect(within(panel).getByTestId('trailInlinePanelBody')).toContainElement(
      screen.getByTestId('panelBodyText')
    );
    // The heading, then the separator, then the body: the order of the Figma shell.
    expect(
      Array.from(panel.querySelectorAll('h2, hr, [data-test-subj="trailInlinePanelBody"]')).map(
        ({ tagName }) => tagName
      )
    ).toEqual(['H2', 'HR', 'DIV']);
  });

  it('closes with the button named Close', async () => {
    const { onClose } = renderPanel();

    await userEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes with Escape', async () => {
    const { onClose } = renderPanel();

    await userEvent.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not close with another key', async () => {
    const { onClose } = renderPanel();

    await userEvent.keyboard('a{Enter}');

    expect(onClose).not.toHaveBeenCalled();
  });

  it('takes the focus when it opens, so the keyboard continues inside it', () => {
    renderPanel();

    expect(screen.getByRole('dialog', { name: 'Evidence' })).toHaveFocus();
  });

  it('has a Read in Summary link only when it is given a way to switch', async () => {
    const onShowSummary = jest.fn();
    const { unmount } = renderWithProviders(
      <TrailInlinePanel title="Evidence" onClose={jest.fn()} onShowSummary={onShowSummary}>
        body
      </TrailInlinePanel>
    );

    await userEvent.click(screen.getByRole('button', { name: 'Read in Summary' }));
    expect(onShowSummary).toHaveBeenCalledTimes(1);
    unmount();

    renderPanel();
    expect(screen.queryByRole('button', { name: 'Read in Summary' })).not.toBeInTheDocument();
  });

  it('shows text from its children literally', () => {
    renderWithProviders(
      <TrailInlinePanel title="Evidence" onClose={jest.fn()}>
        {'<img src=x onerror=alert(1)> [click](https://evil.test)'}
      </TrailInlinePanel>
    );

    expect(screen.getByTestId('trailInlinePanelBody')).toHaveTextContent(
      '<img src=x onerror=alert(1)> [click](https://evil.test)'
    );
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  describe('its height', () => {
    it('is a column: the header and the footer keep their height and only the body scrolls', () => {
      renderPanel({ onShowSummary: jest.fn() });

      expect(screen.getByTestId('trailInlinePanel')).toHaveStyleRule('display', 'flex');
      expect(screen.getByTestId('trailInlinePanel')).toHaveStyleRule('flex-direction', 'column');
      const body = screen.getByTestId('trailInlinePanelBody');
      expect(body).toHaveStyleRule('flex', '1 1 auto');
      expect(body).toHaveStyleRule('min-height', '0');
      expect(body).toHaveStyleRule('overflow-y', 'auto');
      expect(screen.getByTestId('trailInlinePanelHeader')).toHaveStyleRule('flex-shrink', '0');
      expect(screen.getByTestId('trailInlinePanelFooter')).toHaveStyleRule('flex-shrink', '0');
    });

    it('does not cap its body by the viewport: the canvas around it sets the height', () => {
      renderPanel();

      expect(screen.getByTestId('trailInlinePanelBody')).not.toHaveStyleRule('max-height', /vh/);
    });
  });
});
