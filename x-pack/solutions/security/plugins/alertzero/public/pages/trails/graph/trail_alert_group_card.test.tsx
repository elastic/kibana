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
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { TrailAlertRef, TrailNode } from '@kbn/alertzero-common';
import { TrailAlertGroupCardContent } from './trail_alert_group_card';
import { TrailPinContext } from './trail_pin_context';
import { renderWithProviders } from './__fixtures__/render_with_providers';
import { alertRef, classificationNode, decisionNode } from './__fixtures__/trail_fixtures';

const alerts = (count: number, overrides: Partial<TrailAlertRef> = {}): TrailAlertRef[] =>
  Array.from({ length: count }, (_, index) =>
    alertRef(`alert-${index + 1}`, 'false_positive', { confidence: 0.9, ...overrides })
  );

const renderCard = (node: TrailNode) =>
  renderWithProviders(<TrailAlertGroupCardContent node={node} />);

describe('trail_alert_group_card', () => {
  it('shows the alert count', () => {
    renderCard(classificationNode(alerts(3)));

    expect(screen.getByTestId('trailGroupCount')).toHaveTextContent('3 alerts');
  });

  it('announces the confidence of an alert row as text, not as the label of a plain element', () => {
    const { container } = renderCard(classificationNode(alerts(1)));

    const confidence = within(screen.getByTestId('trailAlertRow-alert-1')).getByTestId(
      'trailAlertConfidence'
    );
    // The number is visual only; the sentence is read by a screen reader.
    expect(within(confidence).getByText('0.9')).toHaveAttribute('aria-hidden', 'true');
    expect(within(confidence).getByText('Confidence 0.9')).toBeInTheDocument();
    expect(container.querySelector('[aria-label^="Confidence"]')).toBeNull();
  });

  it('expands to list alerts and highlights the focus alert', () => {
    const refs = alerts(3);
    refs[1] = { ...refs[1], isFocus: true };
    renderCard(classificationNode(refs));

    expect(screen.getAllByTestId(/^trailAlertRow-/)).toHaveLength(3);
    expect(screen.getByTestId('trailAlertRow-alert-2')).toHaveAttribute('data-focus', 'true');
    expect(screen.getByTestId('trailAlertRow-alert-1')).toHaveAttribute('data-focus', 'false');
    expect(screen.getAllByTestId(/^trailAlertRow-/)[0]).toHaveAttribute(
      'data-test-subj',
      'trailAlertRow-alert-2'
    );
  });

  it('gives each alert row of the card the height the layout reserves, and lets the popover rows grow', async () => {
    renderCard(classificationNode(alerts(8)));

    expect(screen.getByTestId('trailAlertRow-alert-1')).toHaveStyleRule('height', '36px');
    fireEvent.click(screen.getByTestId('trailGroupShowAll'));
    const popover = await screen.findByTestId('trailGroupAllAlerts');
    expect(within(popover).getByTestId('trailAlertPopoverRow-alert-1')).not.toHaveStyleRule(
      'height',
      expect.anything()
    );
  });

  it('keeps the count in the header subtitle and the decision text in the body', () => {
    renderCard(decisionNode('k', alerts(2), { mode: 'mint' }));

    expect(screen.getByTestId('trailNodeHeader')).toContainElement(
      screen.getByTestId('trailGroupCount')
    );
    expect(screen.getByTestId('trailGroupBody')).toContainElement(
      screen.getByTestId('trailGroupText')
    );
    expect(screen.getByTestId('trailGroupText')).toHaveTextContent(
      'A new proposal is opened for this group.'
    );
  });

  it('a below_floor decision card states the confidence and the floor', () => {
    renderCard(
      decisionNode('k', alerts(1), {
        outcome: 'below_floor',
        confidenceMin: 0.57,
        confidenceFloor: 0.85,
      })
    );

    const text = screen.getByTestId('trailNode-triage_decision').textContent;
    expect(text).toContain('0.57');
    expect(text).toContain('0.85');
  });

  it('the below-floor decision card shows no numbers when the floor is undefined', () => {
    renderCard(decisionNode('k', alerts(1), { outcome: 'below_floor', confidenceMin: 0.57 }));

    const decisionText = screen.getByTestId('trailGroupText').textContent;
    expect(decisionText).toBe('Not proposed: below the confidence floor.');
    expect(decisionText).not.toMatch(/\d/);
  });

  it('the below-floor decision card shows no numbers when the confidence is undefined', () => {
    renderCard(decisionNode('k', alerts(1), { outcome: 'below_floor', confidenceFloor: 0.85 }));

    expect(screen.getByTestId('trailGroupText').textContent).not.toMatch(/\d/);
  });

  it('lists at most the group size and never more than the alerts it was given', () => {
    const { unmount } = renderCard(
      classificationNode(alerts(2), {
        details: { verdict: 'false_positive', alertCount: 2, alerts: alerts(4) },
      })
    );
    expect(screen.getAllByTestId(/^trailAlertRow-/)).toHaveLength(2);
    unmount();

    renderCard(
      classificationNode(alerts(1), {
        details: { verdict: 'false_positive', alertCount: 9, alerts: alerts(3) },
      })
    );
    expect(screen.getAllByTestId(/^trailAlertRow-/)).toHaveLength(3);
  });

  it('lists at most five rows inline', () => {
    renderCard(classificationNode(alerts(12)));

    expect(screen.getAllByTestId(/^trailAlertRow-/)).toHaveLength(5);
    expect(screen.getByTestId('trailGroupShowAll')).toHaveTextContent('Show all 12 alerts');
  });

  it('does not offer Show all when every alert is listed', () => {
    renderCard(classificationNode(alerts(5)));

    expect(screen.queryByTestId('trailGroupShowAll')).not.toBeInTheDocument();
  });

  it('the group card lists the focus alert first even when it is not among the first five', () => {
    const refs = alerts(8);
    refs[7] = { ...refs[7], isFocus: true };
    renderCard(classificationNode(refs));

    const rows = screen.getAllByTestId(/^trailAlertRow-/);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toHaveAttribute('data-test-subj', 'trailAlertRow-alert-8');
    expect(rows[0]).toHaveAttribute('data-focus', 'true');
    expect(rows.map((row) => row.getAttribute('data-test-subj'))).toEqual([
      'trailAlertRow-alert-8',
      'trailAlertRow-alert-1',
      'trailAlertRow-alert-2',
      'trailAlertRow-alert-3',
      'trailAlertRow-alert-4',
    ]);
  });

  it('Show all opens a popover with every alert', async () => {
    const refs = alerts(8).map((ref, index) =>
      index === 6 ? { ...ref, rationale: 'Matches the nightly backup job' } : ref
    );
    renderCard(classificationNode(refs));

    fireEvent.click(screen.getByTestId('trailGroupShowAll'));

    const popover = await screen.findByTestId('trailGroupAllAlerts');
    expect(within(popover).getAllByTestId(/^trailAlertPopoverRow-/)).toHaveLength(8);
    expect(within(popover).getByText('Matches the nightly backup job')).toBeInTheDocument();
    // The card keeps its five rows: the popover does not change what the card lists.
    expect(screen.getAllByTestId(/^trailAlertRow-/)).toHaveLength(5);
    await waitFor(() => expect(popover).toBeVisible());
  });

  it('shortens a long alert id and shows the full id in a tooltip', async () => {
    const id = '0123456789abcdef0123456789abcdef';
    renderCard(classificationNode([alertRef(id)]));

    const row = screen.getByTestId(`trailAlertRow-${id}`);
    expect(row).toHaveTextContent('01234567…');
    expect(row).not.toHaveTextContent(id);

    fireEvent.mouseOver(within(row).getByTestId('trailAlertId'));
    expect(await screen.findByText(`Alert ${id}`)).toBeInTheDocument();
  });

  it('links each alert and the group to the Alerts page', () => {
    renderCard(classificationNode(alerts(2)));

    const rowLink = within(screen.getByTestId('trailAlertRow-alert-1')).getByRole('link');
    expect(rowLink.getAttribute('href')).toContain('/app/securitySolutionUI/alerts?filters=');
    expect(screen.getByTestId('trailGroupViewAlerts').getAttribute('href')).toContain(
      '/app/securitySolutionUI/alerts?filters='
    );
  });

  it('renders an unknown decision outcome and verdict as raw values', () => {
    renderCard({
      ...decisionNode('k', alerts(1)),
      details: {
        outcome: 'novel' as never,
        alertCount: 1,
        alerts: [alertRef('a', 'odd' as never)],
        groupId: 'k',
      },
    });

    expect(screen.getByTestId('trailNodeTitle')).toHaveTextContent('novel');
    expect(screen.getByTestId('trailAlertRow-a')).toHaveTextContent('odd');
  });

  describe('the pin mark', () => {
    const renderPinned = (node: TrailNode, pinnedAlertId: string | undefined) =>
      renderWithProviders(
        <TrailPinContext.Provider value={{ pinnedAlertId, pin: jest.fn(), unpin: jest.fn() }}>
          <TrailAlertGroupCardContent node={node} />
        </TrailPinContext.Provider>
      );

    it('marks the header of a card that holds only the pinned alert', () => {
      renderPinned(classificationNode(alerts(1)), 'alert-1');

      const mark = screen.getByTestId('trailNodePinMark');
      expect(screen.getByTestId('trailNodeHeader')).toContainElement(mark);
      expect(mark).toHaveAttribute('aria-label', 'Pinned alert');
    });

    it('marks a decision card the same way', () => {
      renderPinned(decisionNode('k', alerts(1), { mode: 'mint' }), 'alert-1');

      expect(screen.getByTestId('trailNodePinMark')).toBeInTheDocument();
    });

    it('does not mark a card that lists the pinned alert with others', () => {
      renderPinned(classificationNode(alerts(2)), 'alert-1');

      expect(screen.queryByTestId('trailNodePinMark')).not.toBeInTheDocument();
    });

    it('does not mark a card of another alert, or any card without a pin', () => {
      renderPinned(classificationNode(alerts(1)), 'alert-2');
      expect(screen.queryByTestId('trailNodePinMark')).not.toBeInTheDocument();
    });

    it('does not mark a card without a pin or without a pin context', () => {
      const { unmount } = renderPinned(classificationNode(alerts(1)), undefined);
      expect(screen.queryByTestId('trailNodePinMark')).not.toBeInTheDocument();
      unmount();

      renderCard(classificationNode(alerts(1)));
      expect(screen.queryByTestId('trailNodePinMark')).not.toBeInTheDocument();
    });
  });
});
