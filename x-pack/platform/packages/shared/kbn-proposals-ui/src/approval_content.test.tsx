/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { IBasePath } from '@kbn/core-http-browser';
import moment from 'moment';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import userEventLib from '@testing-library/user-event';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import copy from 'copy-to-clipboard';
import { ApprovalContent, type ApprovalContentProps } from './approval_content';
import { DATE_TIME_FORMAT } from './proposal_helpers';
import type { ApprovalProposal } from './types';

jest.mock('copy-to-clipboard', () => jest.fn());

const userEvent = userEventLib.setup();

const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <I18nProvider>
    <EuiProvider>{children}</EuiProvider>
  </I18nProvider>
);

const baseProposal: ApprovalProposal = {
  title: 'Block IP 10.0.0.4',
  impact: 'critical',
  comment: 'Isolate the compromised host.',
  status: 'pending',
};

/** The analyst carries it out and marks it as applied. */
const todoProposal: ApprovalProposal = {
  title: 'Revert the pool-size config change',
  impact: 'low',
  comment: 'Set `connection_pool.max_size` back to 100.',
  status: 'pending',
  category: 'todo',
};

const baseProps: ApprovalContentProps = {
  proposal: baseProposal,
  onApprove: jest.fn(),
  secondaryActions: [
    {
      label: 'Cancel',
      onClick: jest.fn(),
      'data-test-subj': 'content-cancel',
    },
  ],
  'data-test-subj': 'approvalContent',
};

const renderContent = (props: Partial<ApprovalContentProps> = {}) =>
  render(<ApprovalContent {...baseProps} {...props} />, { wrapper });

