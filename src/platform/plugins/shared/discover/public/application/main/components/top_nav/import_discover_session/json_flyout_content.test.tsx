/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import {
  DISCOVER_SESSION_API_BASE_PATH,
  DISCOVER_SESSION_API_VERSION,
  DISCOVER_SESSION_INTERNAL_API_BASE_PATH,
  DISCOVER_SESSION_INTERNAL_API_VERSION,
} from '../../../../../../common/constants';
import { useDiscoverServices } from '../../../../../hooks/use_discover_services';
import { ImportDiscoverSessionJsonFlyoutContent } from './json_flyout_content';

jest.mock('../../../../../hooks/use_discover_services');

const mockHttpPost = jest.fn();

jest.mocked(useDiscoverServices).mockReturnValue({
  application: { getUrlForApp: () => '/app/management/kibana/objects' },
  http: { post: mockHttpPost },
  notifications: { toasts: { addDanger: jest.fn() } },
} as unknown as ReturnType<typeof useDiscoverServices>);

const SESSION_DATA = { title: 'My session', description: '', tabs: [] };
const SESSION_FILE = new File([JSON.stringify(SESSION_DATA)], 'session.json', {
  type: 'application/json',
});

describe('ImportDiscoverSessionJsonFlyoutContent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHttpPost.mockImplementation(async (path: string) =>
      path === DISCOVER_SESSION_API_BASE_PATH
        ? { id: 'new-id', data: SESSION_DATA }
        : { data: SESSION_DATA }
    );
  });

  it('validates the file on the server and creates the session through the public API', async () => {
    const user = userEvent.setup();
    const onImportSuccess = jest.fn();
    const closeFlyout = jest.fn();

    renderWithI18n(
      <ImportDiscoverSessionJsonFlyoutContent
        closeFlyout={closeFlyout}
        onImportSuccess={onImportSuccess}
        titleId="import-discover-session-title"
      />
    );

    await user.upload(screen.getByTestId('importDiscoverSessionJsonFilePicker'), SESSION_FILE);

    await waitFor(() =>
      expect(screen.getByTestId('importDiscoverSessionJsonImportButton')).toBeEnabled()
    );
    expect(mockHttpPost).toHaveBeenCalledWith(
      `${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/_sanitize_import`,
      {
        version: DISCOVER_SESSION_INTERNAL_API_VERSION,
        body: JSON.stringify(SESSION_DATA),
        signal: expect.any(AbortSignal),
      }
    );

    await user.click(screen.getByTestId('importDiscoverSessionJsonImportButton'));

    await waitFor(() =>
      expect(mockHttpPost).toHaveBeenCalledWith(DISCOVER_SESSION_API_BASE_PATH, {
        version: DISCOVER_SESSION_API_VERSION,
        body: JSON.stringify(SESSION_DATA),
      })
    );
    expect(closeFlyout).toHaveBeenCalled();
    expect(onImportSuccess).toHaveBeenCalledWith('new-id', 'My session');
  });
});
