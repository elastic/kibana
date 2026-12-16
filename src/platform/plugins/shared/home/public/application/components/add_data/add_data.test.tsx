/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { AddData } from './add_data';
import { shallowWithIntl } from '@kbn/test-jest-helpers';
import type { ApplicationStart } from '@kbn/core/public';
import type { AddIntegrationsModal } from '../../../services';
import { createAppNavigationHandler } from '../app_navigation_handler';

jest.mock('../app_navigation_handler', () => {
  return {
    createAppNavigationHandler: jest.fn(() => () => {}),
  };
});

jest.mock('../../kibana_services', () => ({
  getServices: jest.fn().mockReturnValue({
    trackUiMetric: jest.fn(),
    addDataService: {
      getCloudConnectStatusHook: jest.fn(() => () => ({
        isLoading: false,
        isCloudConnected: false,
      })),
      getAddIntegrationsModal: jest.fn(),
    },
    notifications: {
      tours: { isEnabled: jest.fn().mockReturnValue(true) },
    },
  }),
}));

beforeEach(() => {
  jest.clearAllMocks();
});

const applicationStartMock = {
  capabilities: { navLinks: { integrations: true } },
} as unknown as ApplicationStart;

const addBasePathMock = jest.fn((path: string) => (path ? path : 'path'));

const applicationWithCloudConnectMock = {
  capabilities: { navLinks: { integrations: true }, cloudConnect: { show: true } },
} as unknown as ApplicationStart;

describe('AddData', () => {
  test('render', () => {
    const component = shallowWithIntl(
      <AddData
        addBasePath={addBasePathMock}
        application={applicationStartMock}
        isDarkMode={false}
        isCloudEnabled={false}
      />
    );
    expect(component).toMatchSnapshot();
  });

  test('hides SetupCloudConnect when hideAnnouncements is true', () => {
    jest
      .requireMock('../../kibana_services')
      .getServices()
      .notifications.tours.isEnabled.mockReturnValueOnce(false);
    const component = shallowWithIntl(
      <AddData
        addBasePath={addBasePathMock}
        application={applicationWithCloudConnectMock}
        isDarkMode={false}
        isCloudEnabled={false}
      />
    );
    expect(component.find('SetupCloudConnect')).toHaveLength(0);
    expect(component.find('MoveData')).toHaveLength(1);
  });
});

let mockFinishNavigation: () => void = () => {};

describe('AddData Add integrations button', () => {
  const navigationHandler = jest.fn();
  const { addDataService } = jest.requireMock('../../kibana_services').getServices();

  const createModal = (isEnabled: boolean): AddIntegrationsModal => ({
    useIsEnabled: () => isEnabled,
    Component: ({ onClose, onNavigatingChange }) => (
      <div data-test-subj="mockAddIntegrationsModal">
        <button
          type="button"
          onClick={() => {
            onClose();
            onNavigatingChange(true);
            mockFinishNavigation = () => onNavigatingChange(false);
          }}
        >
          select
        </button>
        <button type="button" onClick={onClose}>
          close
        </button>
      </div>
    ),
  });

  const renderAddData = () =>
    render(
      <I18nProvider>
        <AddData
          addBasePath={addBasePathMock}
          application={applicationStartMock}
          isDarkMode={false}
          isCloudEnabled={true}
        />
      </I18nProvider>
    );

  beforeEach(() => {
    jest.mocked(createAppNavigationHandler).mockReturnValue(navigationHandler);
  });

  test('opens the Integrations app without a registered modal', () => {
    addDataService.getAddIntegrationsModal.mockReturnValue(undefined);
    renderAddData();

    fireEvent.click(screen.getByTestId('homeAddData'));

    expect(createAppNavigationHandler).toHaveBeenCalledWith('/app/integrations/browse');
    expect(navigationHandler).toHaveBeenCalled();
  });

  test('opens the Integrations app when the modal is disabled', () => {
    addDataService.getAddIntegrationsModal.mockReturnValue(createModal(false));
    renderAddData();

    fireEvent.click(screen.getByTestId('homeAddData'));

    expect(navigationHandler).toHaveBeenCalled();
    expect(screen.queryByTestId('mockAddIntegrationsModal')).not.toBeInTheDocument();
  });

  test('opens and closes the modal when it is enabled', () => {
    addDataService.getAddIntegrationsModal.mockReturnValue(createModal(true));
    renderAddData();

    fireEvent.click(screen.getByTestId('homeAddData'));

    expect(navigationHandler).not.toHaveBeenCalled();
    expect(screen.getByTestId('mockAddIntegrationsModal')).toBeInTheDocument();

    fireEvent.click(screen.getByText('close'));
    expect(screen.queryByTestId('mockAddIntegrationsModal')).not.toBeInTheDocument();
  });

  test('shows progress and blocks the button while a picked integration opens', () => {
    addDataService.getAddIntegrationsModal.mockReturnValue(createModal(true));
    renderAddData();

    fireEvent.click(screen.getByTestId('homeAddData'));
    fireEvent.click(screen.getByText('select'));

    expect(screen.queryByTestId('mockAddIntegrationsModal')).not.toBeInTheDocument();
    expect(screen.getByTestId('homeAddData')).toBeDisabled();

    act(() => mockFinishNavigation());
    expect(screen.getByTestId('homeAddData')).toBeEnabled();
  });
});
