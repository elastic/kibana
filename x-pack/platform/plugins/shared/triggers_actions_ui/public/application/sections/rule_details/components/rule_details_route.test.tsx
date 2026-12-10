/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import * as React from 'react';
import { v4 as uuidv4 } from 'uuid';
import { shallow } from 'enzyme';
import { mountWithIntl, nextTick } from '@kbn/test-jest-helpers';
import { act } from 'react-dom/test-utils';
import { createMemoryHistory, createLocation } from 'history';
import { ToastsApi } from '@kbn/core/public';
import { RuleDetailsRoute, getRuleData } from './rule_details_route';
import { Rule } from '../../../../types';
import { CenterJustifiedSpinner } from '../../../components/center_justified_spinner';
import { spacesPluginMock } from '@kbn/spaces-plugin/public/mocks';
import { useKibana } from '../../../../common/lib/kibana';
jest.mock('../../../../common/lib/kibana');

jest.mock('@kbn/response-ops-rule-form/src/common/apis/fetch_ui_config', () => ({
  fetchUiConfig: jest
    .fn()
    .mockResolvedValue({ minimumScheduleInterval: { value: '1m', enforce: false } }),
}));

jest.mock('../../../../common/get_experimental_features', () => ({
  getIsExperimentalFeatureEnabled: jest.fn().mockReturnValue(true),
}));

describe('rule_details_route', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const spacesMock = spacesPluginMock.createStartContract();
  async function setup() {
    const useKibanaMock = useKibana as jest.Mocked<typeof useKibana>;
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useKibanaMock().services.spaces = spacesMock;
  }

  it('render a loader while fetching data', () => {
    const rule = mockRule();
    const { resolveRule } = mockApis();
    resolveRule.mockReturnValueOnce(new Promise(() => {}));

    expect(
      shallow(
        <RuleDetailsRoute {...mockRouterProps(rule)} {...{ ...mockApis(), resolveRule }} />
      ).containsMatchingElement(<CenterJustifiedSpinner />)
    ).toBeTruthy();
  });

  it('redirects to another page if fetched rule is an aliasMatch', async () => {
    await setup();
    const rule = mockRule();
    const { resolveRule } = mockApis();

    resolveRule.mockImplementationOnce(async () => ({
      ...rule,
      id: 'new_id',
      outcome: 'aliasMatch',
      alias_target_id: rule.id,
      alias_purpose: 'savedObjectConversion',
    }));
    const wrapper = mountWithIntl(
      <RuleDetailsRoute {...mockRouterProps(rule)} {...{ ...mockApis(), resolveRule }} />
    );
    await act(async () => {
      await nextTick();
      wrapper.update();
    });
    expect(resolveRule).toHaveBeenCalledWith(rule.id);
    expect((spacesMock as any).ui.redirectLegacyUrl).toHaveBeenCalledWith({
      path: 'insightsAndAlerting/triggersActions/rule/new_id',
      aliasPurpose: 'savedObjectConversion',
      objectNoun: 'rule',
    });
  });

  it('shows warning callout if fetched rule is a conflict', async () => {
    await setup();
    const rule = mockRule();
    const ruleType = {
      id: rule.ruleTypeId,
      name: 'type name',
      authorizedConsumers: ['consumer'],
    };
    const { loadRuleTypes, loadActionTypes, resolveRule } = mockApis();

    loadRuleTypes.mockImplementationOnce(async () => [ruleType]);
    loadActionTypes.mockImplementation(async () => []);
    resolveRule.mockImplementationOnce(async () => ({
      ...rule,
      id: 'new_id',
      outcome: 'conflict',
      alias_target_id: rule.id,
    }));
    const wrapper = mountWithIntl(
      <RuleDetailsRoute
        {...mockRouterProps(rule)}
        {...{ ...mockApis(), loadRuleTypes, loadActionTypes, resolveRule }}
      />
    );
    await act(async () => {
      await nextTick();
      wrapper.update();
    });

    expect(resolveRule).toHaveBeenCalledWith(rule.id);
    expect((spacesMock as any).ui.components.getLegacyUrlConflict).toHaveBeenCalledWith({
      currentObjectId: 'new_id',
      objectNoun: 'rule',
      otherObjectId: rule.id,
      otherObjectPath: `insightsAndAlerting/triggersActions/rule/${rule.id}`,
    });
  });

  it('shows a permission prompt if the user is not authorized to read the rule', async () => {
    await setup();
    const rule = mockRule();
    const { resolveRule } = mockApis();
    resolveRule.mockRejectedValueOnce(
      mockHttpFetchError(403, 'Unauthorized by "consumer" to get ".noop" rule')
    );
    const wrapper = mountWithIntl(
      <RuleDetailsRoute {...mockRouterProps(rule)} {...{ ...mockApis(), resolveRule }} />
    );
    await act(async () => {
      await nextTick();
      wrapper.update();
    });

    const prompt = wrapper.find('[data-test-subj="ruleDetailsForbiddenPrompt"]').first();
    expect(prompt.exists()).toBeTruthy();
    expect(prompt.text()).toContain("You don't have permission to view this rule");
    expect(wrapper.find(CenterJustifiedSpinner).exists()).toBeFalsy();
  });

  it('shows a not found prompt if the rule does not exist', async () => {
    await setup();
    const rule = mockRule();
    const { resolveRule } = mockApis();
    resolveRule.mockRejectedValueOnce(mockHttpFetchError(404, 'Saved object not found'));
    const wrapper = mountWithIntl(
      <RuleDetailsRoute {...mockRouterProps(rule)} {...{ ...mockApis(), resolveRule }} />
    );
    await act(async () => {
      await nextTick();
      wrapper.update();
    });

    expect(
      wrapper.find('[data-test-subj="ruleDetailsNotFoundPrompt"]').first().exists()
    ).toBeTruthy();
  });

  it('shows an error prompt with the error message for other errors', async () => {
    await setup();
    const rule = mockRule();
    const { resolveRule } = mockApis();
    resolveRule.mockRejectedValueOnce(new Error('OMG'));
    const wrapper = mountWithIntl(
      <RuleDetailsRoute {...mockRouterProps(rule)} {...{ ...mockApis(), resolveRule }} />
    );
    await act(async () => {
      await nextTick();
      wrapper.update();
    });

    const prompt = wrapper.find('[data-test-subj="ruleDetailsErrorPrompt"]').first();
    expect(prompt.exists()).toBeTruthy();
    expect(prompt.text()).toContain('OMG');
  });
});

