/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { NIGHTSHIFT_UI_PRIVILEGES } from '@kbn/nightshift-shared';
import { useStartInvestigation } from '../../../data/investigations/use_start_investigation';
import { useKibana } from '../../../hooks/use_kibana';
import { StartInvestigationBox } from './start_investigation_box';

jest.mock('../../../data/investigations/use_start_investigation');
jest.mock('../../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));

let mockServiceAccount: { isLoading: boolean; isSuccess: boolean; data?: object };
jest.mock('../../../data/service_accounts/use_investigator_service_account', () => ({
  ...jest.requireActual('../../../data/service_accounts/use_investigator_service_account'),
  useInvestigatorServiceAccount: () => mockServiceAccount,
}));

const mockUseKibana = useKibana as jest.Mock;
const mockUseStartInvestigation = useStartInvestigation as jest.Mock;
const startInvestigation = jest.fn();

const SET_UP = { installed: true, enabled: true, bound: true, serviceAccountsEnabled: true };
const NOT_SET_UP = { installed: false, enabled: null, serviceAccountsEnabled: true };

const renderBox = ({
  canManage = true,
  status = SET_UP,
}: { canManage?: boolean; status?: object } = {}) => {
  mockServiceAccount = { isLoading: false, isSuccess: true, data: status };
  mockUseKibana.mockReturnValue({
    services: {
      application: {
        capabilities: {
          nightshift: {
            [NIGHTSHIFT_UI_PRIVILEGES.show]: true,
            [NIGHTSHIFT_UI_PRIVILEGES.manage]: canManage,
          },
        },
      },
      nightshiftInvestigations: { investigationsClient: { fetch: jest.fn() } },
    },
  });
  return render(
    <I18nProvider>
      <StartInvestigationBox />
    </I18nProvider>
  );
};

const getInput = () => screen.getByTestId('nightshiftHomepageV2StartInvestigationInput');

describe('StartInvestigationBox', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseStartInvestigation.mockReturnValue({ startInvestigation, isStarting: false });
  });

  it.each([
    ['the space is not set up', { status: NOT_SET_UP }],
    ['the user cannot manage nightshift', { canManage: false }],
  ])('is hidden when %s', (_, options) => {
    renderBox(options);

    expect(screen.queryByTestId('nightshiftHomepageV2StartInvestigation')).not.toBeInTheDocument();
  });

  it('starts an investigation with the trimmed question and clears it once started', () => {
    renderBox();

    fireEvent.change(getInput(), { target: { value: '  Why is checkout slow?  ' } });
    fireEvent.keyDown(getInput(), { key: 'Enter', ctrlKey: true });
    expect(startInvestigation).toHaveBeenCalledWith('Why is checkout slow?');

    const [{ onStarted }] = mockUseStartInvestigation.mock.lastCall;
    act(() => onStarted('investigation-1'));
    expect(getInput()).toHaveValue('');
  });
});
