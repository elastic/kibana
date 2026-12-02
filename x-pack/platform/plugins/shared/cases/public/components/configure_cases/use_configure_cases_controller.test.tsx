/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';

import { OBSERVABLE_TYPE_AGENT_ID } from '../../../common/constants/observables';
import { TestProviders } from '../../common/mock';
import { useGetCaseConfiguration } from '../../containers/configure/use_get_case_configuration';
import { usePersistConfiguration } from '../../containers/configure/use_persist_configuration';
import { useGetActionTypes } from '../../containers/configure/use_action_types';
import { useGetSupportedActionConnectors } from '../../containers/configure/use_get_supported_action_connectors';
import { useLicense } from '../../common/use_license';
import {
  useActionTypesResponse,
  useCaseConfigureResponse,
  useConnectorsResponse,
  usePersistConfigurationMockResponse,
} from './__mock__';
import { toObservableTypeRows } from '../observable_types/observable_type_rows';
import { useConfigureCasesController } from './use_configure_cases_controller';

jest.mock('../../common/lib/kibana');
jest.mock('../../containers/configure/use_get_supported_action_connectors');
jest.mock('../../containers/configure/use_get_case_configuration');
jest.mock('../../containers/configure/use_persist_configuration');
jest.mock('../../containers/configure/use_action_types');
jest.mock('../../common/use_license');

const useGetCaseConfigurationMock = useGetCaseConfiguration as jest.Mock;
const usePersistConfigurationMock = usePersistConfiguration as jest.Mock;
const useGetActionTypesMock = useGetActionTypes as jest.Mock;
const useGetConnectorsMock = useGetSupportedActionConnectors as jest.Mock;
const useLicenseMock = useLicense as jest.Mock;

describe('useConfigureCasesController', () => {
  const persistCaseConfigure = jest.fn();
  const customType = { key: 'employee-id', label: 'Employee ID' };
  const storedSettings = [
    { key: OBSERVABLE_TYPE_AGENT_ID.key, paths: [{ path: 'agent.id', enabled: false }] },
  ];

  beforeEach(() => {
    jest.clearAllMocks();

    useGetActionTypesMock.mockReturnValue(useActionTypesResponse);
    useGetConnectorsMock.mockReturnValue(useConnectorsResponse);
    useLicenseMock.mockReturnValue({
      isAtLeastGold: () => true,
      isAtLeastPlatinum: () => true,
    });
    usePersistConfigurationMock.mockReturnValue({
      ...usePersistConfigurationMockResponse,
      mutate: persistCaseConfigure,
    });
    useGetCaseConfigurationMock.mockReturnValue({
      ...useCaseConfigureResponse,
      data: {
        ...useCaseConfigureResponse.data,
        id: 'config-id',
        version: 'config-version',
        observableTypes: [customType],
        observableTypeSettings: storedSettings,
      },
    });
  });

  it('returns the stored observable type settings', () => {
    const { result } = renderHook(() => useConfigureCasesController(), { wrapper: TestProviders });

    expect(result.current.observableTypeSettings).toEqual(storedSettings);
  });

  it('saves the observable types and the settings of the rows in one request', () => {
    const { result } = renderHook(() => useConfigureCasesController(), { wrapper: TestProviders });
    const rows = toObservableTypeRows({
      observableTypes: [customType],
      observableTypeSettings: [
        ...storedSettings,
        { key: 'employee-id', paths: [{ path: 'user.employee_id', enabled: true }] },
      ],
    });

    act(() => {
      result.current.onSaveObservableTypeRows(rows);
    });

    expect(persistCaseConfigure).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'config-id',
        version: 'config-version',
        observableTypes: [customType],
        observableTypeSettings: [
          ...storedSettings,
          { key: 'employee-id', paths: [{ path: 'user.employee_id', enabled: true }] },
        ],
      })
    );
  });

  it('saves an empty settings list when every row has its defaults', () => {
    const { result } = renderHook(() => useConfigureCasesController(), { wrapper: TestProviders });
    const rows = toObservableTypeRows({ observableTypes: [], observableTypeSettings: [] });

    act(() => {
      result.current.onSaveObservableTypeRows(rows);
    });

    expect(persistCaseConfigure).toHaveBeenCalledWith(
      expect.objectContaining({ observableTypes: [], observableTypeSettings: [] })
    );
  });

  it('does not send the settings when the user deletes a custom type', () => {
    const { result } = renderHook(() => useConfigureCasesController(), { wrapper: TestProviders });

    act(() => {
      result.current.onDeleteObservableType('employee-id');
    });

    const [[request]] = persistCaseConfigure.mock.calls;
    expect(request.observableTypes).toEqual([]);
    expect(request).not.toHaveProperty('observableTypeSettings');
  });
});
