/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { EuiProvider } from '@elastic/eui';
import { SettingsSection } from './settings_section';
import type { SettingsSectionProps } from './settings_section';

const renderSection = (props: Partial<SettingsSectionProps> = {}) =>
  render(
    <EuiProvider>
      <IntlProvider locale="en">
        <SettingsSection
          currentInstructions=""
          showWorkflowSection
          workflowIds={[]}
          postExecutionWorkflowIds={[]}
          canEditAgent
          onOpenEditFlyout={jest.fn()}
          {...props}
        />
      </IntlProvider>
    </EuiProvider>
  );

describe('SettingsSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Custom instructions card', () => {
    it('makes the "Add instructions" button the only control when there are no instructions', async () => {
      const onOpenEditFlyout = jest.fn();

      renderSection({ onOpenEditFlyout });

      expect(screen.queryByRole('button', { name: 'Custom instructions' })).not.toBeInTheDocument();

      await userEvent.click(screen.getByTestId('agentOverviewAddInstructionsLink'));

      expect(onOpenEditFlyout).toHaveBeenCalledTimes(1);
    });

    it('does not make the card clickable when instructions are set', () => {
      renderSection({ currentInstructions: 'Be concise.' });

      expect(screen.queryByTestId('agentOverviewAddInstructionsLink')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Custom instructions' })).not.toBeInTheDocument();
    });
  });
});
