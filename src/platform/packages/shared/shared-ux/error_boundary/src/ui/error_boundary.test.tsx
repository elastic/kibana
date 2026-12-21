/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { render } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import React, { FC, PropsWithChildren } from 'react';
import { apm } from '@elastic/apm-rum';

import { BadComponent, ChunkLoadErrorComponent, getServicesMock } from '../../mocks';
import { KibanaErrorBoundaryServices } from '../../types';
import { KibanaErrorBoundaryDepsProvider } from '../services/error_boundary_services';
import { KibanaErrorService } from '../services/error_service';
import { KibanaErrorBoundary } from './error_boundary';
import { errorMessageStrings as strings } from './message_strings';

jest.mock('@elastic/apm-rum');

describe('<KibanaErrorBoundary>', () => {
  let services: KibanaErrorBoundaryServices;
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    services = getServicesMock();
    (apm.captureError as jest.Mock).mockClear();
  });

  const Template: FC<PropsWithChildren<unknown>> = ({ children }) => {
    return (
      <KibanaErrorBoundaryDepsProvider {...services}>
        <KibanaErrorBoundary>{children}</KibanaErrorBoundary>
      </KibanaErrorBoundaryDepsProvider>
    );
  };

  it('allow children to render when there is no error', () => {
    const inputText = 'Hello, beautiful world.';
    const res = render(<Template>{inputText}</Template>);
    expect(res.getByText(inputText)).toBeInTheDocument();
  });

  it('renders a "soft" callout when an unknown error is caught', async () => {
    const reloadSpy = jest.spyOn(services, 'onClickRefresh');

    const { findByTestId, findByText } = render(
      <Template>
        <ChunkLoadErrorComponent />
      </Template>
    );
    await userEvent.click(await findByTestId('clickForErrorBtn'));

    expect(await findByText(strings.page.callout.recoverable.title())).toBeVisible();
    expect(await findByText(strings.page.callout.recoverable.pageReloadButton())).toBeVisible();

    await userEvent.click(await findByTestId('errorBoundaryRecoverablePromptReloadBtn'));

    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it('renders a fatal callout when an unknown error is caught', async () => {
    const reloadSpy = jest.spyOn(services, 'onClickRefresh');

    const { findByTestId, findByText } = render(
      <Template>
        <BadComponent />
      </Template>
    );
    await userEvent.click(await findByTestId('clickForErrorBtn'));

    expect(await findByText(strings.page.callout.fatal.title())).toBeVisible();
    expect(await findByText(strings.page.callout.fatal.body())).toBeVisible();
    expect(await findByText(strings.page.callout.fatal.showDetailsButton())).toBeVisible();
    expect(await findByText(strings.page.callout.fatal.pageReloadButton())).toBeVisible();

    await userEvent.click(await findByTestId('errorBoundaryFatalPromptReloadBtn'));

    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it('captures the error event for telemetry', async () => {
    const mockDeps = {
      analytics: { reportEvent: jest.fn() },
    };
    services.errorService = new KibanaErrorService(mockDeps);

    const { findByTestId } = render(
      <Template>
        <BadComponent />
      </Template>
    );
    await userEvent.click(await findByTestId('clickForErrorBtn'));

    expect(mockDeps.analytics.reportEvent.mock.calls[0][0]).toBe('fatal-error-react');
    expect(mockDeps.analytics.reportEvent.mock.calls[0][1]).toMatchObject({
      component_name: 'BadComponent',
      error_message: 'Error: This is an error to show the test user!',
    });
  });

  it('captures component and error stack traces in telemetry', async () => {
    const mockDeps = {
      analytics: { reportEvent: jest.fn() },
    };
    services.errorService = new KibanaErrorService(mockDeps);

    const { findByTestId } = render(
      <Template>
        <BadComponent />
      </Template>
    );
    await userEvent.click(await findByTestId('clickForErrorBtn'));

    expect(
      mockDeps.analytics.reportEvent.mock.calls[0][1].component_stack.includes('at BadComponent')
    ).toBe(true);
    expect(
      mockDeps.analytics.reportEvent.mock.calls[0][1].error_stack.startsWith(
        'Error: This is an error to show the test user!'
      )
    ).toBe(true);
  });

  it('integrates with apm to capture the error', async () => {
    const { findByTestId } = render(
      <Template>
        <BadComponent />
      </Template>
    );
    (await findByTestId('clickForErrorBtn')).click();

    expect(apm.captureError).toHaveBeenCalledTimes(1);
    expect(apm.captureError).toHaveBeenCalledWith(
      new Error('This is an error to show the test user!'),
      { labels: { error_type: 'PageFatalReactError' } }
    );
  });

  it('copies the full error message and component stack to the clipboard', async () => {
    let copiedText = '';
    const originalExecCommand = document.execCommand;
    document.execCommand = jest.fn((command: string) => {
      if (command === 'copy') {
        copiedText = window.getSelection()?.toString() ?? '';
        return true;
      }
      return false;
    });

    try {
      const { findByRole, findByTestId } = render(
        <Template>
          <BadComponent />
        </Template>
      );
      await userEvent.click(await findByTestId('clickForErrorBtn'));
      await userEvent.click(await findByTestId('errorBoundaryFatalShowDetailsBtn'));

      const detailsText = (await findByTestId('errorBoundaryFatalDetailsErrorString')).textContent;
      const copyButton = await findByRole('button', {
        name: strings.details.copyToClipboardButton(),
      });
      await userEvent.click(copyButton);

      expect(copiedText).toBe(detailsText);
      expect(copiedText).toContain('Error: This is an error to show the test user!');
      expect(copiedText).toContain('The above error occurred in BadComponent:');
      expect(copiedText).toContain('at BadComponent');
    } finally {
      document.execCommand = originalExecCommand;
    }
  });
});