/** DOM order, so the bitmask is spelled out once rather than at every call site. */
const isBefore = (first: Element, second: Element) =>
  // eslint-disable-next-line no-bitwise
  Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('ApprovalContent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the header', () => {
    renderContent();
    expect(screen.getByText('Needs review')).toBeInTheDocument();
  });

  it.each<Partial<ApprovalProposal>>([
    { status: 'superseded' },
    { status: 'failed', decision: 'approved', supersededBy: 'successor' },
    { status: 'expired', supersededBy: 'successor' },
  ])(
    'keeps a replaced proposal visible without pending or outcome instructions: %j',
    (overrides) => {
      renderContent({
        proposal: {
          ...baseProposal,
          category: 'configure',
          previousExecutionError: 'Prior failure',
          ...overrides,
        },
        onDismiss: jest.fn(),
      });
      expect(screen.getByText('Block IP 10.0.0.4')).toBeInTheDocument();
      expect(screen.getByText(/Configure/)).toBeInTheDocument();
      expect(screen.getByText('Isolate the compromised host.')).toBeInTheDocument();
      expect(screen.queryByText('Needs review')).not.toBeInTheDocument();
      expect(screen.queryByTestId('approvalContent-outcome')).not.toBeInTheDocument();
      expect(screen.queryByTestId('approvalContent-previous-failure')).not.toBeInTheDocument();
      expect(screen.queryByTestId('approvalContent-expired')).not.toBeInTheDocument();
      expect(screen.getByTestId('approvalContent-confirm')).toBeDisabled();
      expect(screen.getByTestId('approvalContent-dismiss')).toBeDisabled();
    }
  );

  it('shows who acted and when on a replaced proposal that had been decided', () => {
    renderContent({
      proposal: {
        ...baseProposal,
        status: 'failed',
        decision: 'approved',
        decidedBy: { username: 'elastic', fullName: null, email: null },
        decidedAt: '2026-10-09T14:05:00.000Z',
        supersededBy: 'successor',
      },
    });
    expect(screen.getByText(/elastic • \d{1,2} Oct 2026, \d{2}:\d{2}/)).toBeInTheDocument();
    expect(screen.queryByTestId('approvalContent-outcome')).not.toBeInTheDocument();
  });

  it('shows a Failed badge on a replaced proposal whose action failed', () => {
    renderContent({
      proposal: {
        ...baseProposal,
        status: 'failed',
        decision: 'approved',
        decidedBy: { username: 'elastic', fullName: null, email: null },
        decidedAt: '2026-10-09T14:05:00.000Z',
        supersededBy: 'successor',
      },
    });
    expect(screen.getByText('Failed')).toBeInTheDocument();
    expect(screen.queryByText('Needs review')).not.toBeInTheDocument();
    expect(screen.getByTestId('approvalContent-confirm')).toBeDisabled();
  });

  it("shows a replaced attempt's own error in a danger callout when its action failed", () => {
    renderContent({
      proposal: {
        ...baseProposal,
        status: 'failed',
        decision: 'approved',
        decidedBy: { username: 'elastic', fullName: null, email: null },
        decidedAt: '2026-10-09T14:05:00.000Z',
        supersededBy: 'successor',
        executionError: 'HTTP 500: host unreachable',
      },
    });
    expect(screen.getByTestId('approvalContent-failed-attempt')).toHaveTextContent(
      'This attempt failed to execute the action • HTTP 500: host unreachable'
    );
    expect(screen.getByTestId('approvalContent-failed-attempt')).toHaveClass('euiCallOut--danger');
    expect(
      isBefore(
        screen.getByTestId('approvalContent-failed-attempt'),
        screen.getByTestId('approvalContent-confirm')
      )
    ).toBe(true);
  });

  it('leaves the error to the outcome banner when a failed proposal was not replaced', () => {
    renderContent({
      proposal: {
        ...baseProposal,
        status: 'failed',
        decision: 'approved',
        decidedBy: { username: 'elastic', fullName: null, email: null },
        decidedAt: '2026-10-09T14:05:00.000Z',
        executionError: 'HTTP 500: host unreachable',
      },
    });
    expect(screen.queryByTestId('approvalContent-failed-attempt')).not.toBeInTheDocument();
    expect(screen.getByTestId('approvalContent-outcome')).toHaveTextContent(
      'HTTP 500: host unreachable'
    );
  });

  it('shows no status badge on a replaced revision that was never decided', () => {
    renderContent({ proposal: { ...baseProposal, status: 'superseded', supersededBy: 'next' } });
    expect(screen.queryByText('Needs review')).not.toBeInTheDocument();
    expect(screen.queryByText('Failed')).not.toBeInTheDocument();
  });

  it('names who ran the failed action, and when, in the outcome banner', () => {
    renderContent({
      proposal: {
        ...baseProposal,
        status: 'failed',
        decision: 'approved',
        decidedBy: { username: 'elastic', fullName: null, email: null },
        decidedAt: '2026-10-09T14:05:00.000Z',
      },
    });
    expect(screen.getByTestId('approvalContent-outcome')).toHaveTextContent(
      /^Failed • elastic on \d{1,2} Oct 2026, \d{2}:\d{2}$/
    );
  });

  it('restores the comment and disables decisions when replaced during dismissal', () => {
    const onDismiss = jest.fn();
    const { rerender } = renderContent({ onDismiss });
    fireEvent.click(screen.getByTestId('approvalContent-dismiss'));
    expect(screen.getByTestId('approvalContent-decline-form')).toBeInTheDocument();

    rerender(
      <ApprovalContent
        {...baseProps}
        proposal={{ ...baseProposal, status: 'superseded', supersededBy: 'successor' }}
        onDismiss={onDismiss}
      />
    );

    expect(screen.queryByTestId('approvalContent-decline-form')).not.toBeInTheDocument();
    expect(screen.getByText('Isolate the compromised host.')).toBeInTheDocument();
    expect(screen.getByTestId('approvalContent-confirm')).toBeDisabled();
    expect(screen.getByTestId('approvalContent-dismiss')).toBeDisabled();
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('renders a caption derived from the proposal, e.g. category, reversibility and impact', () => {
    renderContent({
      proposal: {
        ...baseProposal,
        category: 'configure',
        action: { name: 'Block IP', reversible: true, approvalPolicy: 'always-gate' },
      },
    });
    expect(screen.getByText('Configure • Reversible • Critical impact')).toBeInTheDocument();
  });

  it('drops category and reversibility from the caption when the proposal has neither, keeping impact', () => {
    // Every proposal carries an impact, so the caption itself is never fully empty — only its
    // category/reversibility parts are conditional.
    renderContent({ proposal: { ...baseProposal, category: undefined, action: undefined } });
    expect(screen.queryByText(/reversible/i)).not.toBeInTheDocument();
    expect(screen.getByText('Critical impact')).toBeInTheDocument();
  });

  it('adds the decision deadline to the caption when the proposal carries one', () => {
    const expiresAt = '2024-01-05T17:00:00.000Z';
    renderContent({
      proposal: {
        ...baseProposal,
        category: 'configure',
        action: { name: 'Block IP', reversible: true, approvalPolicy: 'always-gate' },
        expiresAt,
      },
    });
    const formattedDeadline = moment(expiresAt).format(DATE_TIME_FORMAT);
    expect(
      screen.getByText(`Configure • Reversible • Critical impact • Expires on ${formattedDeadline}`)
    ).toBeInTheDocument();
  });

  it('keeps the caption once decided, without the deadline, and names the decider in the banner', () => {
    renderContent({
      proposal: {
        ...baseProposal,
        category: 'configure',
        action: { name: 'Block IP', reversible: true, approvalPolicy: 'always-gate' },
        expiresAt: '2024-01-05T17:00:00.000Z',
        decision: 'approved',
        decidedBy: { username: 'elastic', fullName: null, email: null },
        decidedAt: '2024-01-01T17:20:00.000Z',
        status: 'succeeded',
      },
    });
    expect(screen.getByText('Configure • Reversible • Critical impact')).toBeInTheDocument();
    expect(screen.getByTestId('approvalContent-outcome')).toHaveTextContent(
      /^Applied • elastic on 1 Jan 2024, \d{2}:\d{2}$/
    );
  });

  it('shows the expiry date and time in the caption after the deadline', () => {
    const expiresAt = '2024-01-05T17:00:00.000Z';
    renderContent({ proposal: { ...baseProposal, status: 'expired', expiresAt } });
    const formattedDeadline = moment(expiresAt).format(DATE_TIME_FORMAT);
    expect(
      screen.getByText(`Critical impact • Expired on ${formattedDeadline}`)
    ).toBeInTheDocument();
  });

  it('renders the comment', () => {
    renderContent();
    expect(screen.getByText('Isolate the compromised host.')).toBeInTheDocument();
  });

  it('renders emphasis in the comment as markdown rather than literal asterisks', () => {
    renderContent({ proposal: { ...baseProposal, comment: 'Revoking **all** sessions.' } });
    expect(screen.getByText('all').tagName).toBe('STRONG');
  });

  it('opens links in the comment in a new tab', () => {
    renderContent({
      proposal: { ...baseProposal, comment: 'See [the runbook](https://example.com/runbook).' },
    });
    const link = screen.getByRole('link', { name: /the runbook/ });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('resolves in-app links in the comment against the base path, so they survive server.basePath', () => {
    const basePath = {
      serverBasePath: '/kbn',
      prepend: (path: string) => `/kbn${path}`,
    } as unknown as IBasePath;
    renderContent({
      proposal: {
        ...baseProposal,
        comment: '**Rule:** [Noisy rule](/s/default/app/security/rules/id/abc)',
      },
      basePath,
    });
    expect(screen.getByRole('link', { name: /Noisy rule/ })).toHaveAttribute(
      'href',
      '/kbn/app/security/rules/id/abc'
    );
  });

  describe('action details', () => {
    const basePath = {
      serverBasePath: '/kbn',
      prepend: (path: string) => `/kbn/s/ops${path}`,
    } as unknown as IBasePath;
    const actionProposal: ApprovalProposal = {
      ...baseProposal,
      actionWorkflowId: 'open-a-follow-up-case',
      action: { name: 'Open a follow-up case' } as ApprovalProposal['action'],
      actionInput: { title: 'Checkout faults', severity: 'high' },
    };

    it('links the workflow it runs, by name, in the current space', () => {
      renderContent({ proposal: actionProposal, basePath, 'data-test-subj': 'card' });
      const link = screen.getByTestId('card-workflowLink');
      expect(link).toHaveTextContent('Open a follow-up case');
      expect(link).toHaveAttribute('href', '/kbn/s/ops/app/workflows/open-a-follow-up-case');
      expect(screen.queryByTestId('card-executionLink')).not.toBeInTheDocument();
    });

    it('falls back to the workflow id when the action has no name', () => {
      renderContent({
        proposal: { ...actionProposal, action: undefined },
        'data-test-subj': 'card',
      });
      expect(screen.getByTestId('card-workflowLink')).toHaveTextContent('open-a-follow-up-case');
    });

    it('shows the raw input it will be called with, collapsed', () => {
      renderContent({ proposal: actionProposal, 'data-test-subj': 'card' });
      const toggle = screen.getByRole('button', { name: 'Input parameters' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByTestId('card-actionInputCode')).toHaveTextContent('"severity": "high"');
    });

    it('links the execution once the action has run', () => {
      renderContent({
        proposal: {
          ...actionProposal,
          status: 'succeeded',
          decision: 'approved',
          actionExecutionId: 'exec-42',
        },
        basePath,
        'data-test-subj': 'card',
      });
      expect(screen.getByTestId('card-executionLink')).toHaveAttribute(
        'href',
        '/kbn/s/ops/app/workflows/open-a-follow-up-case?tab=executions&executionId=exec-42'
      );
    });

    it('renders nothing for a proposal with no action', () => {
      renderContent({ 'data-test-subj': 'card' });
      expect(screen.queryByTestId('card-actionDetails')).not.toBeInTheDocument();
    });
  });

  it('renders a GFM table in the comment, which is how a proposal lists what it touches', () => {
    const { container } = renderContent({
      proposal: {
        ...baseProposal,
        comment: ['| Field | Value |', '| --- | --- |', '| host | fin-dc-01 |'].join('\n'),
      },
    });

    expect(container.querySelector('table')).toBeInTheDocument();
    expect(screen.getByText('fin-dc-01')).toBeInTheDocument();
  });

  it('renders the secondary action before the primary, so the committing decision sits last', () => {
    renderContent();
    expect(
      isBefore(screen.getByTestId('content-cancel'), screen.getByTestId('approvalContent-confirm'))
    ).toBe(true);
  });

  it('renders the icon a secondary action asks for', () => {
    renderContent({
      secondaryActions: [
        { label: 'Dismiss', iconType: 'cross', onClick: jest.fn(), 'data-test-subj': 'content-x' },
      ],
    });
    expect(screen.getByTestId('content-x').querySelector('[data-euiicon-type]')).toBeTruthy();
  });

  it('renders the Approve button, labeled the same way regardless of host', () => {
    renderContent();
    expect(screen.getByTestId('approvalContent-confirm')).toHaveTextContent('Approve');
  });

  describe('to-do proposal', () => {
    it('offers Mark as applied and Decline instead of Approve', () => {
      renderContent({ proposal: todoProposal, secondaryActions: undefined, onDismiss: jest.fn() });

      expect(screen.getByTestId('approvalContent-confirm')).toHaveTextContent('Mark as applied');
      expect(screen.queryByText('Approve')).not.toBeInTheDocument();
      expect(screen.getByTestId('approvalContent-dismiss')).toBeInTheDocument();
    });

    const appliedTodo: ApprovalProposal = {
      ...todoProposal,
      decision: 'approved',
      decidedBy: { fullName: 'Ava', username: 'ava', email: null },
      decidedAt: '2024-01-01T17:20:00.000Z',
      status: 'no_action',
    };

    it('offers Mark as not applied once marked as applied, and calls onReopen', async () => {
      const onReopen = jest.fn().mockResolvedValue(undefined);
      renderContent({ proposal: appliedTodo, onReopen });

      fireEvent.click(screen.getByTestId('approvalContent-reopen'));

      expect(screen.getByTestId('approvalContent-reopen')).toHaveTextContent('Mark as not applied');
      await waitFor(() => expect(onReopen).toHaveBeenCalledTimes(1));
    });

    it('shows why marking as not applied failed', async () => {
      const onReopen = jest.fn().mockRejectedValue(new Error('Already re-offered.'));
      renderContent({ proposal: appliedTodo, onReopen });

      fireEvent.click(screen.getByTestId('approvalContent-reopen'));

      await waitFor(() => expect(screen.getByText('Already re-offered.')).toBeInTheDocument());
    });

    it.each<[string, Partial<ApprovalContentProps>]>([
      ['a pending to-do proposal', { proposal: todoProposal }],
      [
        'an action proposal that ran',
        { proposal: { ...baseProposal, decision: 'approved', status: 'succeeded' } },
      ],
      ['a replaced one', { proposal: { ...appliedTodo, supersededBy: 'successor' } }],
    ])('does not offer Mark as not applied for %s', (_, props) => {
      renderContent({ ...props, onReopen: jest.fn() });

      expect(screen.queryByTestId('approvalContent-reopen')).not.toBeInTheDocument();
    });

    it('disables Mark as not applied when read-only', async () => {
      renderContent({ proposal: appliedTodo, onReopen: jest.fn(), readOnly: true });

      const reopen = screen.getByTestId('approvalContent-reopen');
      expect(reopen).toHaveAttribute('aria-disabled', 'true');
      act(() => reopen.focus());
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        "You don't have the required privileges to apply or decline proposals."
      );
    });

    it('explains read-only Mark as applied and Decline with a shared tooltip', async () => {
      renderContent({
        proposal: todoProposal,
        readOnly: true,
        onDismiss: jest.fn(),
      });

      const confirm = screen.getByTestId('approvalContent-confirm');
      const dismiss = screen.getByTestId('approvalContent-dismiss');
      expect(confirm).toHaveAttribute('aria-disabled', 'true');
      expect(dismiss).toHaveAttribute('aria-disabled', 'true');

      act(() => dismiss.focus());
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        "You don't have the required privileges to apply or decline proposals."
      );
      act(() => confirm.focus());
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        "You don't have the required privileges to apply or decline proposals."
      );
    });

    it('records the application through onApprove when Mark as applied is clicked', async () => {
      const onApprove = jest.fn();
      renderContent({ proposal: todoProposal, onApprove });

      fireEvent.click(screen.getByTestId('approvalContent-confirm'));

      await waitFor(() => expect(onApprove).toHaveBeenCalledTimes(1));
    });

    it('reads its category as "Apply manually" in the caption', () => {
      renderContent({ proposal: todoProposal });

      expect(screen.getByText(/Apply manually • .+ impact/)).toBeInTheDocument();
    });

    it('keeps Approve and Decline for a proposal without an action in another category', () => {
      // Lacking an action does not make it a to-do: it may still ask for permission.
      renderContent({ proposal: { ...todoProposal, category: 'tune' }, onDismiss: jest.fn() });

      expect(screen.getByTestId('approvalContent-confirm')).toHaveTextContent('Approve');
      expect(screen.getByTestId('approvalContent-dismiss')).toBeInTheDocument();
    });

    it('shows a to-do marked as applied as Applied, not Approved', () => {
      renderContent({
        proposal: {
          ...todoProposal,
          decision: 'approved',
          decidedBy: { fullName: 'Ava', username: 'ava', email: null },
          decidedAt: '2024-01-01T17:20:00.000Z',
          status: 'no_action',
        },
      });

      expect(screen.getByText('Applied')).toBeInTheDocument();
      expect(screen.getByText('Marked as applied')).toBeInTheDocument();
      expect(screen.queryByText('Approved')).not.toBeInTheDocument();
    });
  });

  it('keeps the Approve button primary even for high/critical impact', () => {
    // `baseProposal` is `critical` impact. The risk is conveyed by the caption and the Decline
    // action; Approve itself stays the primary call to action rather than turning `danger`.
    renderContent();
    const className = screen.getByTestId('approvalContent-confirm').className;
    expect(className).toContain('primary');
    expect(className).not.toContain('danger');
  });

  it('colors the Approve button primary for low/medium impact, not success', () => {
    // Regression check: the chat card's Approve button was once styled `success` here,
    // independent of the flyout modal's `primary`. Both hosts share this one component.
    renderContent({ proposal: { ...baseProposal, impact: 'low' } });
    const className = screen.getByTestId('approvalContent-confirm').className;
    expect(className).toContain('primary');
    expect(className).not.toContain('success');
    expect(className).not.toContain('danger');
  });

  it('renders secondary action buttons as empty buttons', () => {
    renderContent();
    expect(screen.getByTestId('content-cancel')).toHaveTextContent('Cancel');
  });

  it('calls onApprove when the Approve button is clicked', () => {
    const onApprove = jest.fn();
    renderContent({ onApprove });
    fireEvent.click(screen.getByTestId('approvalContent-confirm'));
    expect(onApprove).toHaveBeenCalledTimes(1);
  });

  it('calls secondaryAction.onClick when secondary button is clicked', () => {
    const onClick = jest.fn();
    renderContent({
      secondaryActions: [{ label: 'Cancel', onClick, 'data-test-subj': 'content-cancel' }],
    });
    fireEvent.click(screen.getByTestId('content-cancel'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('omits the footer when neither onApprove nor secondaryActions are supplied', () => {
    renderContent({ onApprove: undefined, secondaryActions: undefined });
    expect(screen.queryByTestId('approvalContent-confirm')).not.toBeInTheDocument();
    expect(screen.queryByTestId('content-cancel')).not.toBeInTheDocument();
  });

  it('renders the previous-execution-error callout between the body and the footer while pending', () => {
    renderContent({
      proposal: { ...baseProposal, previousExecutionError: 'HTTP 400: something went wrong' },
    });
    expect(screen.getByTestId('approvalContent-previous-failure')).toHaveTextContent(
      'Previous attempt to apply this proposal failed • HTTP 400: something went wrong'
    );
    expect(
      isBefore(
        screen.getByTestId('approvalContent-previous-failure'),
        screen.getByTestId('approvalContent-confirm')
      )
    ).toBe(true);
  });

  it('renders the previous-execution-error callout as a danger callout', () => {
    renderContent({
      proposal: { ...baseProposal, previousExecutionError: 'HTTP 400: something went wrong' },
    });
    expect(screen.getByTestId('approvalContent-previous-failure')).toHaveClass(
      'euiCallOut--danger'
    );
  });

  it('hides the previous-execution-error callout once the proposal is decided', () => {
    renderContent({
      proposal: {
        ...baseProposal,
        previousExecutionError: 'HTTP 400: something went wrong',
        decision: 'approved',
        status: 'succeeded',
        decidedAt: '2026-01-01T00:00:00.000Z',
      },
    });
    expect(screen.queryByTestId('approvalContent-previous-failure')).not.toBeInTheDocument();
  });

  it('renders an expiry explanation once the workflow settles the proposal as expired', () => {
    renderContent({ proposal: { ...baseProposal, status: 'expired' } });
    expect(screen.getByTestId('approvalContent-expired')).toHaveTextContent(
      'Expired and can no longer be applied'
    );
  });

  it('explains that the workflow stopped, and why, once the proposal is aborted', () => {
    renderContent({
      proposal: {
        ...baseProposal,
        status: 'aborted',
        executionError: 'The gate execution ended as cancelled before it settled the proposal.',
      },
    });

    const callout = screen.getByTestId('approvalContent-aborted');
    expect(callout).toHaveTextContent('Stopped before a decision and can no longer be applied');
    expect(callout).toHaveTextContent(
      'The gate execution ended as cancelled before it settled the proposal.'
    );
    expect(screen.queryByTestId('approvalContent-expired')).not.toBeInTheDocument();
  });

  it('shows why the proposal expired', () => {
    const reason =
      "The rule was deleted after this proposal was created, so this tuning can't be applied.";
    renderContent({ proposal: { ...baseProposal, status: 'expired', rationale: reason } });

    expect(screen.getByTestId('approvalContent-expired')).toHaveTextContent(reason);
  });

  it('renders always-allow checkbox when alwaysAllow is supplied', () => {
    renderContent({
      alwaysAllow: {
        id: 'always-allow',
        label: 'Always allow',
        checked: false,
        onChange: jest.fn(),
      },
    });
    expect(screen.getByRole('checkbox')).toBeInTheDocument();
  });

  it('does not render always-allow checkbox when alwaysAllow is omitted', () => {
    renderContent({ alwaysAllow: undefined });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('calls alwaysAllow.onChange when checkbox is toggled', () => {
    const onChange = jest.fn();
    renderContent({
      alwaysAllow: {
        id: 'always-allow',
        label: 'Always allow',
        checked: false,
        onChange,
      },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  describe('decision outcome', () => {
    it('shows Applying when isSubmitting is set, hiding the actions', () => {
      renderContent({ isSubmitting: 'applying', currentActorName: 'Ava' });

      // The badge and the outcome banner's own title both say it.
      expect(screen.getAllByText('Applying').length).toBeGreaterThanOrEqual(2);
      expect(screen.getByTestId('approvalContent-outcome')).toHaveTextContent(/^Applying • Ava$/);
      expect(screen.queryByTestId('approvalContent-confirm')).not.toBeInTheDocument();
      expect(screen.getAllByText(/Ava/).length).toBeGreaterThan(0);
    });

    it('keeps showing Applying across an unmount and remount mid-submission, since isSubmitting is sourced externally', () => {
      const { unmount } = renderContent({ isSubmitting: 'applying', currentActorName: 'Ava' });
      expect(screen.getAllByText('Applying').length).toBeGreaterThanOrEqual(2);
      unmount();

      // A fresh mount — standing in for the host being closed and reopened — reads the same
      // externally sourced `isSubmitting`, unlike a local `useState` that would have died with
      // the unmount.
      renderContent({ isSubmitting: 'applying', currentActorName: 'Ava' });
      expect(screen.getAllByText('Applying').length).toBeGreaterThanOrEqual(2);
    });

    it('keeps showing Applying for a recorded decision whose action is still executing', () => {
      renderContent({
        proposal: {
          ...baseProposal,
          decision: 'approved',
          decidedBy: { fullName: 'Ava', username: 'ava', email: null },
          decidedAt: '2024-01-01T17:20:00.000Z',
          status: 'executing',
        },
      });

      // Approving only resumes the gate workflow — while the action it started is still
      // `executing`, this must not yet claim it applied.
      expect(screen.getAllByText('Applying').length).toBeGreaterThanOrEqual(2);
      expect(screen.queryByText('Applied')).not.toBeInTheDocument();
    });

    it('shows Applied only once the refetched proposal confirms the action succeeded', () => {
      const decidedBy = { fullName: 'Ava', username: 'ava', email: null };
      const { rerender } = renderContent({
        proposal: {
          ...baseProposal,
          decision: 'approved',
          decidedBy,
          decidedAt: '2024-01-01T17:20:00.000Z',
          status: 'executing',
        },
      });
      expect(screen.queryByText('Applied')).not.toBeInTheDocument();

      rerender(
        <ApprovalContent
          {...baseProps}
          proposal={{
            ...baseProposal,
            decision: 'approved',
            decidedBy,
            decidedAt: '2024-01-01T17:20:00.000Z',
            status: 'succeeded',
          }}
        />
      );

      // The badge's own label and the banner's own title.
      expect(screen.getAllByText('Applied')).toHaveLength(2);
    });

    it('shows a Failed outcome when the action the approval started did not succeed', () => {
      renderContent({
        proposal: {
          ...baseProposal,
          decision: 'approved',
          decidedBy: { fullName: 'Ava', username: 'ava', email: null },
          decidedAt: '2024-01-01T17:20:00.000Z',
          status: 'failed',
        },
      });

      // The badge's own label and the banner's own title.
      expect(screen.getAllByText('Failed')).toHaveLength(2);
      expect(screen.queryByTestId('approvalContent-confirm')).not.toBeInTheDocument();
    });

    it('shows Approved rather than Applied for an approved proposal that carried no action to run', () => {
      // `no_action` covers a proposal with nothing to run at all — distinct from `applied`, which
      // claims an automated action actually ran and succeeded.
      renderContent({
        proposal: {
          ...baseProposal,
          decision: 'approved',
          decidedBy: { fullName: 'Ava', username: 'ava', email: null },
          decidedAt: '2024-01-01T17:20:00.000Z',
          status: 'no_action',
        },
      });

      // The badge's short label and the banner's title read the same.
      expect(screen.getAllByText('Approved')).toHaveLength(2);
      expect(screen.queryByText('Applied')).not.toBeInTheDocument();
    });

    it('reverts to pending and shows an error when onApprove rejects', async () => {
      const onApprove = jest.fn().mockRejectedValue(new Error('The action rejected its inputs.'));
      renderContent({ onApprove });

      fireEvent.click(screen.getByTestId('approvalContent-confirm'));

      await waitFor(() =>
        expect(screen.getByText('The action rejected its inputs.')).toBeInTheDocument()
      );
      expect(screen.getByTestId('approvalContent-confirm')).toBeInTheDocument();
      expect(screen.queryByText('Applied')).not.toBeInTheDocument();
    });

    it('renders a decided proposal as a read-only history rather than offering another decision', () => {
      renderContent({
        onDismiss: jest.fn(),
        proposal: {
          ...baseProposal,
          decision: 'dismissed',
          decidedBy: { username: 'bfishel', fullName: 'Bonnie Fishel', email: null },
          decidedAt: '2024-01-01T17:20:00.000Z',
          rationale: 'Already reported elsewhere (duplicate)',
        },
      });

      // The badge and the outcome banner's own title both say it.
      expect(screen.getAllByText('Declined').length).toBeGreaterThanOrEqual(2);
      expect(screen.getByText(/Already reported elsewhere \(duplicate\)/)).toBeInTheDocument();
      expect(screen.queryByTestId('approvalContent-confirm')).not.toBeInTheDocument();
      expect(screen.queryByTestId('approvalContent-dismiss')).not.toBeInTheDocument();
    });

    it('shows the Expired badge instead of Needs review, hiding the actions, once the workflow settles it as expired', () => {
      // Expiry resolves to a real (actor-less) decision via `getProposalDecision`, so the footer
      // — Approve alongside it — is gone the same way it is for any other decided proposal.
      renderContent({ onDismiss: jest.fn(), proposal: { ...baseProposal, status: 'expired' } });
      expect(screen.getByText('Expired')).toBeInTheDocument();
      expect(screen.queryByText('Needs review')).not.toBeInTheDocument();
      expect(screen.queryByTestId('approvalContent-confirm')).not.toBeInTheDocument();
      expect(screen.queryByTestId('approvalContent-dismiss')).not.toBeInTheDocument();
      expect(screen.getByTestId('approvalContent-expired')).toHaveTextContent(
        'Expired and can no longer be applied'
      );
    });

    it('shows the Aborted badge instead of Needs review, hiding the actions, once the workflow settles it as aborted', () => {
      renderContent({ onDismiss: jest.fn(), proposal: { ...baseProposal, status: 'aborted' } });
      expect(screen.getByText('Aborted')).toBeInTheDocument();
      expect(screen.queryByText('Expired')).not.toBeInTheDocument();
      expect(screen.queryByText('Needs review')).not.toBeInTheDocument();
      expect(screen.queryByTestId('approvalContent-confirm')).not.toBeInTheDocument();
      expect(screen.queryByTestId('approvalContent-dismiss')).not.toBeInTheDocument();
    });
  });

  describe('built-in decline flow (onDismiss)', () => {
    it('renders a Decline trigger next to the primary action when onDismiss is supplied', () => {
      renderContent({ onDismiss: jest.fn(), 'data-test-subj': 'card' });
      expect(screen.getByTestId('card-dismiss')).toBeInTheDocument();
    });

    it('omits the Decline trigger when onDismiss is not supplied', () => {
      renderContent({ onDismiss: undefined, 'data-test-subj': 'card' });
      expect(screen.queryByTestId('card-dismiss')).not.toBeInTheDocument();
    });

    it('hides the Decline trigger too, once the proposal has expired', () => {
      renderContent({
        onDismiss: jest.fn(),
        proposal: { ...baseProposal, status: 'expired' },
        'data-test-subj': 'card',
      });
      expect(screen.queryByTestId('card-dismiss')).not.toBeInTheDocument();
    });

    it('shows the reason form in place of the body, keeping the header context visible', () => {
      renderContent({ onDismiss: jest.fn(), 'data-test-subj': 'card' });
      fireEvent.click(screen.getByTestId('card-dismiss'));

      // Header context (title, badge) stays exactly where it was.
      expect(screen.getByText('Block IP 10.0.0.4')).toBeInTheDocument();
      expect(screen.getByText('Needs review')).toBeInTheDocument();
      // The comment (proposal body) is replaced by the reason form.
      expect(screen.queryByText('Isolate the compromised host.')).not.toBeInTheDocument();
      expect(screen.getByTestId('card-decline-form')).toBeInTheDocument();
      expect(screen.getByTestId('card-cancel-decline')).toBeInTheDocument();
      expect(screen.getByTestId('card-confirm-decline')).toBeInTheDocument();
      expect(screen.queryByTestId('card-confirm')).not.toBeInTheDocument();
    });

    it('defaults to "Decline without a reason" and enables Decline immediately', () => {
      renderContent({ onDismiss: jest.fn(), 'data-test-subj': 'card' });
      fireEvent.click(screen.getByTestId('card-dismiss'));

      expect(screen.getByRole('radio', { name: 'Decline without a reason' })).toBeChecked();
      expect(screen.getByTestId('card-confirm-decline')).not.toBeDisabled();
    });

    it('requires free text only when Other is selected', () => {
      renderContent({ onDismiss: jest.fn(), 'data-test-subj': 'card' });
      fireEvent.click(screen.getByTestId('card-dismiss'));

      fireEvent.click(screen.getByRole('radio', { name: 'Other' }));
      expect(screen.getByTestId('card-confirm-decline')).toBeDisabled();

      fireEvent.change(screen.getByTestId('card-decline-form-rationale'), {
        target: { value: 'Fixed the underlying rule instead.' },
      });
      expect(screen.getByTestId('card-confirm-decline')).not.toBeDisabled();
    });

    it('returns to view without declining when Cancel is clicked', () => {
      const onDismiss = jest.fn();
      renderContent({ onDismiss, 'data-test-subj': 'card' });
      fireEvent.click(screen.getByTestId('card-dismiss'));
      fireEvent.click(screen.getByRole('radio', { name: 'Other' }));

      fireEvent.click(screen.getByTestId('card-cancel-decline'));

      expect(screen.getByText('Isolate the compromised host.')).toBeInTheDocument();
      expect(onDismiss).not.toHaveBeenCalled();

      // Cancelling resets the form rather than remembering the abandoned selection.
      fireEvent.click(screen.getByTestId('card-dismiss'));
      expect(screen.getByRole('radio', { name: 'Decline without a reason' })).toBeChecked();
    });

    it('calls onDismiss with the selected reason and rationale on confirm', async () => {
      const onDismiss = jest.fn().mockResolvedValue(undefined);
      renderContent({ onDismiss, 'data-test-subj': 'card' });
      fireEvent.click(screen.getByTestId('card-dismiss'));

      fireEvent.click(
        screen.getByRole('radio', { name: 'Already reported elsewhere (duplicate)' })
      );
      fireEvent.change(screen.getByTestId('card-decline-form-rationale'), {
        target: { value: 'Same as INV-42.' },
      });
      fireEvent.click(screen.getByTestId('card-confirm-decline'));

      await waitFor(() =>
        expect(onDismiss).toHaveBeenCalledWith({
          dismissReason: 'duplicate',
          rationale: 'Same as INV-42.',
        })
      );
    });

    it('omits rationale entirely when the field was left blank', async () => {
      const onDismiss = jest.fn().mockResolvedValue(undefined);
      renderContent({ onDismiss, 'data-test-subj': 'card' });
      fireEvent.click(screen.getByTestId('card-dismiss'));
      fireEvent.click(screen.getByTestId('card-confirm-decline'));

      await waitFor(() =>
        expect(onDismiss).toHaveBeenCalledWith({ dismissReason: 'no_reason', rationale: undefined })
      );
    });

    it('shows an error and keeps the form open when onDismiss rejects', async () => {
      const onDismiss = jest.fn().mockRejectedValue(new Error('Could not decline.'));
      renderContent({ onDismiss, 'data-test-subj': 'card' });
      fireEvent.click(screen.getByTestId('card-dismiss'));
      fireEvent.click(screen.getByTestId('card-confirm-decline'));

      await waitFor(() => expect(screen.getByText('Could not decline.')).toBeInTheDocument());
      expect(screen.getByTestId('card-decline-form')).toBeInTheDocument();
    });

    it('hides the reason form once isSubmitting is "declining", since the banner already says so', () => {
      const onDismiss = jest.fn();
      const { rerender } = renderContent({ onDismiss, 'data-test-subj': 'card' });
      fireEvent.click(screen.getByTestId('card-dismiss'));
      expect(screen.getByTestId('card-decline-form')).toBeInTheDocument();

      rerender(
        <ApprovalContent
          {...baseProps}
          onDismiss={onDismiss}
          isSubmitting="declining"
          data-test-subj="card"
        />
      );
      expect(screen.queryByTestId('card-decline-form')).not.toBeInTheDocument();
      expect(screen.getByTestId('card-comment')).toHaveTextContent(baseProposal.comment ?? '');
      expect(screen.getByTestId('card-outcome')).toHaveTextContent(/^Declining • You$/);
    });

    describe('keyboard and screen reader access', () => {
      it('names the reasons as a radio group', async () => {
        renderContent({ onDismiss: jest.fn(), 'data-test-subj': 'card' });
        await userEvent.click(screen.getByTestId('card-dismiss'));

        const group = screen.getByRole('radiogroup', { name: 'Decline reason' });
        expect(within(group).getAllByRole('radio')).toHaveLength(6);
        within(group)
          .getAllByRole('radio')
          .forEach((radio) => expect(radio).toHaveAccessibleName());
      });

      it('moves focus to the checked reason when Decline is clicked', async () => {
        renderContent({ onDismiss: jest.fn(), 'data-test-subj': 'card' });
        await userEvent.click(screen.getByTestId('card-dismiss'));

        expect(screen.getByRole('radio', { name: 'Decline without a reason' })).toHaveFocus();
      });

      it('changes the reason with the arrow keys, then Tab reaches the detail, Cancel and Decline', async () => {
        renderContent({ onDismiss: jest.fn(), 'data-test-subj': 'card' });
        await userEvent.click(screen.getByTestId('card-dismiss'));

        await userEvent.keyboard('{ArrowDown}');
        expect(
          screen.getByRole('radio', { name: 'Already reported elsewhere (duplicate)' })
        ).toBeChecked();
        await userEvent.keyboard('{ArrowUp}');
        expect(screen.getByRole('radio', { name: 'Decline without a reason' })).toBeChecked();

        await userEvent.tab();
        expect(screen.getByTestId('card-decline-form-rationale')).toHaveFocus();
        await userEvent.tab();
        expect(screen.getByTestId('card-cancel-decline')).toHaveFocus();
        await userEvent.tab();
        expect(screen.getByTestId('card-confirm-decline')).toHaveFocus();
      });

      it('keeps focus inside the content after Cancel', async () => {
        renderContent({ onDismiss: jest.fn(), 'data-test-subj': 'card' });
        await userEvent.click(screen.getByTestId('card-dismiss'));
        await userEvent.click(screen.getByTestId('card-cancel-decline'));

        expect(screen.getByTestId('card-dismiss')).toBeInTheDocument();
        expect(document.body).not.toHaveFocus();
      });

      it('moves focus to the outcome banner when the focused footer button goes away', async () => {
        // Pending until the host reports the decline as in flight.
        const onDismiss = jest.fn(() => new Promise<void>(() => {}));
        const { rerender } = renderContent({ onDismiss, 'data-test-subj': 'card' });
        await userEvent.click(screen.getByTestId('card-dismiss'));
        await userEvent.click(screen.getByTestId('card-confirm-decline'));
        expect(screen.getByTestId('card-confirm-decline')).toHaveFocus();

        rerender(
          <ApprovalContent
            {...baseProps}
            onDismiss={onDismiss}
            isSubmitting="declining"
            data-test-subj="card"
          />
        );

        expect(screen.queryByTestId('card-confirm-decline')).not.toBeInTheDocument();
        expect(screen.getByTestId('card-outcome').parentElement).toHaveFocus();
      });

      it('leaves focus alone when it is somewhere else, as in the chat card', async () => {
        const onDismiss = jest.fn();
        const { rerender } = render(
          <>
            <input data-test-subj="chatInput" aria-label="Chat input" />
            <ApprovalContent {...baseProps} onDismiss={onDismiss} data-test-subj="card" />
          </>,
          { wrapper }
        );
        await userEvent.click(screen.getByRole('textbox', { name: 'Chat input' }));

        rerender(
          <>
            <input data-test-subj="chatInput" aria-label="Chat input" />
            <ApprovalContent
              {...baseProps}
              onDismiss={onDismiss}
              isSubmitting="applying"
              data-test-subj="card"
            />
          </>
        );

        expect(screen.getByTestId('card-outcome')).toBeInTheDocument();
        expect(screen.getByRole('textbox', { name: 'Chat input' })).toHaveFocus();
      });

      it('does not take focus when it mounts already decided', () => {
        renderContent({
          onDismiss: jest.fn(),
          proposal: { ...baseProposal, status: 'expired' },
          'data-test-subj': 'card',
        });

        expect(document.body).toHaveFocus();
      });
    });
  });

  describe('Copy', () => {
    it('copies the whole proposal as HTML and as text, and confirms it', async () => {
      jest.mocked(copy).mockReturnValue(true);
      renderContent({ proposal: { ...baseProposal, comment: 'Run:\n\n```\nblock 10.0.0.4\n```' } });

      // Enabled once the formatter has loaded, then copies within the click itself.
      await waitFor(() => expect(screen.getByTestId('approvalContent-copy')).toBeEnabled());
      fireEvent.click(screen.getByTestId('approvalContent-copy'));

      expect(copy).toHaveBeenCalledTimes(1);
      const [html, options] = jest.mocked(copy).mock.calls[0];
      expect(options?.format).toBe('text/html');
      expect(html).toContain('<strong>Block IP 10.0.0.4</strong>');
      expect(html).toContain('<pre><code>block 10.0.0.4\n</code></pre>');

      const setData = jest.fn();
      options?.onCopy?.({ setData });
      expect(setData).toHaveBeenCalledWith(
        'text/plain',
        expect.stringContaining('Block IP 10.0.0.4\n\nStatus: Needs review')
      );
      expect(await screen.findByRole('tooltip')).toHaveTextContent('Copied to clipboard');
    });

    it('says so when the browser refuses the copy', async () => {
      jest.mocked(copy).mockReturnValue(false);
      renderContent();

      await waitFor(() => expect(screen.getByTestId('approvalContent-copy')).toBeEnabled());
      fireEvent.click(screen.getByTestId('approvalContent-copy'));

      expect(await screen.findByRole('tooltip')).toHaveTextContent('Could not copy');
    });

    it('stays available once the proposal is decided', () => {
      renderContent({ proposal: { ...baseProposal, status: 'expired' } });

      expect(screen.getByTestId('approvalContent-copy')).toBeInTheDocument();
    });
  });
});
