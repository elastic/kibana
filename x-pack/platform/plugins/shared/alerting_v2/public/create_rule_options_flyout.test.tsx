/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import { I18nProvider } from '@kbn/i18n-react';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { notificationServiceMock } from '@kbn/core-notifications-browser-mocks';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { dataViewPluginMocks } from '@kbn/data-views-plugin/public/mocks';
import { applicationServiceMock, coreMock, uiSettingsServiceMock } from '@kbn/core/public/mocks';
import { lensPluginMock } from '@kbn/lens-plugin/public/mocks';
import { uiActionsPluginMock } from '@kbn/ui-actions-plugin/public/mocks';
import { AGENT_BUILDER_APP_ID } from '@kbn/deeplinks-agent-builder';
import { ESQLVariableType } from '@kbn/esql-types';
import type { ESQLControlVariable } from '@kbn/esql-types';
import type { CreateRuleData } from '@kbn/alerting-v2-schemas';
import type { AlertingV2KibanaServices } from './kibana_services';
import { AGENT_BUILDER_NEW_CONVERSATION_PATH, CREATE_WITH_AGENT_INITIAL_PROMPT } from './constants';

const createMockServices = (): AlertingV2KibanaServices => {
  const application = applicationServiceMock.createStartContract();
  application.capabilities = {
    ...application.capabilities,
    agentBuilder: {
      show: true,
      write: true,
      manageAgents: true,
      manageTools: true,
      manageSkills: true,
      isAdmin: true,
    },
  };
  const uiSettings = uiSettingsServiceMock.createStartContract();
  (uiSettings.get as jest.Mock).mockReturnValue(true);

  return {
    http: httpServiceMock.createStartContract(),
    data: dataPluginMock.createStartContract(),
    dataViews: dataViewPluginMocks.createStartContract(),
    notifications: notificationServiceMock.createStartContract(),
    application,
    lens: lensPluginMock.createStartContract(),
    uiActions: uiActionsPluginMock.createStartContract(),
    uiSettings,
    featureFlags: coreMock.createStart().featureFlags,
    expressions: {} as AlertingV2KibanaServices['expressions'],
    container: {} as AlertingV2KibanaServices['container'],
  };
};

let capturedSelectorProps: Record<string, unknown> = {};
jest.mock('./components/rule_create_options/rule_create_options_flyout', () => ({
  RuleCreateOptionsFlyout: (props: Record<string, unknown>) => {
    capturedSelectorProps = props;
    return (
      <div data-test-subj="mockRuleCreateOptionsFlyout">
        <button data-test-subj="esqlBtn" onClick={props.onCreateEsqlRule as () => void} />
        <button data-test-subj="agentBtn" onClick={props.onCreateWithAgent as () => void} />
        <button
          data-test-subj="thresholdBtn"
          onClick={() => (props.onCreateBuilderRule as (type: string) => void)('threshold')}
        />
        <button
          data-test-subj="templateBtn"
          onClick={() =>
            (props.onSelectPreset as ((preset: RuleTemplateResponse) => void) | undefined)?.(
              mockTemplate
            )
          }
        />
      </div>
    );
  },
}));

let capturedComposeProps: Record<string, unknown> = {};
jest.mock('@kbn/alerting-v2-rule-form', () => ({
  ComposeDiscoverFlyout: (props: Record<string, unknown>) => {
    capturedComposeProps = props;
    return <div data-test-subj="mockComposeDiscoverFlyout" />;
  },
  RuleBuilderRegistry: class {
    public register() {}
    public has() {
      return false;
    }
    public get() {
      return undefined;
    }
    public getCreateOptions() {
      return [];
    }
  },
}));

const mockCreateActionPolicyFormFlyout = () => null;
jest.mock('./components/action_policy/form_flyout/create_action_policy_form_flyout', () => ({
  CreateActionPolicyFormFlyout: mockCreateActionPolicyFormFlyout,
}));

let mockCreateActionPolicyDisabledReason: string | undefined;
jest.mock('./hooks/use_create_action_policy_disabled_reason', () => ({
  useCreateActionPolicyDisabledReason: () => mockCreateActionPolicyDisabledReason,
}));

jest.mock('@kbn/core-di-browser', () => ({
  ...jest.requireActual('@kbn/core-di-browser'),
  useService: () => ({}),
}));

jest.mock('./application/bind_locators_to_host', () => ({
  getAlertingV2Locators: () => ({
    actionPolicyLocators: {
      getRedirectUrl: ({ actionPolicyId }: { actionPolicyId: string }) =>
        `/app/observability/alerting/action-policies/edit/${actionPolicyId}`,
    },
  }),
}));

