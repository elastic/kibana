/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';

import { CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS } from '../../../../common/services/cloud_connectors/test_subjects';
import type { VerifyCloudConnectorIacKeyResponse } from '../../../../common/types/rest_spec/cloud_connector';

import { IacKeyCheckCallout, IacKeyCheckUpdatedCallout } from './iac_key_check_callout';

const renderWithIntl = (element: React.ReactElement) =>
  render(<I18nProvider>{element}</I18nProvider>);

const baseProps = {
  onUpdateStack: jest.fn(),
  isUpdating: false,
};

// A stack on record: without it the callout offers no Update, since there is nothing to update.
const STACK_ARN = 'arn:aws:cloudformation:us-east-1:123:stack/my-stack/abc';

describe('IacKeyCheckCallout', () => {
  beforeEach(() => jest.clearAllMocks());

  it('renders null when result.matches is true', () => {
    const { container } = renderWithIntl(
      <IacKeyCheckCallout
        {...baseProps}
        result={{ matches: true, outcome: 'matches', integrations: [] }}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders null when result has no reason', () => {
    const { container } = renderWithIntl(
      <IacKeyCheckCallout
        {...baseProps}
        result={{ matches: false, outcome: 'key_unavailable', integrations: [] }}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders no_key exactly like key_mismatch and never mentions the static template', () => {
    // Team decision: one message per surface; a missing key blocks like a mismatched one.
    renderWithIntl(
      <IacKeyCheckCallout
        {...baseProps}
        result={{
          matches: false,
          reason: 'no_key',
          outcome: 'no_key',
          integrations: [],
          deploymentId: STACK_ARN,
        }}
      />
    );
    expect(screen.getByText('CloudFormation stack update required')).toBeInTheDocument();
    // One message whether inputs were added or removed: the role must grant exactly what they need.
    expect(screen.getByText(/needs have changed/)).toBeInTheDocument();
    expect(screen.getByText(/grants only what the enabled inputs need/)).toBeInTheDocument();
    expect(screen.queryByText(/static/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/continue without updating/i)).not.toBeInTheDocument();
    expect(
      screen.getByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.UPDATE_STACK_BUTTON)
    ).toBeInTheDocument();
  });

  it('names "this integration" in bold for a single integration by default', () => {
    renderWithIntl(
      <IacKeyCheckCallout
        {...baseProps}
        result={{
          matches: false,
          reason: 'key_mismatch',
          outcome: 'key_mismatch',
          integrations: [],
        }}
      />
    );
    const bold = screen.getByText('this integration');
    expect(bold.tagName).toBe('STRONG');
  });

  it('names "these integrations" when the check covers several', () => {
    renderWithIntl(
      <IacKeyCheckCallout
        {...baseProps}
        integrationCount={3}
        result={{
          matches: false,
          reason: 'key_mismatch',
          outcome: 'key_mismatch',
          integrations: [],
        }}
      />
    );
    const bold = screen.getByText('these integrations');
    expect(bold.tagName).toBe('STRONG');
    expect(screen.queryByText('this integration')).not.toBeInTheDocument();
  });

  it('offers no Update and sends the user to the identity details when the stack ARN is unknown', () => {
    // Without the ARN the only link Kibana could build creates a new stack and a new role the
    // identity does not use, so the block stays until the ARN is recorded from the flyout.
    renderWithIntl(
      <IacKeyCheckCallout
        {...baseProps}
        result={{
          matches: false,
          reason: 'key_mismatch',
          outcome: 'key_mismatch',
          integrations: [],
        }}
      />
    );
    expect(screen.getByText(/stack ARN for this identity isn't recorded/i)).toBeInTheDocument();
    expect(
      screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.UPDATE_STACK_BUTTON)
    ).not.toBeInTheDocument();
  });

  it('hides the no-deployment-id note and offers Update when deploymentId is present', () => {
    renderWithIntl(
      <IacKeyCheckCallout
        {...baseProps}
        result={{
          matches: false,
          reason: 'key_mismatch',
          outcome: 'key_mismatch',
          integrations: [],
          deploymentId: STACK_ARN,
        }}
      />
    );
    expect(
      screen.queryByText(/stack ARN for this identity isn't recorded/i)
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.UPDATE_STACK_BUTTON)
    ).toBeInTheDocument();
  });

  it('calls onUpdateStack when the Update button is clicked', async () => {
    const onUpdateStack = jest.fn();
    renderWithIntl(
      <IacKeyCheckCallout
        {...baseProps}
        onUpdateStack={onUpdateStack}
        result={{
          matches: false,
          reason: 'key_mismatch',
          outcome: 'key_mismatch',
          integrations: [],
          deploymentId: STACK_ARN,
        }}
      />
    );
    await userEvent.click(
      screen.getByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.UPDATE_STACK_BUTTON)
    );
    expect(onUpdateStack).toHaveBeenCalledTimes(1);
  });

  describe('launched state', () => {
    const mismatch: VerifyCloudConnectorIacKeyResponse = {
      matches: false,
      reason: 'key_mismatch',
      outcome: 'key_mismatch',
      integrations: [],
      deploymentId: STACK_ARN,
    };

    it('switches to the launched copy on key_mismatch once the update has been launched', () => {
      renderWithIntl(<IacKeyCheckCallout {...baseProps} result={mismatch} updateLaunched />);

      expect(screen.getByText('CloudFormation stack update opened')).toBeInTheDocument();
      expect(
        screen.getByText(/Apply the update in the AWS console, then continue/)
      ).toBeInTheDocument();
      expect(screen.queryByText('CloudFormation stack update required')).not.toBeInTheDocument();
    });

    it('says it is waiting for the report while the launched stack has not reported', () => {
      renderWithIntl(
        <IacKeyCheckCallout {...baseProps} result={mismatch} updateLaunched isWaitingForReport />
      );

      expect(
        screen.getByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.WAITING_FOR_REPORT)
      ).toHaveTextContent('Waiting for CloudFormation to report the updated stack');
      expect(
        screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.REPORT_UNWATCHED)
      ).not.toBeInTheDocument();
    });

    it('offers to stop waiting while the report is awaited, and only then', async () => {
      const onStopWaiting = jest.fn();
      const { rerender } = renderWithIntl(
        <IacKeyCheckCallout
          {...baseProps}
          result={mismatch}
          updateLaunched
          isWaitingForReport
          onStopWaiting={onStopWaiting}
        />
      );

      await userEvent.click(
        screen.getByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.STOP_WAITING_BUTTON)
      );
      expect(onStopWaiting).toHaveBeenCalledTimes(1);

      rerender(
        <I18nProvider>
          <IacKeyCheckCallout
            {...baseProps}
            result={mismatch}
            updateLaunched
            onStopWaiting={onStopWaiting}
          />
        </I18nProvider>
      );
      expect(
        screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.STOP_WAITING_BUTTON)
      ).not.toBeInTheDocument();
    });

    it('says a late report still counts once the wait for it has ended', () => {
      renderWithIntl(
        <IacKeyCheckCallout {...baseProps} result={mismatch} updateLaunched isReportUnwatched />
      );

      expect(
        screen.getByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.REPORT_UNWATCHED)
      ).toHaveTextContent(
        'No longer waiting for CloudFormation to report. An update applied later is still recorded on this identity when the stack reports it.'
      );
      expect(
        screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.WAITING_FOR_REPORT)
      ).not.toBeInTheDocument();
    });

    it('keeps the Update button available to relaunch', async () => {
      const onUpdateStack = jest.fn();
      renderWithIntl(
        <IacKeyCheckCallout
          {...baseProps}
          onUpdateStack={onUpdateStack}
          result={mismatch}
          updateLaunched
        />
      );

      await userEvent.click(
        screen.getByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.UPDATE_STACK_BUTTON)
      );
      expect(onUpdateStack).toHaveBeenCalledTimes(1);
    });
  });

  describe('updated state', () => {
    it('says the stack was updated and what the role now grants, counting the integrations', () => {
      const { rerender } = renderWithIntl(<IacKeyCheckUpdatedCallout />);

      const callout = screen.getByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.UPDATED_CALLOUT);
      expect(callout).toHaveTextContent('CloudFormation stack updated');
      expect(callout).toHaveTextContent('now grants what this integration needs');

      rerender(
        <I18nProvider>
          <IacKeyCheckUpdatedCallout integrationCount={3} />
        </I18nProvider>
      );
      expect(callout).toHaveTextContent('now grants what these integrations need');
    });
  });

  // An edit that keeps its identity and inputs saves whatever the check says.
  describe('optional update', () => {
    const mismatch: VerifyCloudConnectorIacKeyResponse = {
      matches: false,
      reason: 'key_mismatch',
      outcome: 'key_mismatch',
      integrations: [],
      deploymentId: STACK_ARN,
    };

    it('says an update is available, that Save works, and what can fail until it is applied', () => {
      renderWithIntl(<IacKeyCheckCallout {...baseProps} result={mismatch} isUpdateOptional />);

      expect(screen.getByText('CloudFormation stack update available')).toBeInTheDocument();
      expect(screen.getByText(/You can save\./)).toBeInTheDocument();
      expect(
        screen.getByText(/Collection for the affected inputs can fail until the stack is updated/)
      ).toBeInTheDocument();
      expect(screen.queryByText('CloudFormation stack update required')).not.toBeInTheDocument();
      expect(screen.queryByText(/then complete setup/)).not.toBeInTheDocument();
      expect(
        screen.getByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.UPDATE_STACK_BUTTON)
      ).toBeInTheDocument();
    });

    it('points to the identity details without asking to come back when the stack ARN is unknown', () => {
      renderWithIntl(
        <IacKeyCheckCallout
          {...baseProps}
          result={{ ...mismatch, deploymentId: undefined }}
          isUpdateOptional
        />
      );

      expect(
        screen.getByText(/Add the stack ARN from the identity's details in Fleet/)
      ).toBeInTheDocument();
      expect(screen.queryByText(/come back to complete setup/)).not.toBeInTheDocument();
    });

    it('keeps the launched copy once the update has been launched', () => {
      renderWithIntl(
        <IacKeyCheckCallout {...baseProps} result={mismatch} isUpdateOptional updateLaunched />
      );

      expect(screen.getByText('CloudFormation stack update opened')).toBeInTheDocument();
    });
  });
});