describe('getRuleData useEffect handler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('fetches rule', async () => {
    const rule = mockRule();
    const { loadRuleTypes, loadActionTypes, resolveRule } = mockApis();
    const { setRule, setRuleType, setActionTypes } = mockStateSetter();

    resolveRule.mockImplementationOnce(async () => rule);

    const toastNotifications = {
      addDanger: jest.fn(),
    } as unknown as ToastsApi;

    await getRuleData(
      rule.id,
      loadRuleTypes,
      resolveRule,
      loadActionTypes,
      setRule,
      setRuleType,
      setActionTypes,
      toastNotifications
    );

    expect(resolveRule).toHaveBeenCalledWith(rule.id);
    expect(setRule).toHaveBeenCalledWith(rule);
  });

  it('fetches rule and connector types', async () => {
    const connectorType = {
      id: '.server-log',
      name: 'Server log',
      enabled: true,
    };
    const rule = mockRule({
      actions: [
        {
          group: '',
          id: uuidv4(),
          actionTypeId: connectorType.id,
          params: {},
        },
      ],
    });
    const ruleType = {
      id: rule.ruleTypeId,
      name: 'type name',
    };
    const { loadRuleTypes, loadActionTypes, resolveRule } = mockApis();
    const { setRule, setRuleType, setActionTypes } = mockStateSetter();

    resolveRule.mockImplementation(async () => rule);
    loadRuleTypes.mockImplementation(async () => [ruleType]);
    loadActionTypes.mockImplementation(async () => [connectorType]);

    const toastNotifications = {
      addDanger: jest.fn(),
    } as unknown as ToastsApi;

    await getRuleData(
      rule.id,
      loadRuleTypes,
      resolveRule,
      loadActionTypes,
      setRule,
      setRuleType,
      setActionTypes,
      toastNotifications
    );

    expect(loadRuleTypes).toHaveBeenCalledTimes(1);
    expect(loadActionTypes).toHaveBeenCalledTimes(1);
    expect(resolveRule).toHaveBeenCalled();

    expect(setRule).toHaveBeenCalledWith(rule);
    expect(setRuleType).toHaveBeenCalledWith(ruleType);
    expect(setActionTypes).toHaveBeenCalledWith([connectorType]);
  });

  it('displays an error if fetching the rule results in a non-404 error', async () => {
    const connectorType = {
      id: '.server-log',
      name: 'Server log',
      enabled: true,
    };
    const rule = mockRule({
      actions: [
        {
          group: '',
          id: uuidv4(),
          actionTypeId: connectorType.id,
          params: {},
        },
      ],
    });

    const { loadRuleTypes, loadActionTypes, resolveRule } = mockApis();
    const { setRule, setRuleType, setActionTypes } = mockStateSetter();

    resolveRule.mockImplementation(async () => {
      throw new Error('OMG');
    });

    const toastNotifications = {
      addDanger: jest.fn(),
    } as unknown as ToastsApi;
    await getRuleData(
      rule.id,
      loadRuleTypes,
      resolveRule,
      loadActionTypes,
      setRule,
      setRuleType,
      setActionTypes,
      toastNotifications
    );
    expect(toastNotifications.addDanger).toHaveBeenCalledTimes(1);
    expect(toastNotifications.addDanger).toHaveBeenCalledWith({
      title: 'Unable to load rule: OMG',
    });
  });

  it.each([403, 404])(
    'sets the load error without a toast if fetching the rule fails with %s',
    async (statusCode) => {
      const rule = mockRule();
      const { loadRuleTypes, loadActionTypes, resolveRule } = mockApis();
      const { setRule, setRuleType, setActionTypes } = mockStateSetter();
      const mockSetLoadError = jest.fn();
      const mockError = mockHttpFetchError(statusCode, 'Nope');
      resolveRule.mockRejectedValueOnce(mockError);

      const toastNotifications = {
        addDanger: jest.fn(),
      } as unknown as ToastsApi;
      await getRuleData(
        rule.id,
        loadRuleTypes,
        resolveRule,
        loadActionTypes,
        setRule,
        setRuleType,
        setActionTypes,
        toastNotifications,
        mockSetLoadError
      );

      expect(mockSetLoadError).toHaveBeenCalledWith(mockError);
      expect(toastNotifications.addDanger).not.toHaveBeenCalled();
    }
  );

  it('clears the load error after a successful fetch', async () => {
    const rule = mockRule();
    const { loadRuleTypes, loadActionTypes, resolveRule } = mockApis();
    const { setRule, setRuleType, setActionTypes } = mockStateSetter();
    const mockSetLoadError = jest.fn();
    resolveRule.mockResolvedValueOnce(rule);
    loadRuleTypes.mockResolvedValueOnce([{ id: rule.ruleTypeId, name: 'type name' }]);
    loadActionTypes.mockResolvedValueOnce([]);

    await getRuleData(
      rule.id,
      loadRuleTypes,
      resolveRule,
      loadActionTypes,
      setRule,
      setRuleType,
      setActionTypes,
      { addDanger: jest.fn() },
      mockSetLoadError
    );

    expect(mockSetLoadError).toHaveBeenCalledWith(null);
  });

  it('displays an error if the rule type isnt loaded', async () => {
    const connectorType = {
      id: '.server-log',
      name: 'Server log',
      enabled: true,
    };
    const rule = mockRule({
      actions: [
        {
          group: '',
          id: uuidv4(),
          actionTypeId: connectorType.id,
          params: {},
        },
      ],
    });

    const { loadRuleTypes, loadActionTypes, resolveRule } = mockApis();
    const { setRule, setRuleType, setActionTypes } = mockStateSetter();

    resolveRule.mockImplementation(async () => rule);

    loadRuleTypes.mockImplementation(async () => {
      throw new Error('OMG no rule type');
    });
    loadActionTypes.mockImplementation(async () => [connectorType]);

    const toastNotifications = {
      addDanger: jest.fn(),
    } as unknown as ToastsApi;
    await getRuleData(
      rule.id,
      loadRuleTypes,
      resolveRule,
      loadActionTypes,
      setRule,
      setRuleType,
      setActionTypes,
      toastNotifications
    );
    expect(toastNotifications.addDanger).toHaveBeenCalledTimes(1);
    expect(toastNotifications.addDanger).toHaveBeenCalledWith({
      title: 'Unable to load rule: OMG no rule type',
    });
  });

  it('displays an error if the connector type isnt loaded', async () => {
    const connectorType = {
      id: '.server-log',
      name: 'Server log',
      enabled: true,
    };
    const rule = mockRule({
      actions: [
        {
          group: '',
          id: uuidv4(),
          actionTypeId: connectorType.id,
          params: {},
        },
      ],
    });
    const ruleType = {
      id: rule.ruleTypeId,
      name: 'type name',
    };

    const { loadRuleTypes, loadActionTypes, resolveRule } = mockApis();
    const { setRule, setRuleType, setActionTypes } = mockStateSetter();

    resolveRule.mockImplementation(async () => rule);

    loadRuleTypes.mockImplementation(async () => [ruleType]);
    loadActionTypes.mockImplementation(async () => {
      throw new Error('OMG no connector type');
    });

    const toastNotifications = {
      addDanger: jest.fn(),
    } as unknown as ToastsApi;
    await getRuleData(
      rule.id,
      loadRuleTypes,
      resolveRule,
      loadActionTypes,
      setRule,
      setRuleType,
      setActionTypes,
      toastNotifications
    );
    expect(toastNotifications.addDanger).toHaveBeenCalledTimes(1);
    expect(toastNotifications.addDanger).toHaveBeenCalledWith({
      title: 'Unable to load rule: OMG no connector type',
    });
  });

  it('displays an error if the rule type isnt found', async () => {
    const connectorType = {
      id: '.server-log',
      name: 'Server log',
      enabled: true,
    };
    const rule = mockRule({
      actions: [
        {
          group: '',
          id: uuidv4(),
          actionTypeId: connectorType.id,
          params: {},
        },
      ],
    });

    const ruleType = {
      id: uuidv4(),
      name: 'type name',
    };

    const { loadRuleTypes, loadActionTypes, resolveRule } = mockApis();
    const { setRule, setRuleType, setActionTypes } = mockStateSetter();

    resolveRule.mockImplementation(async () => rule);
    loadRuleTypes.mockImplementation(async () => [ruleType]);
    loadActionTypes.mockImplementation(async () => [connectorType]);

    const toastNotifications = {
      addDanger: jest.fn(),
    } as unknown as ToastsApi;
    await getRuleData(
      rule.id,
      loadRuleTypes,
      resolveRule,
      loadActionTypes,
      setRule,
      setRuleType,
      setActionTypes,
      toastNotifications
    );
    expect(toastNotifications.addDanger).toHaveBeenCalledTimes(1);
    expect(toastNotifications.addDanger).toHaveBeenCalledWith({
      title: `Unable to load rule: Invalid Rule Type: ${rule.ruleTypeId}`,
    });
  });

  it('displays an error if an action type isnt found', async () => {
    const availableConnectorType = {
      id: '.server-log',
      name: 'Server log',
      enabled: true,
    };
    const missingConnectorType = {
      id: '.noop',
      name: 'No Op',
      enabled: true,
    };
    const rule = mockRule({
      actions: [
        {
          group: '',
          id: uuidv4(),
          actionTypeId: availableConnectorType.id,
          params: {},
        },
        {
          group: '',
          id: uuidv4(),
          actionTypeId: missingConnectorType.id,
          params: {},
        },
      ],
    });

    const ruleType = {
      id: uuidv4(),
      name: 'type name',
    };

    const { loadRuleTypes, loadActionTypes, resolveRule } = mockApis();
    const { setRule, setRuleType, setActionTypes } = mockStateSetter();

    resolveRule.mockImplementation(async () => rule);
    loadRuleTypes.mockImplementation(async () => [ruleType]);
    loadActionTypes.mockImplementation(async () => [availableConnectorType]);

    const toastNotifications = {
      addDanger: jest.fn(),
    } as unknown as ToastsApi;
    await getRuleData(
      rule.id,
      loadRuleTypes,
      resolveRule,
      loadActionTypes,
      setRule,
      setRuleType,
      setActionTypes,
      toastNotifications
    );
    expect(toastNotifications.addDanger).toHaveBeenCalledTimes(1);
    expect(toastNotifications.addDanger).toHaveBeenCalledWith({
      title: `Unable to load rule: Invalid Connector Type: ${missingConnectorType.id}`,
    });
  });
});

