/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react';
import { EuiFlyout, EuiProvider } from '@elastic/eui';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import {
  SANDBOX_ALERT_ACTIONS_MENU_TEST_ID,
  SANDBOX_ALERT_FLYOUT_TEST_ID,
  SANDBOX_ALERT_TAKE_ACTION_TEST_ID,
  SandboxAlertFlyout,
} from './sandbox_alert_flyout';
import { SANDBOX_ALERTS } from './data';

jest.mock('../../shared/components/expandable_section', () => ({
  ExpandableSection: ({
    title,
    children,
    'data-test-subj': dataTestSubj,
  }: {
    title: string;
    children: React.ReactNode;
    'data-test-subj'?: string;
  }) => (
    <section data-test-subj={dataTestSubj}>
      <h3>{title}</h3>
      {children}
    </section>
  ),
}));

const [HIGH, MEDIUM] = [
  SANDBOX_ALERTS[0],
  SANDBOX_ALERTS.find(({ severity }) => severity === 'Medium')!,
];

const renderFlyout = (alert = HIGH) =>
  render(
    <EuiProvider>
      <IntlProvider locale="en">
        <EuiFlyout onClose={jest.fn()} aria-label="test">
          <SandboxAlertFlyout alert={alert} />
        </EuiFlyout>
      </IntlProvider>
    </EuiProvider>
  );

describe('<SandboxAlertFlyout />', () => {
  it('shows the rule as the title, with the date and Alert and severity badges', () => {
    const { getByTestId, getByRole } = renderFlyout();

    expect(getByRole('heading', { name: HIGH.rule, level: 2 })).toBeInTheDocument();
    expect(getByTestId('sandboxAlertDate')).toHaveTextContent('2026');
    expect(getByTestId('sandboxAlertTypeBadge')).toHaveTextContent('Alert');
    expect(getByTestId('sandboxAlertSeverity')).toHaveTextContent(HIGH.severity);
  });

  it('is marked as not a real alert: stripes on top and a short disclaimer', () => {
    const { getByTestId } = renderFlyout();

    expect(getByTestId('sandboxAlertStripes')).toBeInTheDocument();
    expect(getByTestId('sandboxAlertsDisclaimer')).toHaveTextContent(
      'Detonation alerts were raised on the lab VM, not in your environment.'
    );
  });

  it('shows the status and the risk score of the severity, read only', () => {
    const { getByTestId } = renderFlyout();
    expect(getByTestId('sandboxAlertSummary')).toHaveTextContent(HIGH.status);
    expect(getByTestId('sandboxAlertSummary')).toHaveTextContent('73');
  });

  it('gives a Medium alert a Medium risk score', () => {
    const { getByTestId } = renderFlyout(MEDIUM);

    expect(getByTestId('sandboxAlertSummary')).toHaveTextContent('47');
  });

  it('has no assignees, notes or status change', () => {
    const { queryByText, queryByRole, getByTestId } = renderFlyout();

    expect(getByTestId('sandboxAlertSummary')).not.toHaveTextContent(/assignees|notes/i);
    expect(queryByText(/add note/i)).not.toBeInTheDocument();
    expect(queryByRole('button', { name: /open|acknowledged|closed/i })).not.toBeInTheDocument();
  });

  it('describes what happened and lists the highlighted fields', () => {
    const { getByTestId } = renderFlyout();

    expect(getByTestId('sandboxAlertDescription')).toHaveTextContent(HIGH.description);
    expect(getByTestId('sandboxAlertHighlightedFields')).toHaveTextContent(HIGH.process);
    expect(getByTestId('sandboxAlertHighlightedFields')).toHaveTextContent(HIGH.technique);
  });

  it('has a Take action menu that says Actions TBD', async () => {
    const { getByTestId, queryByTestId, findByTestId } = renderFlyout();
    expect(queryByTestId(SANDBOX_ALERT_ACTIONS_MENU_TEST_ID)).not.toBeInTheDocument();

    fireEvent.click(getByTestId(SANDBOX_ALERT_TAKE_ACTION_TEST_ID));

    expect(await findByTestId(SANDBOX_ALERT_ACTIONS_MENU_TEST_ID)).toHaveTextContent('Actions TBD');
    expect(getByTestId('sandboxAlertActionsTbd')).toHaveAttribute('aria-disabled', 'true');
  });

  it('is the header of the flyout', () => {
    const { getByTestId } = renderFlyout();

    expect(getByTestId(SANDBOX_ALERT_FLYOUT_TEST_ID)).toHaveTextContent(HIGH.rule);
  });
});
