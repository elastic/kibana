/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { waitFor, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CONNECTOR_ID } from '@kbn/connector-schemas/ssh_host';
import type { ConnectorFormSchema } from '@kbn/triggers-actions-ui-plugin/public';
import { ConnectorFormTestProvider, createAppMockRenderer } from '../lib/test_utils';
import SshHostConnectorFields from './ssh_host_connector_fields';

const hostKey = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFG4ZKuTCnwIXyom6hddbPV3LwgigrzvU2iokajlNtMa';

const connector = {
  id: 'ssh-1',
  name: 'SSH',
  isDeprecated: false,
  actionTypeId: CONNECTOR_ID,
  secrets: {
    username: 'dev',
    sshPrivateKey: 'private-key',
  },
  config: {
    host: '127.0.0.1:2222',
    authType: 'privateKey',
    hostKey,
    skipHostKeyVerification: false,
  },
} as ConnectorFormSchema;

describe('SshHostConnectorFields', () => {
  const renderForm = () => {
    const appMockRenderer = createAppMockRenderer();
    appMockRenderer.render(
      <ConnectorFormTestProvider connector={connector}>
        <SshHostConnectorFields readOnly={false} isEdit registerPreSubmitValidator={jest.fn()} />
      </ConnectorFormTestProvider>
    );
  };

  it('hides the host key while verification is skipped and keeps the value', async () => {
    renderForm();
    const hostKeyInput = screen.getByTestId('sshHostKeyInput');

    expect(hostKeyInput).toBeVisible();
    expect(hostKeyInput).toHaveValue(hostKey);

    await userEvent.click(screen.getByTestId('sshHostSkipHostKeyVerification'));

    await waitFor(() => {
      expect(screen.getByTestId('sshHostKeyInput')).not.toBeVisible();
    });
    expect(screen.getByTestId('sshHostKeyInput')).toHaveValue(hostKey);
    expect(screen.getByTestId('sshHostKeyModeCallout')).toHaveTextContent(
      'Host key verification is skipped'
    );

    await userEvent.click(screen.getByTestId('sshHostSkipHostKeyVerification'));

    await waitFor(() => {
      expect(screen.getByTestId('sshHostKeyInput')).toBeVisible();
    });
    expect(screen.getByTestId('sshHostKeyInput')).toHaveValue(hostKey);
  });
});
