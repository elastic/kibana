/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Mock } from 'vitest';
import React from 'react';
import type { ActionConnector } from '@kbn/triggers-actions-ui-plugin/public/types';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { showEuiComboBoxOptions } from '@elastic/eui/lib/test/rtl';
import { useAlertsDataView } from '@kbn/alerts-ui-shared/src/common/hooks/use_alerts_data_view';
import { useApplication } from '../../../common/lib/kibana/use_application';
import { CasesParamsFields } from './cases_params';
import { useKibana } from '../../../common/lib/kibana/kibana_react';
import { createStartServicesMock } from '../../../common/lib/kibana/kibana_react.mock';
import { useGetAllCaseConfigurations } from '../../../containers/configure/use_get_all_case_configurations';
import { useGetAllCaseConfigurationsResponse } from '../../configure_cases/__mock__';
import { templatesConfigurationMock } from '../../../containers/mock';
import * as utils from '../../../containers/configure/utils';
import { ATTACK_DISCOVERY_SCHEDULES_ALERT_TYPE_ID } from '@kbn/elastic-assistant-common';
import { createMockActionConnector } from '@kbn/alerts-ui-shared/src/common/test_utils/connector.mock';
import { MAX_OPEN_CASES_DEFAULT_MAXIMUM } from '../../../../common/constants';
import { KibanaServices } from '../../../common/lib/kibana/services';
import { useLicense } from '../../../common/use_license';

vi.mock('@kbn/alerts-ui-shared/src/common/hooks/use_alerts_data_view');
vi.mock('../../../common/lib/kibana/use_application');
vi.mock('../../../common/lib/kibana/kibana_react');
vi.mock('../../../common/use_license');
vi.mock('../../../containers/configure/use_get_all_case_configurations');
vi.mock('../../templates_v2/hooks/use_get_templates', () => {
  const mockedModule = {
    useGetTemplates: (...args: unknown[]) => mockUseGetTemplates(...args),
  };
  return { ...mockedModule, default: mockedModule };
});

// Mock TemplateSelectorV2 to control its onChange callback in isolation tests.
// Use requireActual so the real findV2Template implementation is available to cases_params.tsx.
vi.mock('./template_selector_v2', async () => {
  const mockedModule = {
    ...(await vi.importActual('./template_selector_v2')),
    TemplateSelectorV2: ({
      onChange,
      isDisabled,
      templateId,
    }: {
      onChange: (p: { templateId: string | null; templateVersion: string | null }) => void;
      isDisabled?: boolean;
      templateId: string | null;
    }) => (
      <button
        type="button"
        data-test-subj="cases-connector-template-v2-select"
        disabled={isDisabled}
        onClick={() => onChange({ templateId: 'tmpl-v2', templateVersion: '1' })}
      >
        {`V2 Selector templateId=${templateId}`}
      </button>
    ),
  };
  return { ...mockedModule, default: mockedModule };
});

const mockUseGetTemplates = vi.fn().mockReturnValue({ data: { templates: [] }, isLoading: false });

const useKibanaMock = vi.mocked(useKibana);
const useAlertsDataViewMock = vi.mocked(useAlertsDataView);
const useApplicationMock = useApplication as Mock;
const useGetAllCaseConfigurationsMock = useGetAllCaseConfigurations as Mock;
const useLicenseMock = useLicense as Mock;

const actionParams = {
  subAction: 'run',
  subActionParams: {
    timeWindow: '6w',
    reopenClosedCases: false,
    groupingBy: [],
  },
};

const connector: ActionConnector = createMockActionConnector({
  id: 'test',
  actionTypeId: '.test',
  name: 'Test',
});

const editAction = vi.fn();
const defaultProps = {
  actionConnector: connector,
  actionParams,
  editAction,
  errors: { 'subActionParams.timeWindow.size': [] },
  index: 0,
  producerId: 'test',
};

