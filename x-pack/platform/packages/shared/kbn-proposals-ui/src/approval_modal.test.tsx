/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import userEventLib from '@testing-library/user-event';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { ApprovalModal, type ApprovalModalProps } from './approval_modal';
import type { ApprovalProposal } from './types';

const userEvent = userEventLib.setup();

const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <I18nProvider>
    <EuiProvider>{children}</EuiProvider>
  </I18nProvider>
);

const mockProposal: ApprovalProposal = {
  comment: 'This action suppresses qualys-scan on the DMZ scan pool only.',
  impact: 'low',
  status: 'pending',
  actionWorkflowId: 'system-alertzero-action-edit-rule',
  // What the server stores when the caller names nothing itself.
  title: 'Apply monitored exception',
  action: { name: 'Apply monitored exception', approvalPolicy: 'always-gate' },
};

const baseProps: ApprovalModalProps = {
  proposal: mockProposal,
  onConfirm: jest.fn().mockResolvedValue(undefined),
  onClose: jest.fn(),
  onDismiss: jest.fn(),
  'data-test-subj': 'approvalModal',
};

const renderModal = (props: Partial<ApprovalModalProps> = {}) =>
  render(<ApprovalModal {...baseProps} {...props} />, { wrapper });

/**
 * `ApprovalModal` is a thin wrapper: it renders `EuiModal` around `ApprovalContent` and forwards
 * `proposal`/`isSubmitting`/`currentActorName`/`alwaysAllow`/`onDismiss` straight through
 * unchanged. Everything those props drive — the badge, caption, comment, decision/outcome banner,
 * always-allow checkbox, and the built-in decline flow — is `ApprovalContent`'s own behavior and
 * is covered by `approval_content.test.tsx`. This file covers the dialog behavior, the approval
 * callback, and the impact caption for Nightshift proposals.
 */
describe('ApprovalModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('keeps proposal details readable but prevents decisions in read-only mode', async () => {
    renderModal({ readOnly: true });
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Apply monitored exception');
    const confirm = screen.getByTestId('approvalModal-confirm');
    const dismiss = screen.getByTestId('approvalModal-dismiss');
    expect(confirm).toHaveAttribute('aria-disabled', 'true');
    expect(dismiss).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(confirm);
    fireEvent.click(dismiss);
    expect(baseProps.onConfirm).not.toHaveBeenCalled();
    expect(baseProps.onDismiss).not.toHaveBeenCalled();

    act(() => dismiss.focus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      "You don't have the required privileges to apply or decline proposals."
    );
    act(() => confirm.focus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      "You don't have the required privileges to apply or decline proposals."
    );
  });

  it('prevents declining if the modal becomes read-only while the decline form is open', () => {
    const { rerender } = renderModal();
    fireEvent.click(screen.getByTestId('approvalModal-dismiss'));
    expect(screen.getByTestId('approvalModal-confirm-decline')).toBeEnabled();

    rerender(<ApprovalModal {...baseProps} readOnly />);

    expect(screen.getByTestId('approvalModal-confirm-decline')).toHaveAttribute(
      'aria-disabled',
      'true'
    );
    fireEvent.click(screen.getByTestId('approvalModal-confirm-decline'));
    expect(baseProps.onDismiss).not.toHaveBeenCalled();
  });

  it('renders the proposal inside a modal dialog', () => {
    renderModal();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Apply monitored exception');
  });

  it.each([
    ['nightshift', 'low', 'Configure • Expires on'],
    ['nightshift', 'medium', 'Configure • Expires on'],
    ['nightshift', 'high', 'Configure • Expires on'],
    ['nightshift', 'critical', 'Configure • Expires on'],
    ['alertzero', 'low', 'Configure • Low impact • Expires on'],
  ] as const)(
    'shows the expected caption for %s proposals with %s impact',
    (origin, impact, caption) => {
      renderModal({
        proposal: {
          ...mockProposal,
          origin,
          impact,
          category: 'configure',
          expiresAt: '2999-01-05T17:00:00.000Z',
        },
      });

      expect(screen.getByText(new RegExp(`^${caption} `))).toBeInTheDocument();
    }
  );

  it('wires aria-labelledby to the rendered title', () => {
    renderModal();
    const modal = screen.getByRole('dialog');
    const labelId = modal.getAttribute('aria-labelledby');
    expect(labelId).toBeTruthy();
    const titleEl = document.getElementById(labelId!);
    expect(titleEl).toHaveTextContent('Apply monitored exception');
  });

  it('calls onConfirm when the approve button is clicked, wiring it to onApprove', () => {
    renderModal();
    fireEvent.click(screen.getByTestId('approvalModal-confirm'));
    expect(baseProps.onConfirm).toHaveBeenCalledTimes(1);
  });

  it('calls onClose when the close button is clicked', () => {
    const onClose = jest.fn();
    renderModal({ onClose });
    fireEvent.click(screen.getByRole('button', { name: /closes this modal window/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onClose when Escape is pressed', () => {
    const onClose = jest.fn();
    renderModal({ onClose });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', code: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape with real focus in the initial view', async () => {
    const onClose = jest.fn();
    renderModal({ onClose });
    await userEvent.click(screen.getByRole('dialog'));
    expect(screen.getByRole('dialog')).toHaveFocus();

    await userEvent.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape while the decline form is open', async () => {
    const onClose = jest.fn();
    renderModal({ onClose });
    await userEvent.click(screen.getByTestId('approvalModal-dismiss'));
    expect(screen.getByRole('radio', { name: 'Decline without a reason' })).toHaveFocus();

    await userEvent.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape once the decline is confirmed and the footer is gone', async () => {
    const onClose = jest.fn();
    // Like the flyout, where the host's mutation cache reports the decline as in flight.
    const Host = () => {
      const [isSubmitting, setIsSubmitting] = React.useState<'declining' | undefined>();
      return (
        <ApprovalModal
          {...baseProps}
          onClose={onClose}
          isSubmitting={isSubmitting}
          onDismiss={async () => setIsSubmitting('declining')}
        />
      );
    };
    render(<Host />, { wrapper });
    await userEvent.click(screen.getByTestId('approvalModal-dismiss'));
    await userEvent.click(screen.getByTestId('approvalModal-confirm-decline'));

    expect(await screen.findByTestId('approvalModal-outcome')).toBeInTheDocument();
    expect(screen.queryByTestId('approvalModal-confirm-decline')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);

    await userEvent.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
