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
import { fireEvent, screen, within } from '@testing-library/react';
import { AlertRow } from './trail_alert_rows';
import { TrailAlertGroupCardContent } from './trail_alert_group_card';
import { TrailPinContext } from './trail_pin_context';
import type { TrailPinContextValue } from './trail_pin_context';
import { renderWithProviders } from './__fixtures__/render_with_providers';
import { alertRef, classificationNode } from './__fixtures__/trail_fixtures';

const alert = alertRef('alert-1', 'false_positive', { confidence: 0.9 });

const renderRow = (context: TrailPinContextValue | undefined, hasFixedHeight = false) =>
  renderWithProviders(
    <TrailPinContext.Provider value={context}>
      <AlertRow
        alert={alert}
        href="/app/security/alerts/alert-1"
        testSubjPrefix="trailAlertRow"
        hasFixedHeight={hasFixedHeight}
      />
    </TrailPinContext.Provider>
  );

const contextWith = (overrides: Partial<TrailPinContextValue> = {}): TrailPinContextValue => ({
  pin: jest.fn(),
  unpin: jest.fn(),
  ...overrides,
});

describe('AlertRow pin control', () => {
  it('links the alert id to the Alerts page in a new tab', () => {
    renderRow(undefined);

    const link = screen.getByTestId('trailAlertId');
    expect(link).toHaveAttribute('href', '/app/security/alerts/alert-1');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('has no pin button without a pin context', () => {
    renderRow(undefined);

    expect(screen.queryByTestId('trailAlertPin-alert-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('trailAlertId')).toBeInTheDocument();
  });

  it('offers to pin an alert that is not pinned, with a pressed state of false', () => {
    renderRow(contextWith());

    const button = screen.getByRole('button', { name: 'Pin alert alert-1' });
    expect(button).toBe(screen.getByTestId('trailAlertPin-alert-1'));
    expect(button).toHaveAttribute('aria-pressed', 'false');
  });

  it('keeps the name of the pin button when the alert is pinned: only the pressed state changes', () => {
    renderRow(contextWith({ pinnedAlertId: 'alert-1' }));

    const button = screen.getByRole('button', { name: 'Pin alert alert-1' });
    expect(button).toHaveAttribute('aria-label', 'Pin alert alert-1');
    expect(button).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the same accessible name across a pin and an unpin of the same row', () => {
    const { rerender } = renderRow(contextWith());
    const nameOf = () => screen.getByTestId('trailAlertPin-alert-1').getAttribute('aria-label');
    const before = nameOf();

    rerender(
      <TrailPinContext.Provider value={contextWith({ pinnedAlertId: 'alert-1' })}>
        <AlertRow
          alert={alert}
          href="/app/security/alerts/alert-1"
          testSubjPrefix="trailAlertRow"
        />
      </TrailPinContext.Provider>
    );

    expect(nameOf()).toBe(before);
  });

  it('offers to pin an alert when another alert is pinned', () => {
    renderRow(contextWith({ pinnedAlertId: 'alert-2' }));

    expect(screen.getByTestId('trailAlertPin-alert-1')).toHaveAttribute('aria-pressed', 'false');
  });

  it('pins the alert on click', () => {
    const context = contextWith();
    renderRow(context);

    fireEvent.click(screen.getByTestId('trailAlertPin-alert-1'));

    expect(context.pin).toHaveBeenCalledTimes(1);
    expect(context.pin).toHaveBeenCalledWith('alert-1');
    expect(context.unpin).not.toHaveBeenCalled();
  });

  it('unpins on click when the alert is the pinned one', () => {
    const context = contextWith({ pinnedAlertId: 'alert-1' });
    renderRow(context);

    fireEvent.click(screen.getByTestId('trailAlertPin-alert-1'));

    expect(context.unpin).toHaveBeenCalledTimes(1);
    expect(context.pin).not.toHaveBeenCalled();
  });

  it('is a control of its own beside the id link, not inside it', () => {
    renderRow(contextWith());

    const button = screen.getByTestId('trailAlertPin-alert-1');
    const link = screen.getByTestId('trailAlertId');
    expect(link.contains(button)).toBe(false);
    expect(button.contains(link)).toBe(false);
    expect(within(screen.getByTestId('trailAlertRow-alert-1')).getAllByRole('button')).toContain(
      button
    );
  });

  it('shows its tooltip on hover', async () => {
    renderRow(contextWith());

    fireEvent.mouseOver(screen.getByTestId('trailAlertPin-alert-1'));

    expect(await screen.findByText('Pin this alert to follow its path')).toBeInTheDocument();
  });

  it('does not bubble the click to the element around the row', () => {
    const onCardClick = jest.fn();
    const context = contextWith();
    renderWithProviders(
      <TrailPinContext.Provider value={context}>
        <div role="presentation" onClick={onCardClick}>
          <AlertRow alert={alert} testSubjPrefix="trailAlertRow" />
        </div>
      </TrailPinContext.Provider>
    );

    fireEvent.click(screen.getByTestId('trailAlertPin-alert-1'));

    expect(context.pin).toHaveBeenCalledTimes(1);
    expect(onCardClick).not.toHaveBeenCalled();
  });
});

describe('a group card with a pin control', () => {
  const renderCard = (context: TrailPinContextValue | undefined) =>
    renderWithProviders(
      <TrailPinContext.Provider value={context}>
        <TrailAlertGroupCardContent
          node={classificationNode([alertRef('alert-1'), alertRef('alert-2')])}
        />
      </TrailPinContext.Provider>
    );

  it('keeps the fixed row height whether or not the rows have a pin button', () => {
    const { unmount } = renderCard(undefined);
    expect(screen.getByTestId('trailAlertRow-alert-1')).toHaveStyleRule('height', '36px');
    unmount();

    renderCard(contextWith());
    expect(screen.getByTestId('trailAlertPin-alert-1')).toBeInTheDocument();
    expect(screen.getByTestId('trailAlertRow-alert-1')).toHaveStyleRule('height', '36px');
    expect(screen.getByTestId('trailAlertRow-alert-2')).toHaveStyleRule('height', '36px');
  });

  it('puts a pin button on every visible row', () => {
    renderCard(contextWith({ pinnedAlertId: 'alert-2' }));

    expect(screen.getByTestId('trailAlertPin-alert-1')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('trailAlertPin-alert-2')).toHaveAttribute('aria-pressed', 'true');
  });
});