describe('CasesParamsFields renders', () => {
  let user: UserEvent;

  beforeAll(() => {
    vi.useFakeTimers();
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    // Workaround for timeout via https://github.com/testing-library/user-event/issues/833#issuecomment-1171452841
    user = userEvent.setup({
      advanceTimers: vi.advanceTimersByTime,
      pointerEventsCheck: 0,
    });
    useApplicationMock.mockReturnValueOnce({ appId: 'management' });
    useLicenseMock.mockReturnValue({
      isAtLeastGold: () => true,
      isAtLeastPlatinum: () => true,
    });
    useAlertsDataViewMock.mockReturnValue({
      isLoading: false,
      dataView: {
        title: '.alerts-test',
        fields: [
          {
            name: 'host.ip',
            type: 'ip',
            aggregatable: true,
            searchable: true,
          },
          {
            name: 'host.geo.location',
            type: 'geo_point',
            aggregatable: false,
            searchable: true,
          },
        ],
      },
    });
    useGetAllCaseConfigurationsMock.mockImplementation(() => useGetAllCaseConfigurationsResponse);
    useKibanaMock.mockReturnValue({
      services: {
        ...createStartServicesMock(),
        uiSettings: {
          get: vi.fn().mockReturnValue(MAX_OPEN_CASES_DEFAULT_MAXIMUM),
        },
        data: { dataViews: {} },
      },
    } as unknown as ReturnType<typeof useKibana>);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('all params fields are rendered', async () => {
    render(<CasesParamsFields {...defaultProps} />);

    expect(await screen.findByTestId('group-by-alert-field-combobox')).toBeInTheDocument();
    expect(await screen.findByTestId('time-window-size-input')).toBeInTheDocument();
    expect(await screen.findByTestId('time-window-unit-select')).toBeInTheDocument();
    expect(await screen.findByTestId('create-case-template-select')).toBeInTheDocument();
    expect(await screen.findByTestId('reopen-case')).toBeInTheDocument();
    expect(screen.queryByTestId('auto-push-case')).not.toBeInTheDocument();
    expect(await screen.findByTestId('maximum-case-to-open-input')).toBeInTheDocument();
  });

  it('renders loading state of grouping by fields correctly', async () => {
    useAlertsDataViewMock.mockReturnValue({ isLoading: true });
    render(<CasesParamsFields {...defaultProps} />);

    expect(await screen.findByRole('progressbar')).toBeInTheDocument();
  });

  it('disables dropdown when loading grouping by fields', async () => {
    useAlertsDataViewMock.mockReturnValue({ isLoading: true });
    render(<CasesParamsFields {...defaultProps} />);

    expect(await screen.findByRole('progressbar')).toBeInTheDocument();
    expect(await screen.findByTestId('comboBoxSearchInput')).toBeDisabled();
  });

  it('when subAction undefined, sets to default', () => {
    const newProps = {
      ...defaultProps,
      actionParams: {},
    };
    render(<CasesParamsFields {...newProps} />);

    expect(editAction.mock.calls[0][1]).toEqual('run');
  });

  it('when subActionParams undefined, sets to default', () => {
    const newProps = {
      ...defaultProps,
      actionParams: {
        subAction: 'run',
      },
    };
    render(<CasesParamsFields {...newProps} />);
    expect(editAction.mock.calls[0][1]).toEqual({
      timeWindow: '7d',
      reopenClosedCases: false,
      groupingBy: [],
      templateId: null,
      templateVersion: null,
    });
  });

  it('If timeWindow has errors, form row is invalid', async () => {
    const newProps = {
      ...defaultProps,
      errors: { timeWindow: ['error'] },
    };

    render(<CasesParamsFields {...newProps} />);

    expect(await screen.findByText('error')).toBeInTheDocument();
  });

  it('renders the default maximum amount of cases correctly', async () => {
    render(<CasesParamsFields {...defaultProps} />);

    const maximumCasesInput = await screen.findByTestId('maximum-case-to-open-input');
    expect(maximumCasesInput).toHaveValue(5);

    // set to the maximum
    fireEvent.change(maximumCasesInput, { target: { value: '20' } });
    expect(editAction.mock.calls[0][1].maximumCasesToOpen).toEqual(20);
    expect(maximumCasesInput).toBeValid();

    // set to an invalid value
    fireEvent.change(maximumCasesInput, { target: { value: '22' } });
    expect(maximumCasesInput).toBeInvalid();
  });

  it('uses the configured advanced setting ceiling for the maximum amount of cases', async () => {
    useKibanaMock.mockReturnValue({
      services: {
        ...createStartServicesMock(),
        uiSettings: {
          get: vi.fn().mockReturnValue(30),
        },
        data: { dataViews: {} },
      },
    } as unknown as ReturnType<typeof useKibana>);

    render(<CasesParamsFields {...defaultProps} />);

    expect(
      await screen.findByText('Set the maximum amount of cases to be opened. (Max 30)')
    ).toBeInTheDocument();

    const maximumCasesInput = await screen.findByTestId('maximum-case-to-open-input');
    fireEvent.change(maximumCasesInput, { target: { value: '30' } });
    expect(maximumCasesInput).toBeValid();

    fireEvent.change(maximumCasesInput, { target: { value: '31' } });
    expect(maximumCasesInput).toBeInvalid();
  });

  describe('UI updates', () => {
    it('renders grouping by field options', async () => {
      render(<CasesParamsFields {...defaultProps} />);

      await user.click(await screen.findByTestId('group-by-alert-field-combobox'));

      await showEuiComboBoxOptions();

      expect(await screen.findByText('host.ip')).toBeInTheDocument();

      expect(screen.queryByText('host.geo.location')).not.toBeInTheDocument();
    });

    it('renders the auto push case option correctly', async () => {
      useGetAllCaseConfigurationsMock.mockImplementation(() => ({
        ...useGetAllCaseConfigurationsResponse,
        data: [
          {
            ...useGetAllCaseConfigurationsResponse.data[0],
            templates: templatesConfigurationMock,
          },
        ],
      }));

      const props = {
        ...defaultProps,
        producerId: 'siem',
        actionParams: {
          subAction: 'run',
          subActionParams: {
            ...actionParams.subActionParams,
            templateId: templatesConfigurationMock[3].key,
          },
        },
      };

      render(<CasesParamsFields {...props} />);

      const autoPushCase = await screen.findByTestId('auto-push-case');
      expect(autoPushCase).not.toBeChecked();

      // click and observe update
      await user.click(autoPushCase);
      expect(editAction.mock.calls[0][1].autoPushCase).toEqual(true);
    });

    it('updates grouping by field', async () => {
      render(<CasesParamsFields {...defaultProps} />);

      await user.click(await screen.findByTestId('group-by-alert-field-combobox'));

      await showEuiComboBoxOptions();

      expect(await screen.findByText('host.ip')).toBeInTheDocument();

      await user.click(await screen.findByText('host.ip'));

      expect(editAction.mock.calls[0][1].groupingBy).toEqual(['host.ip']);
    });

    it('updates grouping by field by search', async () => {
      useAlertsDataViewMock.mockReturnValue({
        isLoading: false,
        dataView: {
          title: '.alerts-test',
          fields: [
            {
              name: 'host.ip',
              type: 'ip',
              aggregatable: true,
              searchable: true,
            },
            {
              name: 'host.geo.location',
              type: 'geo_point',
              aggregatable: false,
              searchable: true,
            },
            {
              name: 'alert.name',
              type: 'string',
              aggregatable: true,
              searchable: true,
            },
          ],
        },
      });

      render(<CasesParamsFields {...defaultProps} />);

      await user.click(await screen.findByTestId('group-by-alert-field-combobox'));

      await showEuiComboBoxOptions();

      await user.type(await screen.findByTestId('comboBoxSearchInput'), 'alert.name{enter}');

      expect(editAction.mock.calls[0][1].groupingBy).toEqual(['alert.name']);
    });

    it('shows an error when the typed grouping by field does not match any field', async () => {
      render(<CasesParamsFields {...defaultProps} />);

      await user.click(await screen.findByTestId('group-by-alert-field-combobox'));

      await showEuiComboBoxOptions();

      await user.type(await screen.findByTestId('comboBoxSearchInput'), 'foobar');

      expect(
        await screen.findByText('Invalid field. Select a field from the list.')
      ).toBeInTheDocument();
    });

    it('renders default template correctly', async () => {
      render(<CasesParamsFields {...defaultProps} />);

      expect(await screen.findByTestId('create-case-template-select')).toBeInTheDocument();
      expect(await screen.findByText('No template selected')).toBeInTheDocument();
    });

    it('renders selected templates correctly', async () => {
      useGetAllCaseConfigurationsMock.mockImplementation(() => ({
        ...useGetAllCaseConfigurationsResponse,
        data: [
          {
            ...useGetAllCaseConfigurationsResponse.data[0],
            templates: templatesConfigurationMock,
          },
        ],
      }));

      const newProps = {
        ...defaultProps,
        producerId: 'siem',
        actionParams: {
          subAction: 'run',
          subActionParams: {
            ...actionParams.subActionParams,
            templateId: templatesConfigurationMock[1].key,
          },
        },
      };

      render(<CasesParamsFields {...newProps} />);

      expect(await screen.findByTestId('create-case-template-select')).toBeInTheDocument();
      expect(await screen.findByText(templatesConfigurationMock[1].name)).toBeInTheDocument();
    });

    it('renders security templates if the project is serverless security', async () => {
      useKibanaMock.mockReturnValue({
        services: {
          ...createStartServicesMock(),
          // simulate a serverless security project
          cloud: { isServerlessEnabled: true, serverless: { projectType: 'security' } },
          data: { dataViews: {} },
        },
      } as unknown as ReturnType<typeof useKibana>);

      const configuration = {
        ...useGetAllCaseConfigurationsResponse.data[0],
        templates: templatesConfigurationMock,
      };
      useGetAllCaseConfigurationsMock.mockImplementation(() => ({
        ...useGetAllCaseConfigurationsResponse,
        data: [configuration],
      }));
      const getConfigurationByOwnerSpy = vi
        .spyOn(utils, 'getConfigurationByOwner')
        .mockImplementation(() => configuration);

      const observabilityOwnedRule = {
        ...defaultProps,
        // these two would normally produce an observability owner
        producerId: 'observability',
        featureId: 'observability',
        actionParams: {
          subAction: 'run',
          subActionParams: {
            ...actionParams.subActionParams,
            templateId: templatesConfigurationMock[1].key,
          },
        },
      };

      render(<CasesParamsFields {...observabilityOwnedRule} />);

      expect(getConfigurationByOwnerSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          // the security owner was forced
          owner: 'securitySolution',
        })
      );

      getConfigurationByOwnerSpy.mockRestore();
    });

    it('renders observability templates if the project is serverless observability', async () => {
      useKibanaMock.mockReturnValue({
        services: {
          ...createStartServicesMock(),
          // simulate a observability security project
          cloud: { isServerlessEnabled: true, serverless: { projectType: 'observability' } },
          data: { dataViews: {} },
        },
      } as unknown as ReturnType<typeof useKibana>);

      const configuration = {
        ...useGetAllCaseConfigurationsResponse.data[0],
        templates: templatesConfigurationMock,
      };
      useGetAllCaseConfigurationsMock.mockImplementation(() => ({
        ...useGetAllCaseConfigurationsResponse,
        data: [configuration],
      }));
      const getConfigurationByOwnerSpy = vi
        .spyOn(utils, 'getConfigurationByOwner')
        .mockImplementation(() => configuration);

      const securityOwnedRule = {
        ...defaultProps,
        // these two would normally produce a security owner
        producerId: 'securitySolution',
        featureId: 'securitySolution',
        actionParams: {
          subAction: 'run',
          subActionParams: {
            ...actionParams.subActionParams,
            templateId: templatesConfigurationMock[1].key,
          },
        },
      };

      render(<CasesParamsFields {...securityOwnedRule} />);

      expect(getConfigurationByOwnerSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          // the observability owner was forced
          owner: 'observability',
        })
      );

      getConfigurationByOwnerSpy.mockRestore();
    });

    it('updates template correctly', async () => {
      useGetAllCaseConfigurationsMock.mockReturnValueOnce({
        ...useGetAllCaseConfigurationsResponse,
        data: [
          {
            ...useGetAllCaseConfigurationsResponse.data[0],
            templates: templatesConfigurationMock,
          },
        ],
      });

      const selectedTemplate = templatesConfigurationMock[4];
      const newProps = { ...defaultProps, producerId: 'siem' };

      render(<CasesParamsFields {...newProps} />);

      await user.selectOptions(
        screen.getByTestId('create-case-template-select'),
        selectedTemplate.name
      );

      expect(editAction.mock.calls[0][1].templateId).toEqual(selectedTemplate.key);
      expect(await screen.findByText(selectedTemplate.name)).toBeInTheDocument();
    });

    it('updates time window size', async () => {
      render(<CasesParamsFields {...defaultProps} />);

      // There seems to be a bug with userEvent v14 and input[type=number]
      // where it's not able to clear the input value, so falling back to fireEvent.

      const timeWindowSizeInput = await screen.findByTestId('time-window-size-input');

      expect(timeWindowSizeInput).toBeInTheDocument();
      expect(timeWindowSizeInput).toHaveValue(6);

      fireEvent.change(timeWindowSizeInput, { target: { value: '5' } });

      expect(editAction.mock.calls[0][1].timeWindow).toEqual('5w');
    });

    it('updates time window unit', async () => {
      render(<CasesParamsFields {...defaultProps} />);

      expect(await screen.findByTestId('time-window-unit-select')).toBeInTheDocument();

      fireEvent.change(await screen.findByTestId('time-window-unit-select'), {
        target: { value: 'd' },
      });

      expect(editAction.mock.calls[0][1].timeWindow).toEqual('6d');
    });

    it('renders time window warning', async () => {
      const { rerender } = render(<CasesParamsFields {...defaultProps} />);

      expect(screen.queryByTestId('show-time-window-warning')).not.toBeInTheDocument();

      const updatedProps = {
        ...defaultProps,
        actionParams: {
          ...defaultProps.actionParams,
          subActionParams: { ...defaultProps.actionParams.subActionParams, timeWindow: '10m' },
        },
      };

      rerender(<CasesParamsFields {...updatedProps} />);

      expect(await screen.findByTestId('show-time-window-warning')).toBeInTheDocument();
    });

    it('updates reopenClosedCases', async () => {
      render(<CasesParamsFields {...defaultProps} />);

      expect(await screen.findByTestId('reopen-case')).toBeInTheDocument();

      await user.click(await screen.findByTestId('reopen-case'));

      expect(editAction.mock.calls[0][1].reopenClosedCases).toEqual(true);
    });

    it('renders the extract observables select', async () => {
      render(<CasesParamsFields {...defaultProps} producerId="siem" />);

      expect(await screen.findByTestId('extract-observables-select')).toBeInTheDocument();
    });

    it('defaults extract observables to "Use space default"', async () => {
      render(<CasesParamsFields {...defaultProps} producerId="siem" />);

      const select = await screen.findByTestId('extract-observables-select');
      expect((select as HTMLSelectElement).value).toBe('inherit');
    });

    it('labels "Use space default" with the resolved value when it is on', async () => {
      render(<CasesParamsFields {...defaultProps} producerId="siem" />);

      const select = await screen.findByTestId('extract-observables-select');
      expect(within(select).getByText('Use space default (On)')).toBeInTheDocument();
    });

    it('labels "Use space default" with the resolved value when it is off', async () => {
      useGetAllCaseConfigurationsMock.mockImplementation(() => ({
        ...useGetAllCaseConfigurationsResponse,
        data: [
          {
            ...useGetAllCaseConfigurationsResponse.data[0],
            extractObservables: false,
          },
        ],
      }));

      render(<CasesParamsFields {...defaultProps} producerId="siem" />);

      const select = await screen.findByTestId('extract-observables-select');
      expect(within(select).getByText('Use space default (Off)')).toBeInTheDocument();
    });

    it('updates extractObservables to true when "On" is selected', async () => {
      render(<CasesParamsFields {...defaultProps} producerId="siem" />);

      const select = await screen.findByTestId('extract-observables-select');
      await user.selectOptions(select, 'on');

      expect(editAction.mock.calls[0][1].extractObservables).toEqual(true);
    });

    it('updates extractObservables to false when "Off" is selected', async () => {
      render(<CasesParamsFields {...defaultProps} producerId="siem" />);

      const select = await screen.findByTestId('extract-observables-select');
      await user.selectOptions(select, 'off');

      expect(editAction.mock.calls[0][1].extractObservables).toEqual(false);
    });

    it('updates extractObservables to null when "Use space default" is selected', async () => {
      const propsWithOverride = {
        ...defaultProps,
        producerId: 'siem',
        actionParams: {
          ...defaultProps.actionParams,
          subActionParams: {
            ...defaultProps.actionParams.subActionParams,
            extractObservables: true,
          },
        },
      };

      render(<CasesParamsFields {...propsWithOverride} />);

      const select = await screen.findByTestId('extract-observables-select');
      await user.selectOptions(select, 'inherit');

      expect(editAction.mock.calls[0][1].extractObservables).toEqual(null);
    });

    it('hides the select for an owner that disables observables', async () => {
      const observabilityOwnedRule = {
        ...defaultProps,
        producerId: 'observability',
        featureId: 'observability',
      };

      render(<CasesParamsFields {...observabilityOwnedRule} />);

      expect(await screen.findByTestId('time-window-size-input')).toBeInTheDocument();
      expect(screen.queryByTestId('extract-observables-select')).not.toBeInTheDocument();
    });

    it('hides the select for an owner that does not auto-extract by default (Stack)', async () => {
      const stackOwnedRule = {
        ...defaultProps,
        producerId: 'stackAlerts',
        featureId: 'stackAlerts',
      };

      render(<CasesParamsFields {...stackOwnedRule} />);

      expect(await screen.findByTestId('time-window-size-input')).toBeInTheDocument();
      expect(screen.queryByTestId('extract-observables-select')).not.toBeInTheDocument();
    });

    it('hides the select below a Platinum license', async () => {
      useLicenseMock.mockReturnValue({
        isAtLeastGold: () => true,
        isAtLeastPlatinum: () => false,
      });

      render(<CasesParamsFields {...defaultProps} producerId="siem" />);

      expect(await screen.findByTestId('time-window-size-input')).toBeInTheDocument();
      expect(screen.queryByTestId('extract-observables-select')).not.toBeInTheDocument();
    });
  });

  describe('Attack Discovery', () => {
    it('does not render `group by` component', async () => {
      const newProps = {
        ...defaultProps,
        ruleTypeId: ATTACK_DISCOVERY_SCHEDULES_ALERT_TYPE_ID,
      };
      render(<CasesParamsFields {...newProps} />);

      expect(screen.queryByTestId('group-by-alert-field-combobox')).not.toBeInTheDocument();
    });

    it('does not render `time window` component', async () => {
      const newProps = {
        ...defaultProps,
        ruleTypeId: ATTACK_DISCOVERY_SCHEDULES_ALERT_TYPE_ID,
      };
      render(<CasesParamsFields {...newProps} />);

      expect(screen.queryByTestId('time-window-size-input')).not.toBeInTheDocument();
      expect(screen.queryByTestId('time-window-unit-select')).not.toBeInTheDocument();
    });

    it('does not render `reopen case` component', async () => {
      const newProps = {
        ...defaultProps,
        ruleTypeId: ATTACK_DISCOVERY_SCHEDULES_ALERT_TYPE_ID,
      };
      render(<CasesParamsFields {...newProps} />);

      expect(screen.queryByTestId('reopen-case')).not.toBeInTheDocument();
    });

    it('renders disabled `template selector` component', async () => {
      const newProps = {
        ...defaultProps,
        ruleTypeId: ATTACK_DISCOVERY_SCHEDULES_ALERT_TYPE_ID,
      };
      render(<CasesParamsFields {...newProps} />);

      const templateSelectorComponent = await screen.findByTestId('create-case-template-select');

      expect(templateSelectorComponent).toBeInTheDocument();
      expect(templateSelectorComponent).toBeDisabled();
    });

    it('shows attack discovery explanation tooltip', async () => {
      const newProps = {
        ...defaultProps,
        ruleTypeId: ATTACK_DISCOVERY_SCHEDULES_ALERT_TYPE_ID,
      };
      render(<CasesParamsFields {...newProps} />);

      await user.hover(await screen.findByTestId('create-case-template-select'));

      expect(await screen.findByTestId('case-action-attack-discovery-tooltip')).toBeTruthy();
      expect(
        await screen.findByText(
          'Attack Discovery Schedules fully manage Case actions, automatically filling in all fields for new Cases.'
        )
      ).toBeInTheDocument();
    });
  });

  describe('Templates v2 (templates.enabled=true)', () => {
    const enableTemplatesV2 = () =>
      vi
        .spyOn(KibanaServices, 'getConfig')
        .mockReturnValue({ templates: { enabled: true } } as ReturnType<
          typeof KibanaServices.getConfig
        >);

    afterEach(() => {
      vi.restoreAllMocks();
      mockUseGetTemplates.mockReturnValue({ data: { templates: [] }, isLoading: false });
    });

    it('renders the v2 template selector when templates.enabled is true', async () => {
      enableTemplatesV2();
      render(<CasesParamsFields {...defaultProps} />);

      expect(await screen.findByTestId('cases-connector-template-v2-select')).toBeInTheDocument();
      expect(screen.queryByTestId('create-case-template-select')).not.toBeInTheDocument();
    });

    it('does not render auto-push checkbox when v2 template has no connector', async () => {
      enableTemplatesV2();
      mockUseGetTemplates.mockReturnValue({
        data: {
          templates: [
            {
              templateId: 'tmpl-v2',
              definition: 'title: Test',
              definitionString: 'title: Test',
            },
          ],
        },
        isLoading: false,
      });
      const props = {
        ...defaultProps,
        actionParams: {
          ...actionParams,
          subActionParams: { ...actionParams.subActionParams, templateId: 'tmpl-v2' },
        },
      };
      render(<CasesParamsFields {...props} />);

      expect(screen.queryByTestId('auto-push-case')).not.toBeInTheDocument();
    });

    it('renders auto-push checkbox when v2 template has a connector', async () => {
      enableTemplatesV2();
      const definitionString = [
        'connector:',
        '  type: .jira',
        '  id: jira-connector-id',
        '  fields: null',
      ].join('\n');
      mockUseGetTemplates.mockReturnValue({
        data: {
          templates: [{ templateId: 'tmpl-v2', definition: definitionString, definitionString }],
        },
        isLoading: false,
      });
      const props = {
        ...defaultProps,
        actionParams: {
          ...actionParams,
          subActionParams: { ...actionParams.subActionParams, templateId: 'tmpl-v2' },
        },
      };
      render(<CasesParamsFields {...props} />);

      expect(await screen.findByTestId('auto-push-case')).toBeInTheDocument();
    });

    it('renders auto-push checkbox for a legacy v1 key bridged to a v2 template with connector', async () => {
      enableTemplatesV2();
      const definitionString = [
        'connector:',
        '  type: .jira',
        '  id: jira-connector-id',
        '  fields: null',
      ].join('\n');
      mockUseGetTemplates.mockReturnValue({
        data: {
          templates: [
            {
              templateId: 'tmpl-v2-uuid',
              legacyKey: 'legacy-key-1',
              definition: definitionString,
              definitionString,
            },
          ],
        },
        isLoading: false,
      });
      const props = {
        ...defaultProps,
        actionParams: {
          ...actionParams,
          // Rule still stores the pre-migration v1 key, not the v2 UUID
          subActionParams: { ...actionParams.subActionParams, templateId: 'legacy-key-1' },
        },
      };
      render(<CasesParamsFields {...props} />);

      expect(await screen.findByTestId('auto-push-case')).toBeInTheDocument();
    });

    it('writes templateId and templateVersion when onChange fires on v2 selector', async () => {
      enableTemplatesV2();
      render(<CasesParamsFields {...defaultProps} />);

      await user.click(await screen.findByTestId('cases-connector-template-v2-select'));

      const lastCall = editAction.mock.calls[editAction.mock.calls.length - 1];
      expect(lastCall[1].templateId).toBe('tmpl-v2');
      expect(lastCall[1].templateVersion).toBe('1');
    });

    it('shows v2 selector (disabled) for attack discovery rules when templates.enabled is true', async () => {
      enableTemplatesV2();
      const newProps = {
        ...defaultProps,
        ruleTypeId: ATTACK_DISCOVERY_SCHEDULES_ALERT_TYPE_ID,
      };
      render(<CasesParamsFields {...newProps} />);

      const templateSelect = await screen.findByTestId('cases-connector-template-v2-select');
      expect(templateSelect).toBeInTheDocument();
      expect(templateSelect).toBeDisabled();
    });
  });
});
