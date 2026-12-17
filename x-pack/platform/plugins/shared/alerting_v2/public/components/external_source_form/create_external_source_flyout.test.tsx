/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH } from '@kbn/alerting-v2-constants';
import { applicationServiceMock } from '@kbn/core-application-browser-mocks';
import { CoreStart } from '@kbn/core-di-browser';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { notificationServiceMock } from '@kbn/core-notifications-browser-mocks';
import {
  ALERTING_V2_FEATURES,
  ALERTING_V2_UI_CAPABILITIES,
} from '../../../common/feature_privileges';
import { UserCapabilities } from '../../services/user_capabilities';
import { createDiTestWrapper } from '../../test_utils/di_test_wrapper';
import { CreateExternalSourceFlyout } from './create_external_source_flyout';

const ROTATE_TOKEN_PATH = '/internal/actions/connector/connector-1/_rotate_event_token';
const CREATED_SOURCE = { id: 'source-1', type: 'datadog', connector_id: 'connector-1' };

type User = ReturnType<typeof userEvent.setup>;

const renderFlyout = ({
  canWriteAlerts = true,
  canCreateConnectors = true,
}: { canWriteAlerts?: boolean; canCreateConnectors?: boolean } = {}) => {
  const http = httpServiceMock.createStartContract();
  const notifications = notificationServiceMock.createStartContract();
  const application = {
    ...applicationServiceMock.createStartContract(),
    capabilities: {
      navLinks: {},
      management: {},
      catalogue: {},
      [ALERTING_V2_FEATURES.alerts.id]: {
        [ALERTING_V2_UI_CAPABILITIES.alerts.all]: canWriteAlerts,
      },
      actions: { save: canCreateConnectors },
    },
  };
  const { Wrapper } = createDiTestWrapper((container) => {
    container.bind(CoreStart('http')).toConstantValue(http);
    container.bind(CoreStart('notifications')).toConstantValue(notifications);
    container.bind(CoreStart('application')).toConstantValue(application);
    container.bind(UserCapabilities).toConstantValue(new UserCapabilities(application));
  });
  const onClose = jest.fn();
  const onDone = jest.fn();

  render(<CreateExternalSourceFlyout onClose={onClose} onDone={onDone} />, { wrapper: Wrapper });

  return { http, notifications, onClose, onDone };
};

const selectDatadog = async (user: User) => {
  const typeInput = screen.getByTestId('externalSourceTypeInput');
  await user.click(within(typeInput).getByTestId('comboBoxSearchInput'));
  await user.click(await screen.findByRole('option', { name: 'Datadog' }));
};

const fillForm = async (
  user: User,
  { name, description }: { name: string; description?: string }
) => {
  await selectDatadog(user);
  await user.type(screen.getByTestId('externalSourceNameInput'), name);
  if (description) {
    await user.type(screen.getByTestId('externalSourceDescriptionInput'), description);
  }
};