function mockApis() {
  return {
    loadRule: jest.fn(),
    loadRuleTypes: jest.fn(),
    loadActionTypes: jest.fn(),
    resolveRule: jest.fn(),
  };
}

function mockHttpFetchError(status: number, message: string) {
  return Object.assign(new Error(message), {
    name: 'HttpFetchError',
    request: {},
    response: { status },
    body: { statusCode: status, message },
  });
}

function mockStateSetter() {
  return {
    setRule: jest.fn(),
    setRuleType: jest.fn(),
    setActionTypes: jest.fn(),
  };
}

function mockRouterProps(rule: Rule) {
  return {
    match: {
      isExact: false,
      path: `/rule/${rule.id}`,
      url: '',
      params: { ruleId: rule.id },
    },
    history: createMemoryHistory(),
    location: createLocation(`/rule/${rule.id}`),
  };
}
function mockRule(overloads: Partial<Rule> = {}): Rule {
  return {
    id: uuidv4(),
    enabled: true,
    name: `rule-${uuidv4()}`,
    tags: [],
    ruleTypeId: '.noop',
    consumer: 'consumer',
    schedule: { interval: '1m' },
    actions: [],
    params: {},
    createdBy: null,
    updatedBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    apiKeyOwner: null,
    throttle: null,
    notifyWhen: null,
    muteAll: false,
    mutedInstanceIds: [],
    executionStatus: {
      status: 'unknown',
      lastExecutionDate: new Date('2020-08-20T19:23:38Z'),
    },
    revision: 0,
    ...overloads,
  };
}
