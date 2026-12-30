/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { IBasePath } from '@kbn/core-http-browser';
import type { ApprovalProposal } from '@kbn/proposals-ui';
import { ProposedActionButton, type ProposedActionButtonProps } from './proposed_action_button';

const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <I18nProvider>
    <EuiProvider>{children}</EuiProvider>
  </I18nProvider>
);

const mockProposal: ApprovalProposal = {
  title: 'Isolate cfo-mbp-14 — host isolation',
  comment: 'Isolate the host to cut off the replayed session.',
  impact: 'critical',
  status: 'pending',
  category: 'Response action',
  action: {
    name: 'Isolate cfo-mbp-14 — host isolation',
    reversible: false,
    approvalPolicy: 'always-gate',
  },
};

const baseProps: ProposedActionButtonProps = {
  proposal: mockProposal,
  onConfirm: jest.fn().mockResolvedValue(undefined),
  onDismiss: jest.fn().mockResolvedValue(undefined),
  'data-test-subj': 'proposedAction',
};

const renderButton = (props: Partial<ProposedActionButtonProps> = {}) =>
  render(<ProposedActionButton {...baseProps} {...props} />, { wrapper });

describe('ProposedActionButton', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the proposal title, the needs-review badge, and the category/reversibility caption', () => {
    renderButton();
    expect(screen.getByText('Isolate cfo-mbp-14 — host isolation')).toBeInTheDocument();
    expect(screen.getByText('Needs review')).toBeInTheDocument();
    expect(screen.getByTestId('proposedAction')).toHaveTextContent(
      'Response action • Irreversible'
    );
  });

  it('shows "No action type" on the card and in the modal for an untyped Nightshift proposal', () => {
    renderButton({
      proposal: {
        ...mockProposal,
        origin: 'nightshift',
        category: undefined,
        action: undefined,
        expiresAt: '2999-01-05T17:00:00.000Z',
      },
    });

    expect(screen.getByText('No action type')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('proposedAction'));

    expect(
      within(screen.getByRole('dialog')).getByText(/^No action type • Expires on /)
    ).toBeInTheDocument();
  });

  it('shows "Irreversible" in the danger color', () => {
    renderButton();
    expect(screen.getByText('Irreversible').className).toMatch(/danger/i);
  });

  it('names the row with its own title and status, not a fixed string every row shares', () => {
    renderButton();
    expect(
      screen.getByRole('button', {
        name: 'Review proposed action: Isolate cfo-mbp-14 — host isolation, Needs review',
      })
    ).toBeInTheDocument();
  });

  it('renders as a list item holding a native button, for a ProposedActionsList', () => {
    renderButton();

    const row = screen.getByTestId('proposedAction');
    expect(row.tagName).toBe('BUTTON');
    expect(row.closest('li')).not.toBeNull();
  });

  it('shows no tooltip while the title fits on one line', () => {
    renderButton();

    fireEvent.mouseOver(screen.getByTestId('proposedAction'));

    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  describe('a title too long for the row', () => {
    const scrollWidth = jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get');
    const clientWidth = jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get');

    beforeEach(() => {
      // jsdom lays nothing out, so stand in for a title wider than the space it has.
      scrollWidth.mockReturnValue(400);
      clientWidth.mockReturnValue(200);
    });

    afterAll(() => {
      scrollWidth.mockRestore();
      clientWidth.mockRestore();
    });

    it('offers the full title in a tooltip', async () => {
      renderButton();

      fireEvent.mouseOver(screen.getByTestId('proposedAction'));

      await waitFor(() =>
        expect(screen.getByRole('tooltip')).toHaveTextContent('Isolate cfo-mbp-14 — host isolation')
      );
    });

    it('adds a reason that is cut off too under the title in the same tooltip', async () => {
      renderButton({
        proposal: { ...mockProposal, status: 'expired', rationale: 'The rule was deleted.' },
      });

      fireEvent.mouseOver(screen.getByTestId('proposedAction'));

      await waitFor(() =>
        expect(screen.getByRole('tooltip')).toHaveTextContent(
          'Isolate cfo-mbp-14 — host isolationThe rule was deleted.'
        )
      );
    });

    it('anchors that tooltip on the focusable button, so keyboard focus reveals it too', () => {
      renderButton();

      // EuiToolTip opens on its anchor's focus (jsdom cannot satisfy its :focus-visible check, so
      // the hover case above proves it opens; this proves the anchor is the button, not a span
      // inside it that focus never reaches).
      const row = screen.getByTestId('proposedAction');
      expect(row.parentElement).toHaveClass('euiToolTipAnchor');
    });
  });

  it('opens the approval modal on click, matching the one the card recommended-action opens', () => {
    renderButton();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('proposedAction'));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Needs review')).toBeInTheDocument();
    expect(
      screen.getAllByText('Isolate cfo-mbp-14 — host isolation').length
    ).toBeGreaterThanOrEqual(2);
  });

  it('hands the base path to the modal, so in-app links in the comment survive server.basePath', () => {
    const basePath = {
      serverBasePath: '/kbn',
      prepend: (path: string) => `/kbn${path}`,
    } as unknown as IBasePath;
    renderButton({
      basePath,
      proposal: {
        ...mockProposal,
        comment: '**Rule:** [Noisy rule](/s/default/app/security/rules/id/abc)',
      },
    });
    fireEvent.click(screen.getByTestId('proposedAction'));

    expect(
      within(screen.getByRole('dialog')).getByRole('link', { name: /Noisy rule/ })
    ).toHaveAttribute('href', '/kbn/app/security/rules/id/abc');
  });

  it('commits the approval by calling onConfirm from the modal', () => {
    renderButton();
    fireEvent.click(screen.getByTestId('proposedAction'));

    fireEvent.click(screen.getByTestId('proposedAction-modal-confirm'));

    expect(baseProps.onConfirm).toHaveBeenCalledTimes(1);
  });

  it('shows Applying on the row and in the modal when isSubmitting is set, hiding the actions', () => {
    renderButton({ isSubmitting: 'applying' });
    fireEvent.click(screen.getByTestId('proposedAction'));

    // The row badge, not just the modal's own header badge — both say "Applying".
    const row = screen.getByTestId('proposedAction');
    expect(within(row).getByText('Applying')).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getAllByText('Applying').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('proposedAction-modal-confirm')).not.toBeInTheDocument();
  });

  it('shows the reason form in the same modal rather than opening a second one', () => {
    renderButton();
    fireEvent.click(screen.getByTestId('proposedAction'));
    fireEvent.click(screen.getByTestId('proposedAction-modal-dismiss'));

    // Still one dialog — the approval modal's own body swapped to the reason form.
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByTestId('proposedAction-modal-decline-form-reason')).toBeInTheDocument();
    expect(baseProps.onDismiss).not.toHaveBeenCalled();
  });

  it('records the dismissal with its reason once confirmed', async () => {
    renderButton();
    fireEvent.click(screen.getByTestId('proposedAction'));
    fireEvent.click(screen.getByTestId('proposedAction-modal-dismiss'));

    fireEvent.click(screen.getByTestId('proposedAction-modal-confirm-decline'));

    await waitFor(() =>
      expect(baseProps.onDismiss).toHaveBeenCalledWith({
        dismissReason: 'no_reason',
        rationale: undefined,
      })
    );
  });

  it('shows a Declining badge on the row itself when isSubmitting is set', () => {
    renderButton({ isSubmitting: 'declining' });

    const row = screen.getByTestId('proposedAction');
    expect(within(row).getByText('Declining')).toBeInTheDocument();
  });

  it('omits the modal Dismiss button for a host that cannot record one', () => {
    renderButton({ onDismiss: undefined });
    fireEvent.click(screen.getByTestId('proposedAction'));

    expect(screen.queryByTestId('proposedAction-modal-dismiss')).not.toBeInTheDocument();
  });

  describe('a decided proposal', () => {
    const decidedProposal: ApprovalProposal = {
      ...mockProposal,
      status: 'succeeded',
      decision: 'approved',
      decidedBy: { fullName: 'Bonnie Fishel', username: 'bfishel', email: null },
      decidedAt: '2024-01-01T17:20:00.000Z',
    };

    it('shows an Applied badge and who/when decided it instead of Needs review', () => {
      renderButton({ proposal: decidedProposal });

      expect(screen.getByText('Applied')).toBeInTheDocument();
      expect(screen.queryByText('Needs review')).not.toBeInTheDocument();
      expect(screen.getByText(/Bonnie Fishel/)).toBeInTheDocument();
      expect(screen.queryByText('Irreversible')).not.toBeInTheDocument();
    });

    it('shows the full date and time of the decision', () => {
      renderButton({ proposal: decidedProposal });

      expect(screen.getByText(/1 Jan 2024, \d{2}:\d{2}$/)).toBeInTheDocument();
    });

    it('shows a Declined badge for a dismissed proposal', () => {
      renderButton({ proposal: { ...decidedProposal, decision: 'dismissed' } });

      expect(screen.getByText('Declined')).toBeInTheDocument();
    });

    it.each<[string, Partial<ApprovalProposal>, string]>([
      ['approved', {}, 'Applied'],
      ['declined', { decision: 'dismissed' }, 'Declined'],
      ['failed', { status: 'failed' }, 'Failed'],
      ['approved, with nothing to run,', { status: 'no_action' }, 'Approved'],
      ['to-do, marked as applied,', { category: 'todo', status: 'no_action' }, 'Applied'],
    ])('captions a %s proposal with who acted and when', (_, overrides, badge) => {
      renderButton({ proposal: { ...decidedProposal, ...overrides } });

      expect(screen.getByText(badge)).toBeInTheDocument();
      expect(screen.getByText(/^Bonnie Fishel • 1 Jan 2024, \d{2}:\d{2}$/)).toBeInTheDocument();
    });

    it('is still clickable, opening a read-only modal for the closed record', () => {
      renderButton({ proposal: decidedProposal });

      fireEvent.click(screen.getByTestId('proposedAction'));

      const dialog = screen.getByRole('dialog');
      // The badge's own label and the outcome banner's own title.
      expect(within(dialog).getAllByText('Applied')).toHaveLength(2);
      expect(screen.queryByTestId('proposedAction-modal-confirm')).not.toBeInTheDocument();
    });

    it('shows Applying, not Applied, for an approved proposal whose action is still executing', () => {
      // Approving only resumes the gate workflow — the action it starts still runs afterward, so
      // this row must reflect the real execution status, not assume success from `decision` alone.
      renderButton({ proposal: { ...decidedProposal, status: 'executing' } });

      expect(screen.getByText('Applying')).toBeInTheDocument();
      expect(screen.queryByText('Applied')).not.toBeInTheDocument();
    });

    it('shows a Failed badge for an approved proposal whose action did not succeed', () => {
      renderButton({ proposal: { ...decidedProposal, status: 'failed' } });

      expect(screen.getByText('Failed')).toBeInTheDocument();
      expect(screen.queryByText('Applied')).not.toBeInTheDocument();
    });

    it('says it can no longer be applied, not who acted, for an expired proposal that has an actor', () => {
      renderButton({ proposal: { ...decidedProposal, status: 'expired' } });

      expect(screen.getByText('Expired')).toBeInTheDocument();
      expect(screen.getByText('Can no longer be applied')).toBeInTheDocument();
      expect(screen.queryByText(/Bonnie Fishel/)).not.toBeInTheDocument();
    });

    it('names the decider without a time when the record carries no decidedAt', () => {
      renderButton({ proposal: { ...decidedProposal, decidedAt: undefined } });

      expect(screen.getByText(/Bonnie Fishel/)).toBeInTheDocument();
    });
  });

  describe('an expired proposal', () => {
    // Nobody decided it — the gate timed out — so it carries no `decision` at all, unlike the
    // decided cases above.
    const expiredProposal: ApprovalProposal = { ...mockProposal, status: 'expired' };

    it('shows an Expired badge instead of Needs review, though nobody ever decided it', () => {
      renderButton({ proposal: expiredProposal });

      // The badge says "Expired"; nobody names a decider, so the caption says it can no longer be
      // applied rather than a fabricated "by Unknown".
      expect(screen.getByText('Expired')).toBeInTheDocument();
      expect(screen.getByText('Can no longer be applied')).toBeInTheDocument();
      expect(screen.queryByText('Needs review')).not.toBeInTheDocument();
    });

    it('captions the reason the workflow saved for it', () => {
      renderButton({ proposal: { ...expiredProposal, rationale: 'The rule was deleted.' } });

      expect(screen.getByText('The rule was deleted.')).toBeInTheDocument();
      expect(screen.queryByText('Can no longer be applied')).not.toBeInTheDocument();
    });

    it('is still clickable, opening a read-only modal with no actions to take', () => {
      renderButton({ proposal: expiredProposal });

      fireEvent.click(screen.getByTestId('proposedAction'));

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('Expired')).toBeInTheDocument();
      expect(screen.queryByTestId('proposedAction-modal-confirm')).not.toBeInTheDocument();
      expect(screen.queryByTestId('proposedAction-modal-dismiss')).not.toBeInTheDocument();
    });
  });

  describe('an aborted proposal', () => {
    // Nobody decided it — the workflow behind it stopped before the deadline.
    const abortedProposal: ApprovalProposal = { ...mockProposal, status: 'aborted' };

    it('shows an Aborted badge and says it stopped, though nobody ever decided it', () => {
      renderButton({ proposal: abortedProposal });

      expect(screen.getByText('Aborted')).toBeInTheDocument();
      expect(screen.getByText('Stopped before a decision')).toBeInTheDocument();
      expect(screen.queryByText('Expired')).not.toBeInTheDocument();
      expect(screen.queryByText('Needs review')).not.toBeInTheDocument();
    });

    it('captions the reason the workflow saved for it', () => {
      renderButton({ proposal: { ...abortedProposal, rationale: 'The rule was deleted.' } });

      expect(screen.getByText('The rule was deleted.')).toBeInTheDocument();
      expect(screen.queryByText('Stopped before a decision')).not.toBeInTheDocument();
    });
  });
});