// Collects all pending resolvers from untilPluginStartServicesReady calls so the test
// can resolve both the useAsync call and the currentAppId$ effect in one go.
const pendingResolvers: Array<(services: AlertingV2KibanaServices) => void> = [];
const resolveServices = (services: AlertingV2KibanaServices) => {
  [...pendingResolvers].forEach((r) => r(services));
  pendingResolvers.length = 0;
};
jest.mock('./kibana_services', () => ({
  untilPluginStartServicesReady: () =>
    new Promise<AlertingV2KibanaServices>((resolve) => {
      pendingResolvers.push(resolve);
    }),
}));

jest.mock('./services/rules_api', () => ({
  RulesApi: jest.fn().mockImplementation(() => ({
    createRule: jest.fn(),
  })),
}));

jest.mock('./services/rule_templates_api', () => ({
  RuleTemplatesApi: jest.fn().mockImplementation(() => ({
    installRuleTemplate: jest.fn(),
  })),
}));

import type { RuleTemplateResponse } from '@kbn/alerting-v2-schemas';
import { CreateRuleOptionsFlyout } from './create_rule_options_flyout';
import { RulesApi } from './services/rules_api';
import { RuleTemplatesApi } from './services/rule_templates_api';

const mockTemplate: RuleTemplateResponse = {
  id: 'apm-latency',
  engine: 'v2',
  rule: {
    kind: 'alert',
    enabled: true,
    metadata: {
      name: 'APM latency threshold',
      description: 'Transactions are taking longer than they should.',
      tags: ['apm', 'latency'],
    },
    time_field: '@timestamp',
    schedule: { every: '1m', lookback: '5m' },
    query: {
      base: 'FROM metrics-apm* | STATS p95 = PERCENTILE(duration, 95)',
      breach: { segment: 'WHERE p95 > 1000' },
    },
  },
};

const renderFlyout = (
  props: React.ComponentProps<typeof CreateRuleOptionsFlyout> = { onClose: jest.fn() }
) =>
  render(
    <I18nProvider>
      <CreateRuleOptionsFlyout {...props} />
    </I18nProvider>
  );