describe('CreateExternalSourceFlyout', () => {
  it('keeps Connect disabled until the type and name are filled in', async () => {
    const user = userEvent.setup();
    renderFlyout();

    expect(screen.getByTestId('externalSourceSubmitButton')).toBeDisabled();

    await selectDatadog(user);
    expect(screen.getByTestId('externalSourceSubmitButton')).toBeDisabled();

    await user.type(screen.getByTestId('externalSourceNameInput'), 'Production Datadog');
    expect(screen.getByTestId('externalSourceSubmitButton')).toBeEnabled();
  });

  it('creates the source, mints the ingest token and shows the credentials', async () => {
    const user = userEvent.setup();
    const { http, notifications, onClose, onDone } = renderFlyout();
    http.post
      .mockResolvedValueOnce(CREATED_SOURCE)
      .mockResolvedValueOnce({ ingest_token: 'secret-token' });

    await fillForm(user, { name: 'Production Datadog', description: 'Owned by SRE' });
    await user.click(screen.getByRole('radio', { name: /Signals/ }));
    await user.click(screen.getByTestId('externalSourceSubmitButton'));

    expect(await screen.findByTestId('externalSourceIngestToken')).toHaveValue('secret-token');
    expect(http.post).toHaveBeenCalledTimes(2);
    expect(http.post).toHaveBeenNthCalledWith(1, ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH, {
      body: JSON.stringify({
        type: 'datadog',
        kind: 'signal',
        metadata: { name: 'Production Datadog', description: 'Owned by SRE' },
      }),
    });
    expect(http.post).toHaveBeenNthCalledWith(2, ROTATE_TOKEN_PATH);
    expect(screen.getByTestId('externalSourceFlyoutTitle')).toHaveTextContent(
      'Connect your source'
    );
    expect(screen.getByTestId('externalSourceWebhookUrl')).toHaveValue(
      '/api/actions/events/.datadog/connector-1'
    );
    expect(notifications.toasts.addError).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('externalSourceDoneButton'));

    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('stays on the form and mints no token when the source cannot be created', async () => {
    const user = userEvent.setup();
    const { http, notifications, onDone } = renderFlyout();
    http.post.mockRejectedValueOnce(new Error('Bad request'));

    await fillForm(user, { name: 'Production Datadog' });
    await user.click(screen.getByTestId('externalSourceSubmitButton'));

    await waitFor(() =>
      expect(notifications.toasts.addError).toHaveBeenCalledWith(expect.any(Error), {
        title: 'Failed to create the external source',
      })
    );
    expect(http.post).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('externalSourceCredentials')).not.toBeInTheDocument();
    expect(screen.getByTestId('externalSourceNameInput')).toHaveValue('Production Datadog');
    expect(screen.getByTestId('externalSourceSubmitButton')).toBeEnabled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('keeps the created source and lets the user retry when minting the token fails', async () => {
    const user = userEvent.setup();
    const { http, notifications } = renderFlyout();
    http.post
      .mockResolvedValueOnce(CREATED_SOURCE)
      .mockRejectedValueOnce(new Error('Rotation failed'))
      .mockResolvedValueOnce({ ingest_token: 'second-token' });

    await fillForm(user, { name: 'Production Datadog' });
    await user.click(screen.getByTestId('externalSourceSubmitButton'));

    expect(await screen.findByTestId('externalSourceTokenMissing')).toBeInTheDocument();
    expect(notifications.toasts.addError).toHaveBeenCalledWith(expect.any(Error), {
      title: 'Failed to generate the ingest token',
    });

    await user.click(screen.getByTestId('externalSourceGenerateToken'));

    expect(await screen.findByTestId('externalSourceIngestToken')).toHaveValue('second-token');
    expect(screen.queryByTestId('externalSourceTokenMissing')).not.toBeInTheDocument();
    expect(http.post).toHaveBeenCalledTimes(3);
    expect(http.post).toHaveBeenNthCalledWith(3, ROTATE_TOKEN_PATH);
  });

  it('lists the missing privileges and blocks the form', () => {
    renderFlyout({ canWriteAlerts: false, canCreateConnectors: false });

    const callout = screen.getByTestId('externalSourceMissingPrivileges');
    expect(callout).toHaveTextContent('Alerts: All');
    expect(callout).toHaveTextContent('Actions and Connectors: All');
    expect(screen.getByTestId('externalSourceNameInput')).toBeDisabled();
    expect(screen.getByTestId('externalSourceSubmitButton')).toBeDisabled();
  });

  it('lists only the privilege that is missing', () => {
    renderFlyout({ canWriteAlerts: true, canCreateConnectors: false });

    const callout = screen.getByTestId('externalSourceMissingPrivileges');
    expect(callout).toHaveTextContent('Actions and Connectors: All');
    expect(callout).not.toHaveTextContent('Alerts: All');
  });

  it('shows no privileges callout for a user who has both privileges', () => {
    renderFlyout();

    expect(screen.queryByTestId('externalSourceMissingPrivileges')).not.toBeInTheDocument();
  });

  it('closes without reporting a created source when cancelled', async () => {
    const user = userEvent.setup();
    const { onClose, onDone } = renderFlyout();

    await user.click(screen.getByTestId('externalSourceCancelButton'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });
});
