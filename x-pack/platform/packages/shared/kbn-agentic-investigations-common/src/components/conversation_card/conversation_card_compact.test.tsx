/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithKibanaRenderContext } from '@kbn/test-jest-helpers';
import type { Investigation } from '../../types';
import { ACTIONS_TRANSLATIONS } from '../actions/translations';
import { ConversationCardCompact } from './conversation_card_compact';

const investigation: Investigation = {
  id: 'inv-1',
  template_id: 'investigation',
  title: 'Compromised API key — billing-svc',
  createdAt: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString(),
  proposalDecidedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  worker_execution_ids: ['exec-1'],
  pendingProposalCount: 0,
  assignees: [],
  recommendedAction: 'closed',
  primaryActionLabel: 'Rotate the Stripe key',
  summary: 'A summary the compact row deliberately leaves out.',
  events: [],
};

const renderRow = (props: Partial<React.ComponentProps<typeof ConversationCardCompact>> = {}) => {
  const onClickCard = jest.fn();
  renderWithKibanaRenderContext(
    <ConversationCardCompact
      investigation={investigation}
      outcome="Approved by Maya Chen"
      onClickCard={onClickCard}
      onClickAction={jest.fn()}
      onCopyLink={jest.fn()}
      onOpenChat={jest.fn()}
      {...props}
    />
  );
  return { onClickCard };
};

describe('ConversationCardCompact', () => {
  it('puts the age, the title, the action and the outcome on one line', () => {
    renderRow();

    const row = screen.getByRole('button', { name: investigation.title });
    expect(row).toHaveTextContent('1 hour ago');
    expect(row).not.toHaveTextContent('4 hours ago');
    expect(row).toHaveTextContent(investigation.title);
    expect(row).toHaveTextContent('Rotate the Stripe key');
    expect(row).toHaveTextContent('Approved by Maya Chen');
  });

  it('leaves the summary out, which is what makes it compact', () => {
    renderRow();

    expect(screen.queryByText(investigation.summary!)).not.toBeInTheDocument();
  });

  it('offers no decision, since the row is already decided', () => {
    renderRow();

    fireEvent.click(screen.getByRole('button', { name: 'Open actions menu' }));

    // Only the read-only Copy link remains.
    expect(screen.getByText('Copy link')).toBeInTheDocument();
    expect(screen.queryByText('Close investigation')).not.toBeInTheDocument();
  });

  it('shows no age rather than the creation age when there is no decision time', () => {
    renderRow({ investigation: { ...investigation, proposalDecidedAt: undefined } });

    expect(screen.getByRole('button', { name: investigation.title })).not.toHaveTextContent(
      '4 hours ago'
    );
  });

  it('still opens the flyout on click', () => {
    const { onClickCard } = renderRow();

    fireEvent.click(screen.getByRole('button', { name: investigation.title }));

    expect(onClickCard).toHaveBeenCalledWith('inv-1');
  });

  it('opens the flyout from the keyboard', () => {
    const { onClickCard } = renderRow();

    fireEvent.keyDown(screen.getByRole('button', { name: investigation.title }), { key: 'Enter' });

    expect(onClickCard).toHaveBeenCalledWith('inv-1');
  });

  it('is inert and disables the chat control while the row is unavailable', () => {
    const { onClickCard } = renderRow({ canOpenInvestigationDetails: false });

    fireEvent.click(screen.getByText('Rotate the Stripe key'));

    expect(onClickCard).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Rotate the Stripe key' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open in chat' })).toBeDisabled();
    expect(
      screen.getByRole('button', {
        name: ACTIONS_TRANSLATIONS.tooltips.proposalsAgentBuilderPrivilegeRequired,
      })
    ).toBeDisabled();
  });

  it('leaves the keyboard to the nested controls, which the row would otherwise swallow', () => {
    const { onClickCard } = renderRow();

    fireEvent.keyDown(screen.getByRole('button', { name: 'Open in chat' }), { key: 'Enter' });

    expect(onClickCard).not.toHaveBeenCalled();
  });

  describe('renderRowActions', () => {
    const rowActions = (inv: Investigation) => <button type="button">{`Act on ${inv.id}`}</button>;

    it('renders the row actions the page supplies for this investigation', () => {
      renderRow({ renderRowActions: rowActions });

      expect(screen.getByRole('button', { name: 'Act on inv-1' })).toBeInTheDocument();
    });

    it('puts the row actions before the card\u2019s own action icons, in every layout', () => {
      renderRow({ renderRowActions: rowActions });

      const buttons = screen.getAllByRole('button');
      const rowAction = screen.getByRole('button', { name: 'Act on inv-1' });
      const chat = screen.getByRole('button', { name: 'Open in chat' });

      expect(buttons.indexOf(rowAction)).toBeLessThan(buttons.indexOf(chat));
    });

    it('adds no wrapper when the prop is absent', () => {
      renderRow();

      expect(screen.queryByTestId('conversationRowActions')).not.toBeInTheDocument();
    });

    it('does not open the row when a control in the row actions is clicked', () => {
      const { onClickCard } = renderRow({ renderRowActions: rowActions });

      fireEvent.click(screen.getByRole('button', { name: 'Act on inv-1' }));

      expect(onClickCard).not.toHaveBeenCalled();
    });

    it('keeps Enter and Space on a control in the row actions from reaching ancestors', () => {
      const onAncestorKeyDown = jest.fn();
      renderWithKibanaRenderContext(
        <div onKeyDown={onAncestorKeyDown}>
          <ConversationCardCompact
            investigation={investigation}
            onClickCard={jest.fn()}
            onClickAction={jest.fn()}
            onCopyLink={jest.fn()}
            onOpenChat={jest.fn()}
            renderRowActions={rowActions}
          />
        </div>
      );
      const control = screen.getByRole('button', { name: 'Act on inv-1' });

      fireEvent.keyDown(control, { key: 'Enter' });
      fireEvent.keyDown(control, { key: ' ' });

      expect(onAncestorKeyDown).not.toHaveBeenCalled();
    });

    it('lets a key pressed on the row itself reach ancestors, so the guard covers only the slot', () => {
      const onAncestorKeyDown = jest.fn();
      renderWithKibanaRenderContext(
        <div onKeyDown={onAncestorKeyDown}>
          <ConversationCardCompact
            investigation={investigation}
            onClickCard={jest.fn()}
            onClickAction={jest.fn()}
            onCopyLink={jest.fn()}
            onOpenChat={jest.fn()}
            renderRowActions={rowActions}
          />
        </div>
      );

      fireEvent.keyDown(screen.getByRole('button', { name: investigation.title }), {
        key: 'Enter',
      });

      expect(onAncestorKeyDown).toHaveBeenCalledTimes(1);
    });

    it('still opens the row from a click beside the row actions', () => {
      const { onClickCard } = renderRow({ renderRowActions: rowActions });

      fireEvent.click(screen.getByRole('button', { name: investigation.title }));

      expect(onClickCard).toHaveBeenCalledWith('inv-1');
    });
  });
});
