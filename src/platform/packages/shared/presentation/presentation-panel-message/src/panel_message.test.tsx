/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EuiThemeProvider, useResizeObserver } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { PanelMessage } from './panel_message';
import type { PanelMessageProps } from './panel_message';

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  useResizeObserver: jest.fn(() => ({ width: 0, height: 0 })),
}));

const renderPanelMessage = (props: Partial<PanelMessageProps> = {}) =>
  render(
    <I18nProvider>
      <EuiThemeProvider>
        <PanelMessage
          severity="warning"
          title="Data view not found"
          body="Kibana couldn't find logs-*. Edit the panel to use another data view."
          {...props}
        />
      </EuiThemeProvider>
    </I18nProvider>
  );

describe('PanelMessage', () => {
  it('renders the title as a heading and the body, with no actions by default', () => {
    renderPanelMessage();

    expect(screen.getByRole('heading', { name: 'Data view not found' })).toBeInTheDocument();
    expect(screen.getByTestId('panelMessage-body').textContent).toBe(
      "Kibana couldn't find logs-*. Edit the panel to use another data view."
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it.each([
    ['error', 'error', 'danger', 'Error'],
    ['warning', 'warning', 'warning', 'Warning'],
    ['info', 'info', 'primary', 'Information'],
  ] as const)(
    'renders the %s severity with a labelled %s icon',
    (severity, iconType, iconColor, iconLabel) => {
      renderPanelMessage({ severity });

      expect(screen.getByTestId('panelMessage')).toHaveAttribute('data-severity', severity);
      const icon = screen.getByTestId('panelMessage-icon');
      expect(icon).toHaveAttribute('data-euiicon-type', iconType);
      expect(icon).toHaveAttribute('color', iconColor);
      // The EUI jest mock for EuiIcon renders its aria-label as text.
      expect(icon).toHaveTextContent(iconLabel);
    }
  );

  it('renders a custom icon instead of the severity icon', () => {
    renderPanelMessage({ severity: 'info', icon: <span data-test-subj="customIcon" /> });

    expect(screen.getByTestId('customIcon')).toBeInTheDocument();
    expect(screen.queryByTestId('panelMessage-icon')).not.toBeInTheDocument();
  });

  it('renders the primary action as a button and calls its handler', async () => {
    const onClick = jest.fn();
    renderPanelMessage({ primaryAction: { label: 'Edit visualization', onClick } });

    const button = screen.getByRole('button', { name: 'Edit visualization' });
    await userEvent.click(button);

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('renders secondary actions and View details as links at the end of the body', async () => {
    const onEditSettings = jest.fn();
    const onViewDetails = jest.fn();
    renderPanelMessage({
      secondaryActions: [
        { label: 'Edit settings', onClick: onEditSettings, 'data-test-subj': 'editSettingsLink' },
      ],
      onViewDetails,
    });

    expect(screen.getByTestId('panelMessage-body').textContent).toBe(
      "Kibana couldn't find logs-*. Edit the panel to use another data view. Edit settings View details"
    );

    await userEvent.click(screen.getByTestId('editSettingsLink'));
    await userEvent.click(screen.getByTestId('panelMessage-viewDetails'));

    expect(onEditSettings).toHaveBeenCalledTimes(1);
    expect(onViewDetails).toHaveBeenCalledTimes(1);
  });

  it('renders actions with an href as navigable links', () => {
    renderPanelMessage({
      primaryAction: { label: 'Create data view', onClick: jest.fn(), href: '/app/dataViews' },
      secondaryActions: [{ label: 'Edit settings', onClick: jest.fn(), href: '/app/settings' }],
    });

    expect(screen.getByRole('link', { name: 'Create data view' })).toHaveAttribute(
      'href',
      '/app/dataViews'
    );
    expect(screen.getByRole('link', { name: 'Edit settings' })).toHaveAttribute(
      'href',
      '/app/settings'
    );
  });

  // fireEvent returns false when a handler prevented the default action. The hrefs are hashes
  // because jsdom does not implement any other navigation.
  it('runs onClick instead of following the href on a plain click', () => {
    const navigate = jest.fn();
    renderPanelMessage({
      primaryAction: { label: 'Create data view', onClick: navigate, href: '#/dataViews' },
      secondaryActions: [{ label: 'Edit settings', onClick: navigate, href: '#/settings' }],
    });

    expect(fireEvent.click(screen.getByRole('link', { name: 'Create data view' }))).toBe(false);
    expect(fireEvent.click(screen.getByRole('link', { name: 'Edit settings' }))).toBe(false);
    expect(navigate).toHaveBeenCalledTimes(2);
  });

  it('leaves modified clicks to the browser so the href can open in a new tab', () => {
    const navigate = jest.fn();
    renderPanelMessage({
      primaryAction: { label: 'Create data view', onClick: navigate, href: '#/dataViews' },
      secondaryActions: [{ label: 'Edit settings', onClick: navigate, href: '#/settings' }],
    });

    const createDataView = screen.getByRole('link', { name: 'Create data view' });
    const editSettings = screen.getByRole('link', { name: 'Edit settings' });
    expect(fireEvent.click(createDataView, { metaKey: true })).toBe(true);
    expect(fireEvent.click(editSettings, { ctrlKey: true })).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('lets the browser follow an action that only has an href', () => {
    renderPanelMessage({ secondaryActions: [{ label: 'Learn more', href: '#/docs' }] });

    expect(fireEvent.click(screen.getByRole('link', { name: 'Learn more' }))).toBe(true);
  });

  it('keeps the formatting of a rich body when appending links', () => {
    renderPanelMessage({
      body: (
        <>
          Kibana could not find <strong>logs-*</strong>.
        </>
      ),
      onViewDetails: jest.fn(),
    });

    const body = screen.getByTestId('panelMessage-body');
    expect(body.textContent).toBe('Kibana could not find logs-*. View details');
    expect(within(body).getByText('logs-*').tagName).toBe('STRONG');
  });

  describe('when the panel is too short', () => {
    beforeEach(() => {
      (useResizeObserver as jest.Mock).mockReturnValue({ width: 300, height: 20 });
    });

    afterEach(() => {
      (useResizeObserver as jest.Mock).mockReturnValue({ width: 0, height: 0 });
    });

    it('collapses the message into the title with an icon tooltip', async () => {
      renderPanelMessage({ severity: 'error' });

      expect(screen.queryByRole('heading')).not.toBeInTheDocument();
      expect(screen.queryByTestId('panelMessage-body')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Data view not found' })).not.toBeInTheDocument();
      expect(screen.getByText('Data view not found')).toBeInTheDocument();

      await userEvent.hover(screen.getByTestId('panelMessage-narrowIcon'));

      expect(
        await screen.findByText(
          "Kibana couldn't find logs-*. Edit the panel to use another data view."
        )
      ).toBeInTheDocument();
    });
  });
});
