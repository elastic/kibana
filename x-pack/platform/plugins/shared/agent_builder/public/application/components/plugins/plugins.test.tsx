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
import { EuiThemeProvider } from '@elastic/eui';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { useUiPrivileges } from '../../hooks/use_ui_privileges';
import { AgentBuilderPlugins } from './plugins';

jest.mock('../../hooks/use_ui_privileges', () => ({ useUiPrivileges: jest.fn() }));
jest.mock('./plugins_table', () => ({ AgentBuilderPluginsTable: () => null }));
jest.mock('./install_from_url_modal', () => ({
  InstallFromUrlModal: () => <div data-test-subj="installFromUrlModal" />,
}));
jest.mock('./upload_plugin_modal', () => ({
  UploadPluginModal: () => <div data-test-subj="uploadPluginModal" />,
}));

const renderPage = () =>
  render(
    <EuiThemeProvider>
      <IntlProvider locale="en">
        <MockAppHeaderProvider>
          <AgentBuilderPlugins />
        </MockAppHeaderProvider>
      </IntlProvider>
    </EuiThemeProvider>
  );

describe('AgentBuilderPlugins', () => {
  beforeEach(() => {
    jest.mocked(useUiPrivileges).mockReturnValue({ manageTools: true } as never);
  });

  it('renders the page title in the app header', () => {
    renderPage();
    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent('Plugins library');
  });

  it('hides the install action without the manageTools privilege', () => {
    jest.mocked(useUiPrivileges).mockReturnValue({ manageTools: false } as never);
    renderPage();
    expect(screen.queryByTestId('agentBuilderInstallPluginButton')).not.toBeInTheDocument();
  });

  it.each([
    ['agentBuilderInstallFromUrlMenuItem', 'installFromUrlModal'],
    ['agentBuilderUploadPluginMenuItem', 'uploadPluginModal'],
  ])('opens the matching modal from %s', async (menuItemTestId, modalTestId) => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByTestId('agentBuilderInstallPluginButton'));
    await user.click(await screen.findByTestId(menuItemTestId));

    expect(await screen.findByTestId(modalTestId)).toBeInTheDocument();
  });
});