describe('CreateRuleOptionsFlyout', () => {
  let mockServices: AlertingV2KibanaServices;

  beforeEach(() => {
    jest.clearAllMocks();
    capturedSelectorProps = {};
    capturedComposeProps = {};
    pendingResolvers.length = 0;
    mockServices = createMockServices();
    mockCreateActionPolicyDisabledReason = undefined;
  });

  describe('loading state', () => {
    it('shows a loading spinner inside a flyout while modules load', () => {
      renderFlyout();

      expect(screen.getByTestId('createAlertFlyoutLoading')).toBeInTheDocument();
      expect(screen.getByRole('progressbar')).toBeInTheDocument();
      expect(screen.queryByTestId('mockRuleCreateOptionsFlyout')).not.toBeInTheDocument();
    });

    it('renders the selector flyout once services resolve', async () => {
      renderFlyout();
      resolveServices(mockServices);

      await waitFor(() => {
        expect(screen.getByTestId('mockRuleCreateOptionsFlyout')).toBeInTheDocument();
      });
    });
  });

  describe('direct ES|QL creation', () => {
    const initialRule = {
      kind: 'alert',
      metadata: { name: 'High error count', tags: ['web'], routing_tags: ['on-call'] },
      time_field: '@timestamp',
      schedule: { every: '1m', lookback: '5m' },
      query: {
        base: 'FROM logs-* | STATS errors = COUNT(*)',
        breach: { segment: 'WHERE errors > 5' },
      },
      recovery: { strategy: 'no_breach' },
    } satisfies CreateRuleData;

    it('opens without the picker and dismisses without reporting a creation', async () => {
      const onCreated = jest.fn();
      const onClose = jest.fn();
      renderFlyout({ initialRule, onCreated, onClose });
      resolveServices(mockServices);

      await screen.findByTestId('mockComposeDiscoverFlyout');
      expect(screen.queryByTestId('mockRuleCreateOptionsFlyout')).not.toBeInTheDocument();
      expect(capturedComposeProps).toMatchObject({
        mode: 'create',
        initialRule,
        stackedOnPicker: false,
        onClose,
      });
      act(() => (capturedComposeProps.onHistoryBack as () => void)());
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onCreated).not.toHaveBeenCalled();
    });

    it('closes without reporting a failed save if the host callback throws', async () => {
      const onClose = jest.fn();
      const onCreated = () => {
        throw new Error('Host refresh failed');
      };
      (RulesApi as jest.Mock).mockImplementationOnce(() => ({
        createRule: jest.fn().mockResolvedValue(initialRule),
      }));
      renderFlyout({ initialRule, onCreated, onClose });
      resolveServices(mockServices);
      await screen.findByTestId('mockComposeDiscoverFlyout');

      const submit = capturedComposeProps.onCreateRule as (
        payload: CreateRuleData
      ) => Promise<void>;
      await act(async () => {
        await expect(submit(initialRule)).rejects.toThrow('Host refresh failed');
      });
      expect(mockServices.notifications.toasts.addDanger).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('reports the saved rule once before closing after a successful retry', async () => {
      const onCreated = jest.fn();
      const onClose = jest.fn();
      const savedRule = { ...initialRule, id: 'saved-rule' };
      const createRule = jest
        .fn()
        .mockRejectedValueOnce(new Error('failed'))
        .mockResolvedValueOnce(savedRule);
      (RulesApi as jest.Mock).mockImplementationOnce(() => ({ createRule }));
      renderFlyout({ initialRule, onCreated, onClose });
      resolveServices(mockServices);

      await screen.findByTestId('mockComposeDiscoverFlyout');
      const submit = capturedComposeProps.onCreateRule as (
        payload: CreateRuleData
      ) => Promise<void>;
      await act(() => submit(initialRule));
      expect(capturedComposeProps.isSaving).toBe(false);
      expect(onCreated).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();

      await act(() => submit(initialRule));
      expect(onCreated).toHaveBeenCalledTimes(1);
      expect(onCreated).toHaveBeenCalledWith(savedRule);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onCreated.mock.invocationCallOrder[0]).toBeLessThan(
        onClose.mock.invocationCallOrder[0]
      );
    });
  });

  describe('selector → esql transition', () => {
    it('renders ComposeDiscoverFlyout when the ES|QL option is clicked', async () => {
      const onClose = jest.fn();
      const disabledReason = 'Action policy creation is disabled';
      mockCreateActionPolicyDisabledReason = disabledReason;
      renderFlyout({ onClose, initialQuery: 'FROM logs-*' });
      resolveServices(mockServices);

      await waitFor(() => {
        expect(screen.getByTestId('mockRuleCreateOptionsFlyout')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('esqlBtn'));

      await waitFor(() => {
        expect(screen.getByTestId('mockComposeDiscoverFlyout')).toBeInTheDocument();
      });
      expect(capturedComposeProps.initialQuery).toBe('FROM logs-*');
      expect(capturedComposeProps.mode).toBe('create');
      expect(capturedComposeProps.onClose).toBe(onClose);
      expect(capturedComposeProps.onHistoryBack).toEqual(expect.any(Function));
      expect(screen.getByTestId('mockRuleCreateOptionsFlyout')).toBeInTheDocument();
      expect(capturedComposeProps.onCreateRule).toBeDefined();
      expect(
        (capturedComposeProps.services as AlertingV2KibanaServices).createActionPolicyFormFlyout
      ).toBe(mockCreateActionPolicyFormFlyout);
      expect(
        (capturedComposeProps.services as AlertingV2KibanaServices).createActionPolicyDisabledReason
      ).toBe(disabledReason);
      expect(
        (capturedComposeProps.services as AlertingV2KibanaServices).getActionPolicyEditHref!('ap-1')
      ).toBe('/app/observability/alerting/action-policies/edit/ap-1');
    });

    it('passes esqlVariables through to ComposeDiscoverFlyout', async () => {
      const esqlVariables: ESQLControlVariable[] = [
        { key: 'host', value: 'web-1', type: ESQLVariableType.VALUES },
      ];
      renderFlyout({
        onClose: jest.fn(),
        initialQuery: 'FROM logs-* | WHERE host == ?host',
        esqlVariables,
      });
      resolveServices(mockServices);

      await waitFor(() => {
        expect(screen.getByTestId('mockRuleCreateOptionsFlyout')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('esqlBtn'));

      await waitFor(() => {
        expect(screen.getByTestId('mockComposeDiscoverFlyout')).toBeInTheDocument();
      });
      expect(capturedComposeProps.esqlVariables).toBe(esqlVariables);
    });

    it('passes undefined initialQuery when initialQuery is not provided', async () => {
      renderFlyout();
      resolveServices(mockServices);

      await waitFor(() => {
        expect(screen.getByTestId('mockRuleCreateOptionsFlyout')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('esqlBtn'));

      await waitFor(() => {
        expect(screen.getByTestId('mockComposeDiscoverFlyout')).toBeInTheDocument();
      });
      expect(capturedComposeProps.initialQuery).toBeUndefined();
    });

    it('returns to the selector when the form navigates back', async () => {
      renderFlyout();
      resolveServices(mockServices);

      await waitFor(() => {
        expect(screen.getByTestId('mockRuleCreateOptionsFlyout')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('esqlBtn'));

      await waitFor(() => {
        expect(screen.getByTestId('mockComposeDiscoverFlyout')).toBeInTheDocument();
      });

      act(() => {
        (capturedComposeProps.onHistoryBack as () => void)();
      });

      expect(screen.queryByTestId('mockComposeDiscoverFlyout')).not.toBeInTheDocument();
      expect(screen.getByTestId('mockRuleCreateOptionsFlyout')).toBeInTheDocument();
    });
  });

  describe('selector → threshold transition', () => {
    it('renders ComposeDiscoverFlyout when the threshold option is clicked', async () => {
      const onClose = jest.fn();
      renderFlyout({ onClose });
      resolveServices(mockServices);

      await waitFor(() => {
        expect(screen.getByTestId('mockRuleCreateOptionsFlyout')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('thresholdBtn'));

      await waitFor(() => {
        expect(screen.getByTestId('mockComposeDiscoverFlyout')).toBeInTheDocument();
      });
      expect(capturedComposeProps.mode).toBe('create');
      expect(capturedComposeProps.builderType).toBe('threshold');
      expect(capturedComposeProps.onClose).toBe(onClose);
    });
  });

  describe('selector → agent builder navigation', () => {
    it('navigates to agent builder and closes when the AI option is clicked', async () => {
      const onClose = jest.fn();
      renderFlyout({ onClose });
      resolveServices(mockServices);

      await waitFor(() => {
        expect(screen.getByTestId('mockRuleCreateOptionsFlyout')).toBeInTheDocument();
      });

      expect(capturedSelectorProps).not.toHaveProperty('createWithAgentDisabled');
      expect(capturedSelectorProps).not.toHaveProperty('createWithAgentTooltipText');

      fireEvent.click(screen.getByTestId('agentBtn'));

      expect(mockServices.application.navigateToApp).toHaveBeenCalledWith(AGENT_BUILDER_APP_ID, {
        path: AGENT_BUILDER_NEW_CONVERSATION_PATH,
        state: { initialMessage: CREATE_WITH_AGENT_INITIAL_PROMPT },
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('does not pass agent-builder availability through the external flyout boundary', async () => {
      mockServices.application.capabilities = {
        ...mockServices.application.capabilities,
        agentBuilder: {
          show: false,
          write: false,
          manageAgents: false,
          manageTools: false,
          manageSkills: false,
          isAdmin: false,
        },
      };
      renderFlyout();
      resolveServices(mockServices);

      await waitFor(() => {
        expect(screen.getByTestId('mockRuleCreateOptionsFlyout')).toBeInTheDocument();
      });

      expect(capturedSelectorProps.onCreateWithAgent).toEqual(expect.any(Function));
      expect(capturedSelectorProps).not.toHaveProperty('createWithAgentDisabled');
      expect(capturedSelectorProps).not.toHaveProperty('createWithAgentTooltipText');
    });

    it('keeps experimental-setting resolution inside the Alerting V2 context', async () => {
      (mockServices.uiSettings.get as jest.Mock).mockReturnValue(false);
      renderFlyout();
      resolveServices(mockServices);

      await waitFor(() => {
        expect(screen.getByTestId('mockRuleCreateOptionsFlyout')).toBeInTheDocument();
      });

      expect(capturedSelectorProps.onCreateWithAgent).toEqual(expect.any(Function));
      expect(capturedSelectorProps).not.toHaveProperty('createWithAgentDisabled');
      expect(capturedSelectorProps).not.toHaveProperty('createWithAgentTooltipText');
    });
  });

  describe('selector → legacy transition', () => {
    it('renders the legacy rule type when its option is clicked', async () => {
      const legacyRender = jest.fn((_onClose: () => void) => (
        <div data-test-subj="mockLegacyFlyout" />
      ));

      renderFlyout({
        onClose: jest.fn(),
        legacyRuleTypes: [
          { id: 'search-threshold', label: 'Search threshold rule', render: legacyRender },
        ],
      });
      resolveServices(mockServices);

      await waitFor(() => {
        expect(screen.getByTestId('mockRuleCreateOptionsFlyout')).toBeInTheDocument();
      });

      const legacyItems = capturedSelectorProps.legacyRuleTypes as Array<{
        onClick: () => void;
      }>;
      expect(legacyItems).toHaveLength(1);

      act(() => {
        legacyItems[0].onClick();
      });

      await waitFor(() => {
        expect(screen.getByTestId('mockLegacyFlyout')).toBeInTheDocument();
      });
      expect(legacyRender).toHaveBeenCalled();
    });
  });

  describe('navigation guard', () => {
    it('closes flyout when pathname changes', () => {
      const onClose = jest.fn();
      const history = createMemoryHistory({ initialEntries: ['/app/discover'] });
      renderFlyout({ onClose, history });

      act(() => {
        history.push('/app/dashboards');
      });

      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('does NOT close flyout when only query parameters change', () => {
      const onClose = jest.fn();
      const history = createMemoryHistory({ initialEntries: ['/app/discover'] });
      renderFlyout({ onClose, history });

      act(() => {
        history.push('/app/discover?q=newQuery');
      });

      expect(onClose).not.toHaveBeenCalled();
    });
  });

  describe('handleCreateRule', () => {
    it('shows a success toast and closes on successful rule creation', async () => {
      const onClose = jest.fn();
      const mockCreateRule = jest.fn().mockResolvedValue({
        metadata: { name: 'My test rule' },
      });
      (RulesApi as jest.Mock).mockImplementation(() => ({
        createRule: mockCreateRule,
      }));

      renderFlyout({ onClose });
      resolveServices(mockServices);

      await waitFor(() => {
        expect(screen.getByTestId('mockRuleCreateOptionsFlyout')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('thresholdBtn'));

      await waitFor(() => {
        expect(screen.getByTestId('mockComposeDiscoverFlyout')).toBeInTheDocument();
      });

      const onCreateRule = capturedComposeProps.onCreateRule as (payload: unknown) => Promise<void>;
      await act(async () => {
        await onCreateRule({ name: 'My test rule' });
      });

      expect(mockCreateRule).toHaveBeenCalledWith({ name: 'My test rule' });
      expect(mockServices.notifications.toasts.addSuccess).toHaveBeenCalledWith(
        expect.stringContaining('My test rule')
      );
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('shows an error toast on failed rule creation', async () => {
      const onClose = jest.fn();
      const mockCreateRule = jest.fn().mockRejectedValue(new Error('network error'));
      (RulesApi as jest.Mock).mockImplementation(() => ({
        createRule: mockCreateRule,
      }));

      renderFlyout({ onClose });
      resolveServices(mockServices);

      await waitFor(() => {
        expect(screen.getByTestId('mockRuleCreateOptionsFlyout')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('thresholdBtn'));

      await waitFor(() => {
        expect(screen.getByTestId('mockComposeDiscoverFlyout')).toBeInTheDocument();
      });

      const onCreateRule = capturedComposeProps.onCreateRule as (payload: unknown) => Promise<void>;
      await act(async () => {
        await onCreateRule({ name: 'Bad rule' });
      });

      expect(mockServices.notifications.toasts.addDanger).toHaveBeenCalledWith(
        expect.stringContaining('Failed to create rule')
      );
      expect(onClose).not.toHaveBeenCalled();
    });

    it('installs via RuleTemplatesApi when creating from a selected template', async () => {
      const onClose = jest.fn();
      const mockCreateRule = jest.fn();
      const mockInstallRuleTemplate = jest.fn().mockResolvedValue({
        metadata: { name: 'APM latency threshold' },
      });
      (RulesApi as jest.Mock).mockImplementation(() => ({
        createRule: mockCreateRule,
      }));
      (RuleTemplatesApi as jest.Mock).mockImplementation(() => ({
        installRuleTemplate: mockInstallRuleTemplate,
      }));

      renderFlyout({ onClose, initialQuery: 'FROM logs-*' });
      resolveServices(mockServices);

      await waitFor(() => {
        expect(screen.getByTestId('mockRuleCreateOptionsFlyout')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('templateBtn'));

      await waitFor(() => {
        expect(screen.getByTestId('mockComposeDiscoverFlyout')).toBeInTheDocument();
      });

      expect(capturedComposeProps.rule).toMatchObject({
        metadata: { name: 'APM latency threshold' },
      });
      expect(capturedComposeProps.initialQuery).toBeUndefined();

      const onCreateRule = capturedComposeProps.onCreateRule as (payload: unknown) => Promise<void>;
      await act(async () => {
        await onCreateRule({ metadata: { name: 'APM latency threshold' } });
      });

      expect(mockInstallRuleTemplate).toHaveBeenCalledWith('apm-latency', {
        metadata: { name: 'APM latency threshold' },
      });
      expect(mockCreateRule).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
