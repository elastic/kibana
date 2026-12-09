/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { waitForEuiPopoverOpen } from '@elastic/eui/es/test/rtl';
import type { AccessPolicyResponse } from '@kbn/ols-ui';
import type { AppMockRenderer } from '../../test_utils';
import { createAppMockRenderer } from '../../test_utils';
import { ConnectorAccessSection } from './connector_access_section';

const POLICY: AccessPolicyResponse = {
  enabled: true,
  general_access: ['none', 'use', 'edit'],
  default_general_access: 'use',
  entry_access: ['use'],
  operations: { view: { access: 'view' }, execute: { access: 'use' }, edit: { access: 'edit' } },
};

describe('ConnectorAccessSection', () => {
  let appMockRenderer: AppMockRenderer;
  const onChange = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    appMockRenderer = createAppMockRenderer();
    appMockRenderer.coreStart.http.post = jest.fn().mockResolvedValue({ users: [] });
  });

  it('shows access controls and named entries', () => {
    appMockRenderer.render(
      <ConnectorAccessSection
        policy={POLICY}
        value={{
          general: { access: 'none' },
          entries: [
            { type: 'user', id: 'u_alice', access: 'use' },
            { type: 'service_account', id: 'kibana/svc', access: 'use' },
          ],
        }}
        onChange={onChange}
      />
    );

    expect(screen.getByTestId('accessPanelGeneralAccess')).toHaveTextContent(
      'Only people with access'
    );
    expect(screen.getByText('General access')).toBeInTheDocument();
    expect(screen.getByTestId('accessPanelEntryLevel-u_alice')).toHaveTextContent('Can run');
  });

  it('reports general access changes', async () => {
    appMockRenderer.render(
      <ConnectorAccessSection
        policy={POLICY}
        value={{ general: { access: 'use' }, entries: [] }}
        onChange={onChange}
      />
    );
    expect(screen.getByTestId('connectorAccessSection')).toHaveTextContent(
      'Everyone in this space can run'
    );

    await userEvent.click(screen.getByTestId('accessPanelGeneralAccess'));
    await waitForEuiPopoverOpen();
    await userEvent.click(screen.getByTestId('accessPanelGeneralAccessOption-none'));

    expect(onChange).toHaveBeenCalledWith({ general: { access: 'none' }, entries: [] });
  });

  it('offers no service account field and suggests connector principals', async () => {
    appMockRenderer.render(
      <ConnectorAccessSection
        policy={POLICY}
        value={{ general: { access: 'use' }, entries: [] }}
        onChange={onChange}
      />
    );

    expect(screen.queryByTestId('accessPanelServiceAccountInput')).not.toBeInTheDocument();
    // The picker searches once the name has 3 characters, not counting spaces.
    await userEvent.type(
      within(screen.getByTestId('accessPanelPrincipalPicker')).getByRole('combobox'),
      'ali'
    );
    await waitFor(() =>
      expect(appMockRenderer.coreStart.http.post).toHaveBeenCalledWith(
        '/internal/security/ols/action/_suggest_principals',
        expect.anything()
      )
    );
  });

  it('disables the editor while saving', () => {
    appMockRenderer.render(
      <ConnectorAccessSection
        policy={POLICY}
        value={{ general: { access: 'use' }, entries: [] }}
        onChange={onChange}
        isDisabled
      />
    );

    expect(
      within(screen.getByTestId('accessPanelPrincipalPicker')).getByRole('combobox')
    ).toBeDisabled();
  });
});
