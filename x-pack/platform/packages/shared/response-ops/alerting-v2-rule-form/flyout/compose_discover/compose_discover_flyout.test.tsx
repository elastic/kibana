/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { getFlyoutManagerStore, type EuiFlyoutProps } from '@elastic/eui';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { QueryClientProvider } from '@kbn/react-query';
import { ESQLVariableType } from '@kbn/esql-types';
import type { ESQLControlVariable } from '@kbn/esql-types';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { notificationServiceMock } from '@kbn/core-notifications-browser-mocks';
import { uiSettingsServiceMock } from '@kbn/core-ui-settings-browser-mocks';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { dataViewPluginMocks } from '@kbn/data-views-plugin/public/mocks';
import { applicationServiceMock, coreMock } from '@kbn/core/public/mocks';
import { lensPluginMock } from '@kbn/lens-plugin/public/mocks';
import { uiActionsPluginMock } from '@kbn/ui-actions-plugin/public/mocks';
import type { RuleFormServices } from '../../form/contexts/rule_form_context';
import type { FormValues, RuleQuery, RuleRecovery } from '../../form/types';
import { parseReasonTemplate } from '../../form/fields/parse_reason_template';
import { createTestQueryClient } from '../../test_utils';
import { ComposeDiscoverFlyout } from './compose_discover_flyout';
import { RuleBuilderRegistry, type RuleBuilderDefinition } from './rule_builder';
import type { ComposeDiscoverFlyoutProps } from './compose_discover_flyout';
import type { ComposeDiscoverForm } from './compose_discover_form';
import type { QueryTab } from './types';

type FormProps = React.ComponentProps<typeof ComposeDiscoverForm>;
type CapturedFlyoutOnClose = EuiFlyoutProps['onClose'];

let latestFlyoutOnClose: CapturedFlyoutOnClose | undefined;
let latestFlyoutKey: number | undefined;
let latestFlyoutSession: EuiFlyoutProps['session'];
let latestFlyoutMenuTitle: string | undefined;
let latestFlyoutHasAnimation: EuiFlyoutProps['hasAnimation'];

jest.mock('@elastic/eui', () => {
  const ReactActual = jest.requireActual('react') as typeof import('react');
  const actual = jest.requireActual('@elastic/eui') as typeof import('@elastic/eui');
  const EuiFlyoutActual = actual.EuiFlyout;
  return {
    ...actual,
    getFlyoutManagerStore: jest.fn(() => actual.getFlyoutManagerStore()),
    EuiFlyout: ReactActual.forwardRef<HTMLElement, React.ComponentProps<typeof EuiFlyoutActual>>(
      (props, ref) => {
        if (props['data-test-subj'] === 'composeDiscoverFlyout') {
          latestFlyoutOnClose = props.onClose as CapturedFlyoutOnClose;
          latestFlyoutKey = (props as { 'data-flyout-key'?: number })['data-flyout-key'];
          latestFlyoutSession = props.session;
          latestFlyoutMenuTitle = props.flyoutMenuProps?.title;
          latestFlyoutHasAnimation = props.hasAnimation;
        }
        return ReactActual.createElement(EuiFlyoutActual, { ...props, ref });
      }
    ),
  };
});

jest.mock('@kbn/code-editor', () => ({
  CodeEditor: () => <div data-test-subj="codeEditorMock" />,
}));

jest.mock('@kbn/esql-editor', () => ({
  ESQLEditor: () => <div data-test-subj="esqlEditorMock" />,
}));

jest.mock('./compose_discover_form/alert_condition_step', () => ({
  AlertConditionStep: () => null,
}));

jest.mock('./compose_discover_form/recovery_condition_step', () => ({
  RecoveryConditionStep: () => null,
}));

jest.mock('./compose_discover_form/details_and_artifacts_step', () => ({
  DetailsAndArtifactsStep: () => null,
}));

jest.mock('./compose_discover_form/linked_action_policies_step', () => ({
  LinkedActionPoliciesStep: () => null,
}));

jest.mock('./compose_discover_form/esql_recovery_content', () => ({
  EsqlRecoveryContent: () => null,
}));

const mockComposeDiscoverForm = jest.fn((_props: FormProps) => (
  <div data-test-subj="composeDiscoverFormMock" />
));

jest.mock('./compose_discover_form', () => {
  const { useFormContext } = jest.requireActual(
    'react-hook-form'
  ) as typeof import('react-hook-form');
  const { getSteps } = jest.requireActual(
    './compose_discover_form'
  ) as typeof import('./compose_discover_form');
  const { QueryFieldRules } = jest.requireActual(
    './compose_discover_form/query_field_rules'
  ) as typeof import('./compose_discover_form/query_field_rules');
  const { useBuilderState } = jest.requireActual(
    './rule_builder/builder_state_context'
  ) as typeof import('./rule_builder/builder_state_context');

  const MockMakeBuilderDirtyButton = () => {
    const { state, setState } = useBuilderState<Record<string, unknown> | undefined>();
    if (state == null || typeof state !== 'object') {
      return null;
    }
    return (
      <button
        data-test-subj="mockMakeBuilderDirty"
        onClick={() => setState({ ...state, indexPattern: 'logs-*' })}
        type="button"
      >
        Make builder dirty
      </button>
    );
  };

  const MockBuilderStateProbe = () => {
    const { state } = useBuilderState<unknown>();
    return <div data-test-subj="mockBuilderState">{JSON.stringify(state) ?? 'undefined'}</div>;
  };

  const MockInitBuilderButton = () => {
    const { state, setState, initStateOnMount } = useBuilderState<
      Record<string, unknown> | undefined
    >();
    if (state == null || typeof state !== 'object') {
      return null;
    }
    return (
      <>
        <button
          data-test-subj="mockInitBuilder"
          onClick={() => initStateOnMount({ ...state, recovery: { seeded: true } })}
          type="button"
        >
          Init builder
        </button>
        <button
          data-test-subj="mockResolveTimeField"
          onClick={() => setState({ ...state, timeField: 'event.ingested' }, { origin: 'init' })}
          type="button"
        >
          Resolve time field
        </button>
      </>
    );
  };

  return {
    getSteps,
    ComposeDiscoverForm: (props: FormProps) => {
      mockComposeDiscoverForm(props);
      const { setValue, getValues } = useFormContext<FormValues>();
      readCommittedQuery = () => getValues('query');
      readRecovery = () => getValues('recovery');
      readRoutingTags = () => getValues('metadata.routingTags');
      readReason = () => getValues('reason');
      readTimeField = () => getValues('timeField');
      return (
        <div data-test-subj="composeDiscoverFormMock">
          {/* Keep query rules mounted so validateStep → trigger(['query']) can fail. */}
          <QueryFieldRules queryCommitted={props.state.queryCommitted} />
          <button
            data-test-subj="mockMakeDirty"
            onClick={() => setValue('metadata.name', 'changed', { shouldDirty: true })}
            type="button"
          >
            Make dirty
          </button>
          <MockMakeBuilderDirtyButton />
          <MockInitBuilderButton />
          <MockBuilderStateProbe />
          <button
            data-test-subj="mockSetFormTimeField"
            onClick={() => setValue('timeField', 'event.ingested', { shouldDirty: true })}
            type="button"
          >
            Set form time field
          </button>
          <button
            data-test-subj="mockSetNonRepresentableRecovery"
            onClick={() =>
              setValue(
                'recovery',
                { strategy: 'query', query: 'FROM logs-* | WHERE ok' },
                { shouldDirty: true }
              )
            }
            type="button"
          >
            Set non-representable recovery
          </button>
        </div>
      );
    },
  };
});

interface SandboxFlyoutMockProps {
  query: RuleQuery;
  onQueryChange?: (query: RuleQuery) => void;
  recovery?: RuleRecovery;
  onRecoveryChange?: (recovery: RuleRecovery) => void;
  tabs?: QueryTab[];
  activeTab?: QueryTab;
  timeField?: string;
  onTimeFieldChange?: (timeField: string) => void;
  timeFieldOptions?: Array<{ value: string; text: string }>;
  onApply?: () => void;
  onClose: () => void;
  helpText?: React.ReactNode;
}

let sandboxFlyoutProps: SandboxFlyoutMockProps | undefined;
let yamlRuleFormProps:
  | { setYamlText: (yaml: string) => void; onBlurSync: (values: FormValues) => void }
  | undefined;
let readCommittedQuery: (() => RuleQuery) | undefined;
let readRecovery: (() => FormValues['recovery']) | undefined;
let readRoutingTags: (() => FormValues['metadata']['routingTags']) | undefined;
let readReason: (() => FormValues['reason']) | undefined;
let readTimeField: (() => FormValues['timeField']) | undefined;

jest.mock('./query_sandbox_flyout', () => ({
  QuerySandboxFlyout: (props: SandboxFlyoutMockProps) => {
    sandboxFlyoutProps = props;
    return (
      <div data-test-subj="composeDiscoverChildMock">
        <div data-test-subj="mockSandboxHelpText">{props.helpText}</div>
        {props.onTimeFieldChange ? (
          <select
            data-test-subj="querySandboxTimeField"
            value={props.timeField}
            onChange={(e) => props.onTimeFieldChange?.(e.target.value)}
          >
            {props.timeFieldOptions?.map((option) => (
              <option key={option.value} value={option.value}>
                {option.text}
              </option>
            ))}
          </select>
        ) : null}
        {props.onApply ? (
          <button type="button" data-test-subj="mockSandboxApply" onClick={() => props.onApply?.()}>
            Apply
          </button>
        ) : null}
        <button
          type="button"
          data-test-subj="composeDiscoverChildMockClose"
          onClick={props.onClose}
        >
          Close sandbox
        </button>
      </div>
    );
  },
}));

jest.mock('./use_esql_providers', () => ({
  useEsqlAutocomplete: jest.fn(),
}));

jest.mock('./use_split_query_completion', () => ({
  useSplitQueryCompletion: () => ({ onEditorMount: jest.fn() }),
}));

jest.mock('./use_resolve_time_field', () => ({
  useResolveTimeField: () => ({
    timeFieldOptions: [
      { value: '@timestamp', text: '@timestamp' },
      { value: 'event.ingested', text: 'event.ingested' },
    ],
    isTimeFieldResolved: true,
  }),
}));

jest.mock('../../form/hooks/use_data_fields', () => ({
  useDataFields: () => ({ data: {}, isLoading: false }),
}));

jest.mock('@kbn/esql-utils', () => ({
  ...jest.requireActual('@kbn/esql-utils'),
  getESQLTimeField: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../form/utils/yaml_form_utils', () => ({
  serializeFormToYaml: () => 'mock-yaml',
  parseYamlToFormValues: jest.fn((yaml: string) => mockParseYamlToFormValues(yaml)),
}));

const defaultYamlFormValues: FormValues = {
  kind: 'signal',
  metadata: { name: 'changed', enabled: true, description: '', tags: [] },
  timeField: '@timestamp',
  schedule: { every: '1m', lookback: '5m' },
  query: { base: '', breach: { segment: '' } },
  stateTransitionAlertDelayMode: 'immediate',
  stateTransitionRecoveryDelayMode: 'immediate',
  artifacts: [],
};

let mockParseYamlToFormValues: (yaml: string) => {
  values: FormValues | null;
  error: string | null;
} = (yaml) => ({
  values: yaml ? defaultYamlFormValues : null,
  error: null,
});

jest.mock('../../form/yaml_rule_form', () => ({
  YamlRuleForm: (props: {
    setYamlText: (yaml: string) => void;
    onBlurSync: (values: FormValues) => void;
  }) => {
    yamlRuleFormProps = props;
    return (
      <div data-test-subj="yamlRuleFormMock">
        <button
          data-test-subj="mockMakeYamlDirty"
          onClick={() => props.setYamlText('name: changed\n')}
          type="button"
        >
          Make YAML dirty
        </button>
      </div>
    );
  },
}));

const createMockServices = (): RuleFormServices => ({
  http: httpServiceMock.createStartContract(),
  data: dataPluginMock.createStartContract(),
  dataViews: dataViewPluginMocks.createStartContract(),
  notifications: notificationServiceMock.createStartContract(),
  application: applicationServiceMock.createStartContract(),
  uiSettings: uiSettingsServiceMock.createStartContract(),
  featureFlags: coreMock.createStart().featureFlags,
  lens: lensPluginMock.createStartContract(),
  uiActions: uiActionsPluginMock.createStartContract(),
});

const testQueryClient = createTestQueryClient();

const TestWrapper = ({ children }: { children: React.ReactNode }) => (
  <IntlProvider locale="en">
    <QueryClientProvider client={testQueryClient}>{children}</QueryClientProvider>
  </IntlProvider>
);

const defaultProps: ComposeDiscoverFlyoutProps = {
  historyKey: Symbol('test'),
  mode: 'create',
  onClose: jest.fn(),
  onHistoryBack: jest.fn(),
  services: createMockServices(),
  onCreateRule: jest.fn(),
  ruleBuilderRegistry: new RuleBuilderRegistry(),
};

const renderFlyout = (overrides: Partial<ComposeDiscoverFlyoutProps> = {}) =>
  render(
    <TestWrapper>
      <ComposeDiscoverFlyout {...defaultProps} {...overrides} />
    </TestWrapper>
  );

const getLatestFormProps = (): FormProps =>
  mockComposeDiscoverForm.mock.calls[mockComposeDiscoverForm.mock.calls.length - 1][0];

const clickComposeDiscoverNext = async () => {
  await act(async () => {
    fireEvent.click(screen.getByTestId('composeDiscoverNext'));
  });
};

const commitValidAlertQuery = () => {
  if (!screen.queryByTestId('composeDiscoverChildMock')) {
    openSandbox();
  }
  act(() => {
    sandboxFlyoutProps?.onQueryChange?.({
      base: 'FROM logs-* | WHERE count > 100',
      breach: { segment: '' },
    });
  });
  act(() => {
    fireEvent.click(screen.getByTestId('mockSandboxApply'));
  });
};

const getEditModeButton = (mode: 'form' | 'yaml') => {
  const buttons = screen.getByTestId('composeDiscoverEditModeToggle').querySelectorAll('button');
  return mode === 'form' ? buttons[0] : buttons[1];
};

const clickEditMode = (mode: 'form' | 'yaml') => {
  fireEvent.click(getEditModeButton(mode)!);
};

const openSandbox = (step = 0) => {
  act(() => {
    getLatestFormProps().dispatch({ type: 'OPEN_CHILD_FOR_STEP', step, isAlert: true });
  });
};

const openSandboxSettings = () => {
  fireEvent.click(screen.getByTestId('querySandboxSettingsButton'));
};

const clickSplitBaseAndAlert = () => {
  openSandboxSettings();
  fireEvent.click(screen.getByTestId('querySandboxSplitBaseAndAlert'));
};

describe('ComposeDiscoverFlyout', () => {
  beforeEach(() => {
    const actual = jest.requireActual('@elastic/eui') as typeof import('@elastic/eui');
    jest.mocked(getFlyoutManagerStore).mockReset();
    jest.mocked(getFlyoutManagerStore).mockImplementation(() => actual.getFlyoutManagerStore());
    latestFlyoutOnClose = undefined;
    latestFlyoutKey = undefined;
    latestFlyoutSession = undefined;
    latestFlyoutMenuTitle = undefined;
    sandboxFlyoutProps = undefined;
    yamlRuleFormProps = undefined;
    readCommittedQuery = undefined;
    readRecovery = undefined;
    readRoutingTags = undefined;
    readReason = undefined;
    readTimeField = undefined;
    mockParseYamlToFormValues = (yaml) => ({
      values: yaml ? defaultYamlFormValues : null,
      error: null,
    });
  });
  describe('HorizontalMinimalStepper', () => {
    it('renders the stepper with the correct aria-label for step 1 of 4', () => {
      renderFlyout();

      const stepper = screen.getByRole('group', { name: /Step 1 of 4: Condition/ });
      expect(stepper).toBeInTheDocument();
    });

    it('renders 4 steps when tracking is enabled (default)', () => {
      renderFlyout();

      expect(screen.getByText('1 / 4')).toBeInTheDocument();
      expect(screen.getByText('Condition')).toBeInTheDocument();
    });

    it('does not render the stepper in YAML mode', () => {
      renderFlyout();

      clickEditMode('yaml');

      expect(screen.queryByRole('group', { name: /Step \d+ of \d+/ })).not.toBeInTheDocument();
      expect(screen.getByTestId('composeDiscoverYamlBadge')).toBeInTheDocument();
    });

    it('renders Query sandbox button in YAML mode only', () => {
      renderFlyout();

      expect(screen.queryByTestId('composeDiscoverYamlQuerySandbox')).not.toBeInTheDocument();

      clickEditMode('yaml');

      expect(screen.getByTestId('composeDiscoverYamlQuerySandbox')).toBeInTheDocument();
      expect(screen.getByTestId('composeDiscoverYamlQuerySandbox')).toHaveTextContent(
        'Query sandbox'
      );

      clickEditMode('form');

      expect(screen.queryByTestId('composeDiscoverYamlQuerySandbox')).not.toBeInTheDocument();
    });

    it('disables Form/YAML toggle while sandbox is open in form mode', () => {
      renderFlyout();

      // Open the sandbox in form mode — toggle must become disabled
      openSandbox();

      const buttons = screen
        .getByTestId('composeDiscoverEditModeToggle')
        .querySelectorAll('button');
      buttons.forEach((btn) => expect(btn).toBeDisabled());

      // Close sandbox — toggle re-enables
      fireEvent.click(screen.getByTestId('composeDiscoverChildMockClose'));

      const buttonsAfter = screen
        .getByTestId('composeDiscoverEditModeToggle')
        .querySelectorAll('button');
      buttonsAfter.forEach((btn) => expect(btn).not.toBeDisabled());
    });

    it('keeps Form/YAML toggle enabled while sandbox is open in YAML mode', () => {
      renderFlyout();

      // Switch to YAML (SET_YAML_MODE opens the sandbox)
      clickEditMode('yaml');

      // Sandbox is now open in YAML mode — toggle must stay enabled
      expect(screen.getByTestId('composeDiscoverChildMock')).toBeInTheDocument();
      const buttons = screen
        .getByTestId('composeDiscoverEditModeToggle')
        .querySelectorAll('button');
      buttons.forEach((btn) => expect(btn).not.toBeDisabled());
    });

    it('reopens Query sandbox after manual close in YAML mode', () => {
      renderFlyout();

      clickEditMode('yaml');

      expect(screen.getByTestId('composeDiscoverChildMock')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('composeDiscoverChildMockClose'));

      expect(screen.queryByTestId('composeDiscoverChildMock')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('composeDiscoverYamlQuerySandbox'));

      expect(screen.getByTestId('composeDiscoverChildMock')).toBeInTheDocument();
    });
  });

  describe('flyout title', () => {
    it('shows "Create ES|QL rule" in create mode', () => {
      renderFlyout({ mode: 'create' });
      expect(screen.getByText('Create ES|QL rule')).toBeInTheDocument();
    });

    it('shows "Create Threshold rule" when creating a threshold builder rule', () => {
      renderFlyout({ mode: 'create', builderType: 'threshold' });
      expect(screen.getByText('Create Threshold rule')).toBeInTheDocument();
    });

    it('shows "Create rule" when builderType is unknown', () => {
      renderFlyout({ mode: 'create', builderType: 'unknown-builder' });
      expect(screen.getByText('Create rule')).toBeInTheDocument();
    });

    it('shows "Edit {name}" in edit mode when the rule has a name', () => {
      renderFlyout({
        mode: 'edit',
        ruleId: 'rule-1',
        rule: {
          id: 'rule-1',
          kind: 'alert',
          enabled: true,
          version: 1,
          metadata: { name: 'CPU high', tags: [] },
          time_field: '@timestamp',
          schedule: { every: '1m', lookback: '5m' },
          query: { base: 'FROM logs-* | LIMIT 1' },
          created_by: { profile_uid: 'test' },
          created_at: '2026-01-01T00:00:00Z',
          updated_by: { profile_uid: 'test' },
          updated_at: '2026-01-01T00:00:00Z',
        },
      });
      expect(screen.getByText('Edit CPU high')).toBeInTheDocument();
    });

    it('shows "Edit rule" in edit mode when the name is empty', () => {
      renderFlyout({ mode: 'edit' });
      expect(screen.getByText('Edit rule')).toBeInTheDocument();
    });

    it('keeps the managed session title stable when the rule name changes', () => {
      renderFlyout({
        mode: 'edit',
        ruleId: 'rule-1',
        rule: {
          id: 'rule-1',
          kind: 'alert',
          enabled: true,
          version: 1,
          metadata: { name: 'CPU high', tags: [] },
          time_field: '@timestamp',
          schedule: { every: '1m', lookback: '5m' },
          query: { base: 'FROM logs-* | LIMIT 1' },
          created_by: { profile_uid: 'test' },
          created_at: '2026-01-01T00:00:00Z',
          updated_by: { profile_uid: 'test' },
          updated_at: '2026-01-01T00:00:00Z',
        },
      });

      expect(latestFlyoutSession).toBe('start');
      expect(latestFlyoutMenuTitle).toBe('Edit CPU high');

      fireEvent.click(screen.getByTestId('mockMakeDirty'));

      expect(screen.getByText('Edit changed')).toBeInTheDocument();
      expect(latestFlyoutSession).toBe('start');
      expect(latestFlyoutMenuTitle).toBe('Edit CPU high');
      expect(latestFlyoutKey).toBe(0);
    });

    it('starts a managed session for create so the form can stack on the picker', () => {
      renderFlyout({ mode: 'create' });
      expect(latestFlyoutSession).toBe('start');
    });

    it('shows "Clone rule" in clone mode', () => {
      renderFlyout({ mode: 'clone' });
      expect(screen.getByText('Clone rule')).toBeInTheDocument();
    });
  });

  describe('builder Preview button', () => {
    const thresholdEditRule: ComposeDiscoverFlyoutProps['rule'] = {
      id: 'rule-1',
      kind: 'alert',
      enabled: true,
      version: 1,
      metadata: { name: 'CPU high', tags: [] },
      time_field: '@timestamp',
      schedule: { every: '1m', lookback: '5m' },
      query: {
        base: 'FROM logs-*',
        breach: { segment: '| WHERE count > 100' },
      },
      created_by: { profile_uid: 'test' },
      created_at: '2026-01-01T00:00:00Z',
      updated_by: { profile_uid: 'test' },
      updated_at: '2026-01-01T00:00:00Z',
    };

    it.each([
      ['create', { mode: 'create' as const, builderType: 'threshold' }],
      [
        'edit',
        {
          mode: 'edit' as const,
          builderType: 'threshold',
          ruleId: 'rule-1',
          rule: thresholdEditRule,
        },
      ],
    ])('renders a labeled Preview button in the header in %s mode', (_mode, props) => {
      renderFlyout(props);

      expect(screen.getByTestId('ruleBuilderOpenPreview')).toHaveTextContent('Preview');
    });

    it('does not render Preview outside builder mode', () => {
      renderFlyout({ mode: 'create' });

      expect(screen.queryByTestId('ruleBuilderOpenPreview')).not.toBeInTheDocument();
    });

    it('opens the query sandbox', () => {
      renderFlyout({ mode: 'create', builderType: 'threshold' });

      fireEvent.click(screen.getByTestId('ruleBuilderOpenPreview'));

      expect(screen.getByTestId('composeDiscoverChildMock')).toBeInTheDocument();
    });

    it('disables Preview while the sandbox is open', () => {
      renderFlyout({ mode: 'create', builderType: 'threshold' });

      fireEvent.click(screen.getByTestId('ruleBuilderOpenPreview'));

      expect(screen.getByTestId('ruleBuilderOpenPreview')).toBeDisabled();
    });
  });

  describe('isEditing prop', () => {
    beforeEach(() => {
      mockComposeDiscoverForm.mockClear();
    });

    it('passes isEditing=false in create mode', () => {
      renderFlyout({ mode: 'create' });
      expect(mockComposeDiscoverForm).toHaveBeenCalledWith(
        expect.objectContaining({ isEditing: false, preserveInitialGrouping: false })
      );
    });

    it('passes isEditing=true in edit mode', () => {
      renderFlyout({ mode: 'edit' });
      expect(mockComposeDiscoverForm).toHaveBeenCalledWith(
        expect.objectContaining({ isEditing: true, preserveInitialGrouping: true })
      );
    });

    it('passes isEditing=false in clone mode', () => {
      renderFlyout({ mode: 'clone' });
      expect(mockComposeDiscoverForm).toHaveBeenCalledWith(
        expect.objectContaining({ isEditing: false })
      );
    });

    it('keeps the reason of the cloned rule', () => {
      renderFlyout({
        mode: 'clone',
        rule: {
          id: 'rule-1',
          kind: 'alert',
          enabled: true,
          metadata: { name: 'Source rule' },
          time_field: '@timestamp',
          schedule: { every: '5m', lookback: '1m' },
          query: { base: 'FROM logs-*', breach: { segment: 'WHERE count > 100' } },
          recovery: { strategy: 'no_breach' },
          no_data: { strategy: 'ignore' },
          reason: { template: 'CPU {{ data.cpu }}' },
        } as any,
      });

      expect(readReason?.()).toEqual({ template: 'CPU {{ data.cpu }}' });
    });

    it('treats the cloned query as committed', () => {
      renderFlyout({
        mode: 'clone',
        rule: {
          id: 'rule-1',
          kind: 'signal',
          enabled: true,
          version: 1,
          metadata: { name: 'CPU high', tags: [] },
          time_field: '@timestamp',
          schedule: { every: '1m', lookback: '5m' },
          query: { base: 'FROM logs-* | LIMIT 1' },
          created_by: { profile_uid: 'test' },
          created_at: '2026-01-01T00:00:00Z',
          updated_by: { profile_uid: 'test' },
          updated_at: '2026-01-01T00:00:00Z',
        },
      });

      expect(getLatestFormProps().state.queryCommitted).toBe(true);
    });
  });

  describe('footer navigation', () => {
    it('shows Next button on non-final step', () => {
      renderFlyout();
      expect(screen.getByTestId('composeDiscoverNext')).toBeInTheDocument();
      expect(screen.queryByTestId('composeDiscoverSubmit')).not.toBeInTheDocument();
    });

    it('does not show Back button on the first step', () => {
      renderFlyout();
      expect(screen.queryByTestId('composeDiscoverBack')).not.toBeInTheDocument();
    });

    it('disables Next when query is not committed on alertCondition step', () => {
      renderFlyout();
      expect(screen.getByTestId('composeDiscoverNext')).toBeDisabled();
    });

    it('advances to recovery step when validateStep passes', async () => {
      renderFlyout({ mode: 'create' });
      commitValidAlertQuery();

      await clickComposeDiscoverNext();

      expect(getLatestFormProps().state.step).toBe(1);
    });

    it('stays on alert condition step when validateStep fails', async () => {
      renderFlyout({
        mode: 'edit',
        ruleId: 'rule-1',
        rule: {
          id: 'rule-1',
          kind: 'signal',
          enabled: true,
          version: 1,
          metadata: { name: 'Signal rule', tags: [] },
          time_field: '@timestamp',
          schedule: { every: '1m', lookback: '5m' },
          query: { base: '', breach: { segment: '' } },
          created_by: { profile_uid: 'test' },
          created_at: '2026-01-01T00:00:00Z',
          updated_by: { profile_uid: 'test' },
          updated_at: '2026-01-01T00:00:00Z',
        },
      });

      expect(screen.getByTestId('composeDiscoverNext')).not.toBeDisabled();

      await clickComposeDiscoverNext();

      expect(getLatestFormProps().state.step).toBe(0);
    });
  });

  describe('unsaved-changes confirmation', () => {
    it('closes immediately when the form is pristine and the X button is clicked', () => {
      const onClose = jest.fn();
      renderFlyout({ onClose });

      fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('alertingV2ConfirmRuleCloseModal')).not.toBeInTheDocument();
    });

    it('closes immediately when the picker requests close and the form is pristine', () => {
      const onClose = jest.fn();
      const onHistoryBack = jest.fn();
      const closeRequestRef: React.MutableRefObject<(() => void) | null> = { current: null };
      renderFlyout({ onClose, onHistoryBack, closeRequestRef });

      act(() => {
        closeRequestRef.current?.();
      });

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onHistoryBack).not.toHaveBeenCalled();
      expect(screen.queryByTestId('alertingV2ConfirmRuleCloseModal')).not.toBeInTheDocument();
    });

    it('shows the confirmation modal when the picker requests close and the form is dirty', () => {
      const onClose = jest.fn();
      const onHistoryBack = jest.fn();
      const closeRequestRef: React.MutableRefObject<(() => void) | null> = { current: null };
      renderFlyout({ onClose, onHistoryBack, closeRequestRef });

      fireEvent.click(screen.getByTestId('mockMakeDirty'));
      act(() => {
        closeRequestRef.current?.();
      });

      expect(onClose).not.toHaveBeenCalled();
      expect(onHistoryBack).not.toHaveBeenCalled();
      expect(screen.getByTestId('alertingV2ConfirmRuleCloseModal')).toBeInTheDocument();
    });

    it('does not remount when the picker requests close again while the confirm is open', () => {
      const onClose = jest.fn();
      const onHistoryBack = jest.fn();
      const closeRequestRef: React.MutableRefObject<(() => void) | null> = { current: null };
      renderFlyout({ onClose, onHistoryBack, closeRequestRef });

      fireEvent.click(screen.getByTestId('mockMakeDirty'));
      act(() => {
        closeRequestRef.current?.();
        closeRequestRef.current?.();
      });

      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByTestId('alertingV2ConfirmRuleCloseModal')).toBeInTheDocument();
    });

    it('returns to the picker without confirm when EUI navigates back and the form is pristine', () => {
      const onClose = jest.fn();
      const onHistoryBack = jest.fn();
      renderFlyout({ onClose, onHistoryBack });

      act(() => {
        latestFlyoutOnClose?.(new MouseEvent('click'), { reason: 'navigation-back' });
      });

      expect(onClose).not.toHaveBeenCalled();
      expect(onHistoryBack).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('alertingV2ConfirmRuleCloseModal')).not.toBeInTheDocument();
    });

    it('shows the confirmation modal when EUI navigates back and the form is dirty', () => {
      const onClose = jest.fn();
      const onHistoryBack = jest.fn();
      renderFlyout({ onClose, onHistoryBack });

      fireEvent.click(screen.getByTestId('mockMakeDirty'));
      act(() => {
        latestFlyoutOnClose?.(new MouseEvent('click'), { reason: 'navigation-back' });
      });

      expect(onClose).not.toHaveBeenCalled();
      expect(onHistoryBack).not.toHaveBeenCalled();
      expect(screen.getByTestId('alertingV2ConfirmRuleCloseModal')).toBeInTheDocument();
    });

    it('"Discard changes" on Back unmounts the form without dismissing the picker', () => {
      const onClose = jest.fn();
      const onHistoryBack = jest.fn();
      renderFlyout({ onClose, onHistoryBack });

      fireEvent.click(screen.getByTestId('mockMakeDirty'));
      act(() => {
        latestFlyoutOnClose?.(new MouseEvent('click'), { reason: 'navigation-back' });
      });
      fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

      expect(onHistoryBack).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
    });

    it('pops the form session before discard returns to the options flyout', () => {
      const historyKey = Symbol('stackedCreate');
      const sessions = [
        { mainFlyoutId: 'options', historyKey, childHistory: [] as unknown[] },
        { mainFlyoutId: 'form', historyKey, childHistory: [] as unknown[] },
      ];
      const goBack = jest.fn(() => {
        sessions.pop();
      });
      jest.mocked(getFlyoutManagerStore).mockReturnValue({
        getState: () => ({ sessions }),
        goBack,
      } as unknown as ReturnType<typeof getFlyoutManagerStore>);

      const onClose = jest.fn();
      const onHistoryBack = jest.fn();
      renderFlyout({ onClose, onHistoryBack, historyKey });

      fireEvent.click(screen.getByTestId('mockMakeDirty'));
      act(() => {
        latestFlyoutOnClose?.(new MouseEvent('click'), { reason: 'navigation-back' });
      });
      fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

      expect(goBack).toHaveBeenCalledTimes(1);
      expect(goBack.mock.invocationCallOrder[0]).toBeLessThan(
        onHistoryBack.mock.invocationCallOrder[0]
      );
      expect(onHistoryBack).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
      expect(sessions.map((session) => session.mainFlyoutId)).toEqual(['options']);
    });

    it('"Continue editing" on Back keeps the flyout open', () => {
      const onClose = jest.fn();
      const onHistoryBack = jest.fn();
      renderFlyout({ onClose, onHistoryBack });

      fireEvent.click(screen.getByTestId('mockMakeDirty'));
      act(() => {
        latestFlyoutOnClose?.(new MouseEvent('click'), { reason: 'navigation-back' });
      });
      fireEvent.click(screen.getByTestId('confirmModalCancelButton'));

      expect(onClose).not.toHaveBeenCalled();
      expect(onHistoryBack).not.toHaveBeenCalled();
      expect(screen.queryByTestId('alertingV2ConfirmRuleCloseModal')).not.toBeInTheDocument();
      expect(screen.getByTestId('composeDiscoverFormMock')).toBeInTheDocument();
    });

    it('closes a dirty form when a cascade arrives and no picker is behind it', () => {
      const onClose = jest.fn();
      const onHistoryBack = jest.fn();
      renderFlyout({ onClose, onHistoryBack });

      fireEvent.click(screen.getByTestId('mockMakeDirty'));
      act(() => {
        latestFlyoutOnClose?.(new MouseEvent('click'), { reason: 'navigation-cascade' });
      });

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onHistoryBack).not.toHaveBeenCalled();
      expect(screen.queryByTestId('alertingV2ConfirmRuleCloseModal')).not.toBeInTheDocument();
    });

    it('confirms instead of discarding when a cascade arrives on a dirty form stacked on the picker', () => {
      const onClose = jest.fn();
      const onHistoryBack = jest.fn();
      renderFlyout({ onClose, onHistoryBack, stackedOnPicker: true });

      fireEvent.click(screen.getByTestId('mockMakeDirty'));
      act(() => {
        latestFlyoutOnClose?.(new MouseEvent('click'), { reason: 'navigation-cascade' });
      });

      expect(onClose).not.toHaveBeenCalled();
      expect(onHistoryBack).not.toHaveBeenCalled();
      expect(screen.getByTestId('alertingV2ConfirmRuleCloseModal')).toBeInTheDocument();
    });

    it('does not reregister again when a second cascade arrives while confirm is pending', () => {
      const onClose = jest.fn();
      const onHistoryBack = jest.fn();
      const closeRequestRef: React.MutableRefObject<(() => void) | null> = { current: null };
      renderFlyout({ onClose, onHistoryBack, closeRequestRef, stackedOnPicker: true });

      fireEvent.click(screen.getByTestId('mockMakeDirty'));
      const keyAfterEdit = latestFlyoutKey;
      act(() => {
        closeRequestRef.current?.();
        latestFlyoutOnClose?.(new MouseEvent('click'), { reason: 'navigation-cascade' });
      });

      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByTestId('alertingV2ConfirmRuleCloseModal')).toBeInTheDocument();
      expect(latestFlyoutKey).toBe(keyAfterEdit);
    });

    it('closes without confirm when a cascade arrives on a pristine form', () => {
      const onClose = jest.fn();
      const onHistoryBack = jest.fn();
      renderFlyout({ onClose, onHistoryBack });

      act(() => {
        latestFlyoutOnClose?.(new MouseEvent('click'), { reason: 'navigation-cascade' });
      });

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('alertingV2ConfirmRuleCloseModal')).not.toBeInTheDocument();
    });

    it('ignores a cascade while the unsaved-changes dialog is open', () => {
      const onClose = jest.fn();
      const onHistoryBack = jest.fn();
      renderFlyout({ onClose, onHistoryBack });

      fireEvent.click(screen.getByTestId('mockMakeDirty'));
      fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));
      act(() => {
        latestFlyoutOnClose?.(new MouseEvent('click'), { reason: 'navigation-cascade' });
      });

      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByTestId('alertingV2ConfirmRuleCloseModal')).toBeInTheDocument();
    });

    it('does not treat an auto-resolved builder time field as unsaved changes', () => {
      const onClose = jest.fn();
      renderFlyout({ onClose, builderType: 'threshold' });

      fireEvent.click(screen.getByTestId('mockResolveTimeField'));
      fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('alertingV2ConfirmRuleCloseModal')).not.toBeInTheDocument();
    });

    it('does not treat builder mount-time initialization as unsaved changes', () => {
      const onClose = jest.fn();
      renderFlyout({ onClose, builderType: 'threshold' });

      fireEvent.click(screen.getByTestId('mockInitBuilder'));
      fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('alertingV2ConfirmRuleCloseModal')).not.toBeInTheDocument();
    });

    it('shows the confirmation modal when the threshold builder has edits and Back is pressed', () => {
      const onClose = jest.fn();
      const onHistoryBack = jest.fn();
      renderFlyout({ onClose, onHistoryBack, builderType: 'threshold' });

      fireEvent.click(screen.getByTestId('mockMakeBuilderDirty'));
      act(() => {
        latestFlyoutOnClose?.(new MouseEvent('click'), { reason: 'navigation-back' });
      });

      expect(onClose).not.toHaveBeenCalled();
      expect(onHistoryBack).not.toHaveBeenCalled();
      expect(screen.getByTestId('alertingV2ConfirmRuleCloseModal')).toBeInTheDocument();
    });

    it('does not render a Cancel button in the footer', () => {
      renderFlyout({});

      expect(screen.queryByTestId('composeDiscoverCancel')).not.toBeInTheDocument();
    });

    it('keeps an edited form mounted when edit mode is dismissed', () => {
      const onClose = jest.fn();
      renderFlyout({ onClose, mode: 'edit' });

      fireEvent.click(screen.getByTestId('mockMakeDirty'));
      const keyAfterEdit = latestFlyoutKey;
      expect(latestFlyoutHasAnimation).toBeUndefined();
      fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByTestId('alertingV2ConfirmRuleCloseModal')).toBeInTheDocument();
      // EUI unregisters the session before onClose. Re-registering keeps the
      // panel up, and the query sandbox stays a child of that session.
      expect(latestFlyoutKey).toBe((keyAfterEdit ?? 0) + 1);
      // The remount must not replay the opening slide-in behind the modal.
      expect(latestFlyoutHasAnimation).toBe(false);
      expect(screen.getByTestId('composeDiscoverFormMock')).toBeInTheDocument();
    });

    it('shows the confirmation modal when the form is dirty and the X button is clicked', () => {
      const onClose = jest.fn();
      renderFlyout({ onClose });

      fireEvent.click(screen.getByTestId('mockMakeDirty'));
      fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByTestId('alertingV2ConfirmRuleCloseModal')).toBeInTheDocument();
    });

    it('"Continue editing" dismisses the modal and keeps the flyout open', () => {
      const onClose = jest.fn();
      renderFlyout({ onClose });

      fireEvent.click(screen.getByTestId('mockMakeDirty'));
      fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));
      fireEvent.click(screen.getByTestId('confirmModalCancelButton'));

      expect(onClose).not.toHaveBeenCalled();
      expect(screen.queryByTestId('alertingV2ConfirmRuleCloseModal')).not.toBeInTheDocument();
      expect(screen.getByTestId('composeDiscoverFormMock')).toBeInTheDocument();
    });

    it('"Discard changes" calls onClose', () => {
      const onClose = jest.fn();
      renderFlyout({ onClose });

      fireEvent.click(screen.getByTestId('mockMakeDirty'));
      fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));
      fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('shows confirmation in YAML mode when text differs from baseline', () => {
      const onClose = jest.fn();
      renderFlyout({ onClose });

      clickEditMode('yaml');

      fireEvent.click(screen.getByTestId('mockMakeYamlDirty'));
      fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByTestId('alertingV2ConfirmRuleCloseModal')).toBeInTheDocument();
    });

    it('closes immediately in YAML mode when text matches baseline', () => {
      const onClose = jest.fn();
      renderFlyout({ onClose });

      clickEditMode('yaml');

      fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('alertingV2ConfirmRuleCloseModal')).not.toBeInTheDocument();
    });

    it('"Continue editing" does not open sandbox when it was closed before close attempt', () => {
      const onClose = jest.fn();
      renderFlyout({ onClose, mode: 'edit' });

      expect(screen.queryByTestId('composeDiscoverChildMock')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('mockMakeDirty'));
      fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));
      fireEvent.click(screen.getByTestId('confirmModalCancelButton'));

      expect(screen.queryByTestId('composeDiscoverChildMock')).not.toBeInTheDocument();
    });

    it('"Continue editing" reopens sandbox in YAML mode', () => {
      const onClose = jest.fn();
      renderFlyout({ onClose });

      clickEditMode('yaml');

      expect(screen.getByTestId('composeDiscoverChildMock')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('mockMakeYamlDirty'));
      fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));
      fireEvent.click(screen.getByTestId('confirmModalCancelButton'));

      expect(screen.getByTestId('composeDiscoverChildMock')).toBeInTheDocument();
    });

    it('shows confirmation after editing in YAML mode and switching back to form mode', () => {
      const onClose = jest.fn();
      renderFlyout({ onClose });

      clickEditMode('yaml');
      fireEvent.click(screen.getByTestId('mockMakeYamlDirty'));
      clickEditMode('form');

      fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByTestId('alertingV2ConfirmRuleCloseModal')).toBeInTheDocument();
    });
  });

  describe('initialQuery from Discover', () => {
    const timeLiteralVariable: ESQLControlVariable[] = [
      { key: 'window', value: '15m', type: ESQLVariableType.TIME_LITERAL },
    ];

    it('treats a populated base-only query as committed', () => {
      renderFlyout({ initialQuery: 'FROM logs-* | LIMIT 500' });

      expect(getLatestFormProps().state.queryCommitted).toBe(true);
      expect(readCommittedQuery?.()).toEqual({
        base: 'FROM logs-* | LIMIT 500',
        breach: { segment: '' },
      });
      expect(screen.getByTestId('composeDiscoverNext')).not.toBeDisabled();
    });

    it('keeps a populated base-only query committed when Discover updates it', async () => {
      const props = {
        ...defaultProps,
        initialQuery: 'FROM logs-* | WHERE status >= 500',
      };
      const { rerender } = render(
        <TestWrapper>
          <ComposeDiscoverFlyout {...props} />
        </TestWrapper>
      );

      rerender(
        <TestWrapper>
          <ComposeDiscoverFlyout {...props} initialQuery="FROM metrics-* | LIMIT 500" />
        </TestWrapper>
      );

      await waitFor(() => {
        expect(getLatestFormProps().state.queryCommitted).toBe(true);
        expect(readCommittedQuery?.()).toEqual({
          base: 'FROM metrics-* | LIMIT 500',
          breach: { segment: '' },
        });
      });
    });

    it('shows unresolved variables in a callout and disables YAML Create rule', () => {
      renderFlyout({
        initialQuery: 'FROM logs-* | WHERE @timestamp > NOW() - ?window | LIMIT 5',
        esqlVariables: timeLiteralVariable,
      });

      const callout = screen.getByTestId('ruleV2FlyoutValidationErrors');
      expect(callout).toHaveTextContent('?window');
      expect(screen.getByTestId('composeDiscoverNext')).toBeDisabled();

      clickEditMode('yaml');

      expect(screen.getByTestId('composeDiscoverYamlSubmit')).toBeDisabled();
    });

    it('does not show a validation callout when all variables are inlined', () => {
      const esqlVariables: ESQLControlVariable[] = [
        { key: 'host', value: 'web-1', type: ESQLVariableType.VALUES },
      ];
      renderFlyout({
        initialQuery: 'FROM logs-* | WHERE host == ?host | LIMIT 5',
        esqlVariables,
      });

      expect(screen.queryByTestId('ruleV2FlyoutValidationErrors')).not.toBeInTheDocument();
    });

    it('updates validation when initialQuery changes before the form is edited', () => {
      const props = {
        ...defaultProps,
        initialQuery: 'FROM logs-* | LIMIT 5',
        esqlVariables: [] as ESQLControlVariable[],
      };
      const { rerender } = render(
        <TestWrapper>
          <ComposeDiscoverFlyout {...props} />
        </TestWrapper>
      );

      expect(screen.queryByTestId('ruleV2FlyoutValidationErrors')).not.toBeInTheDocument();

      rerender(
        <TestWrapper>
          <ComposeDiscoverFlyout
            {...props}
            initialQuery="FROM logs-* | WHERE host == ?host | LIMIT 5"
          />
        </TestWrapper>
      );

      expect(screen.getByTestId('ruleV2FlyoutValidationErrors')).toHaveTextContent('?host');
    });

    it('does not update the query after the user edits the form', () => {
      const props = {
        ...defaultProps,
        initialQuery: 'FROM logs-* | LIMIT 5',
        esqlVariables: [] as ESQLControlVariable[],
      };
      const { rerender } = render(
        <TestWrapper>
          <ComposeDiscoverFlyout {...props} />
        </TestWrapper>
      );

      fireEvent.click(screen.getByTestId('mockMakeDirty'));

      rerender(
        <TestWrapper>
          <ComposeDiscoverFlyout {...props} initialQuery="FROM metrics-* | LIMIT 5" />
        </TestWrapper>
      );

      expect(screen.queryByTestId('ruleV2FlyoutValidationErrors')).not.toBeInTheDocument();
    });
  });

  describe('initialQuery in builder mode', () => {
    it('seeds the form query when the Discover query is a parseable loose query', () => {
      renderFlyout({
        builderType: 'threshold',
        initialQuery: 'FROM logs-* | WHERE status >= 500',
      });

      const committed = readCommittedQuery?.();
      expect(committed?.base).toContain('FROM logs-*');
      expect(committed?.breach.segment).toContain('WHERE');
    });

    it('seeds the form query when the Discover query is a full threshold query', () => {
      renderFlyout({
        builderType: 'threshold',
        initialQuery: 'FROM logs-* | STATS count = COUNT(*) | WHERE count > 100',
      });

      const committed = readCommittedQuery?.();
      expect(committed?.base).toContain('FROM logs-*');
      expect(committed?.breach.segment).toContain('WHERE');
    });

    it('keeps the form query empty when the Discover query is unparseable', () => {
      renderFlyout({
        builderType: 'threshold',
        initialQuery: 'ROW x = 1',
      });

      const committed = readCommittedQuery?.();
      expect(committed?.base).toBe('');
      expect(committed?.breach.segment).toBe('');
    });

    it('keeps the form query empty when the Discover query has syntax errors', () => {
      renderFlyout({
        builderType: 'threshold',
        initialQuery: 'FROM logs-* | WERE status >= 500',
      });

      const committed = readCommittedQuery?.();
      expect(committed?.base).toBe('');
      expect(committed?.breach.segment).toBe('');
    });

    const registerCustomBuilder = (overrides: Partial<RuleBuilderDefinition> = {}) => {
      const ruleBuilderRegistry = new RuleBuilderRegistry();
      ruleBuilderRegistry.register({
        type: 'custom-builder',
        stepTitle: 'Custom',
        createDefaultState: () => ({ marker: 'custom-default' }),
        renderStep: () => null,
        renderRecoveryStep: () => null,
        parseState: () => null,
        ...overrides,
      });
      return ruleBuilderRegistry;
    };

    it('does not seed a builder without seedFromQuery, even for a query threshold would accept', () => {
      renderFlyout({
        ruleBuilderRegistry: registerCustomBuilder(),
        builderType: 'custom-builder',
        initialQuery: 'FROM logs-*',
      });

      const committed = readCommittedQuery?.();
      expect(committed?.base).toBe('');
      expect(committed?.breach.segment).toBe('');
      expect(screen.getByTestId('mockBuilderState')).toHaveTextContent(
        '{"marker":"custom-default"}'
      );
    });

    it('seeds a builder from the Discover query through seedFromQuery', () => {
      renderFlyout({
        ruleBuilderRegistry: registerCustomBuilder({
          seedFromQuery: (query) => ({ seededFrom: query }),
        }),
        builderType: 'custom-builder',
        initialQuery: 'FROM logs-* | WHERE status >= 500',
      });

      expect(screen.getByTestId('mockBuilderState')).toHaveTextContent(
        '{"seededFrom":"FROM logs-* | WHERE status >= 500"}'
      );
      expect(readCommittedQuery?.()?.base).toContain('FROM logs-*');
    });

    it('keeps falsy state returned by seedFromQuery', () => {
      renderFlyout({
        ruleBuilderRegistry: registerCustomBuilder({ seedFromQuery: () => 0 }),
        builderType: 'custom-builder',
        initialQuery: 'FROM logs-*',
      });

      expect(screen.getByTestId('mockBuilderState')).toHaveTextContent(/^0$/);
    });

    it('ignores the Discover query when seedFromQuery returns null', () => {
      renderFlyout({
        ruleBuilderRegistry: registerCustomBuilder({ seedFromQuery: () => null }),
        builderType: 'custom-builder',
        initialQuery: 'FROM logs-* | WHERE status >= 500',
      });

      const committed = readCommittedQuery?.();
      expect(committed?.base).toBe('');
      expect(screen.getByTestId('mockBuilderState')).toHaveTextContent(
        '{"marker":"custom-default"}'
      );
    });

    it('still seeds the form query for ES|QL mode (no builderType) with any valid query', () => {
      renderFlyout({
        initialQuery: 'FROM logs-* | WHERE status >= 500',
      });

      const committed = readCommittedQuery?.();
      expect(committed?.base).toContain('FROM logs-*');
      expect(committed?.breach.segment).toContain('WHERE');
    });
  });

  describe('YAML save submission', () => {
    const validSplitYamlValues: FormValues = {
      kind: 'alert',
      metadata: { name: 'Test rule', enabled: true, description: '', tags: [] },
      timeField: '@timestamp',
      schedule: { every: '1m', lookback: '5m' },
      query: {
        base: 'FROM logs-*',
        breach: { segment: '| WHERE count > 100' },
      },
      stateTransitionAlertDelayMode: 'immediate',
      stateTransitionRecoveryDelayMode: 'immediate',
      artifacts: [],
    };

    const unifiedAlertYamlValues: FormValues = {
      ...validSplitYamlValues,
      query: {
        base: 'FROM logs-*',
        breach: { segment: '' },
      },
    };

    it('allows YAML save for an alert whose query keeps everything in base', async () => {
      const onCreateRule = jest.fn();
      mockParseYamlToFormValues = () => ({
        values: validSplitYamlValues,
        error: null,
      });
      renderFlyout({
        onCreateRule,
        initialQuery: 'FROM logs-* | WHERE count > 100',
      });

      clickEditMode('yaml');
      mockParseYamlToFormValues = () => ({
        values: unifiedAlertYamlValues,
        error: null,
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('composeDiscoverYamlSubmit'));
      });

      await waitFor(() => {
        expect(onCreateRule).toHaveBeenCalledTimes(1);
      });
    });

    it('allows YAML save for a valid split alert', async () => {
      const onCreateRule = jest.fn();
      mockParseYamlToFormValues = () => ({
        values: validSplitYamlValues,
        error: null,
      });
      renderFlyout({
        onCreateRule,
        initialQuery: 'FROM logs-* | WHERE count > 100',
      });

      clickEditMode('yaml');

      await act(async () => {
        fireEvent.click(screen.getByTestId('composeDiscoverYamlSubmit'));
      });

      await waitFor(() => {
        expect(onCreateRule).toHaveBeenCalledTimes(1);
      });
    });

    describe('reason template', () => {
      const getParseError = (template: string): string => {
        const parsed = parseReasonTemplate(template);
        if (parsed.valid) {
          throw new Error('Expected the template not to parse');
        }
        return parsed.message;
      };

      const saveYamlWithReason = async (template: string, onCreateRule = jest.fn()) => {
        mockParseYamlToFormValues = () => ({
          values: { ...validSplitYamlValues, reason: { template } },
          error: null,
        });
        renderFlyout({ onCreateRule, initialQuery: 'FROM logs-* | WHERE count > 100' });
        clickEditMode('yaml');

        await act(async () => {
          fireEvent.click(screen.getByTestId('composeDiscoverYamlSubmit'));
        });
        return onCreateRule;
      };

      it('saves a reason template that parses', async () => {
        const onCreateRule = await saveYamlWithReason('CPU on {{ data.host.name }}');

        await waitFor(() => {
          expect(onCreateRule).toHaveBeenCalledTimes(1);
        });
        expect(screen.queryByTestId('ruleV2FlyoutYamlReasonError')).not.toBeInTheDocument();
      });

      it.each([
        ['an unclosed expression', 'CPU on {{ data.host'],
        ['an unknown filter', '{{ data.cpu | upcasee }}'],
      ])('does not save %s and shows what the parser reports', async (_name, template) => {
        const onCreateRule = await saveYamlWithReason(template);

        expect(onCreateRule).not.toHaveBeenCalled();
        expect(screen.getByTestId('ruleV2FlyoutYamlReasonError')).toHaveTextContent(
          getParseError(template)
        );
      });

      it('clears the error when the YAML changes', async () => {
        await saveYamlWithReason('CPU on {{ data.host');
        expect(screen.getByTestId('ruleV2FlyoutYamlReasonError')).toBeInTheDocument();

        fireEvent.click(screen.getByTestId('mockMakeYamlDirty'));

        expect(screen.queryByTestId('ruleV2FlyoutYamlReasonError')).not.toBeInTheDocument();
      });
    });
  });

  describe('prefilled ES|QL creation', () => {
    const initialRule = {
      kind: 'alert',
      metadata: { 
        name: 'High latency',
        description: 'Latency by service',
        tags: ['performance'],
        routing_tags: ['on-call'],
      },
      reason: { template: 'High latency' },
      time_field: '@timestamp',
      schedule: { every: '5m', lookback: '15m' },
      query: {
        base: 'FROM logs-* | STATS latency = MAX(duration) BY service',
        breach: { segment: 'WHERE latency > 500' },
      },
      recovery: { strategy: 'condition', segment: 'WHERE latency <= 400' },
      grouping: { fields: ['service'] },
      no_data: { strategy: 'keep_last' },
    } satisfies ComposeDiscoverFlyoutProps['initialRule'];

    it('seeds the sandbox with the split query and custom recovery', () => {
      renderFlyout({ initialRule });
      expect(getLatestFormProps().preserveInitialGrouping).toBe(true);
      expect(getLatestFormProps().state.queryCommitted).toBe(true);
      openSandbox();
      expect(sandboxFlyoutProps?.query).toEqual(initialRule.query);
      expect(readRecovery?.()).toMatchObject(initialRule.recovery);
    });

    it.each([false, true])('submits the prefilled rule (edited: %s)', async (editName) => {
      const onCreateRule = jest.fn();
      renderFlyout({ initialRule, onCreateRule });
      if (editName) {
        fireEvent.click(screen.getByTestId('mockMakeDirty'));
      }
      await clickComposeDiscoverNext();
      await clickComposeDiscoverNext();
      await clickComposeDiscoverNext();
      await act(async () => {
        fireEvent.click(screen.getByTestId('composeDiscoverSubmit'));
      });
      expect(onCreateRule).toHaveBeenCalledWith(
        expect.objectContaining({
          ...initialRule,
          metadata: {
            ...initialRule.metadata,
            name: editName ? 'changed' : initialRule.metadata.name,
          },
        })
      );
    });
  });

  describe('create from template rule', () => {
    const templateRule = {
      id: '',
      kind: 'alert' as const,
      enabled: false,
      metadata: {
        name: '[Kubernetes OTel] Pod CrashLoopBackOff',
        description: 'Alerts when containers have a high restart count',
        tags: ['Kubernetes'],
        version: 1,
      },
      time_field: '@timestamp',
      schedule: { every: '1m', lookback: '15m' },
      query: {
        base: 'TS metrics-k8sclusterreceiver.otel-* | STATS restarts = MAX(k8s.container.restarts) BY k8s.pod.name',
        breach: { segment: 'WHERE restarts > 0 | SORT restarts DESC | LIMIT 50' },
      },
      created_by: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_by: null,
      updated_at: '2026-01-01T00:00:00.000Z',
    };

    it('commits the template query in create mode so the flyout shows it', () => {
      renderFlyout({ mode: 'create', rule: templateRule as any });

      expect(getLatestFormProps().state.queryCommitted).toBe(true);
      expect(readCommittedQuery?.()).toEqual({
        base: templateRule.query.base,
        breach: { segment: templateRule.query.breach.segment },
      });
      expect(screen.getByTestId('composeDiscoverNext')).not.toBeDisabled();
    });

    it('does not commit an empty template query in create mode', () => {
      renderFlyout({
        mode: 'create',
        rule: {
          ...templateRule,
          query: { base: '', breach: { segment: '' } },
        } as any,
      });

      expect(getLatestFormProps().state.queryCommitted).toBe(false);
      expect(screen.getByTestId('composeDiscoverNext')).toBeDisabled();
    });
  });

  describe('handleSandboxApply', () => {
    it('runs heuristic split and commits the result in create + alert unified editor', () => {
      renderFlyout({ mode: 'create' });
      openSandbox();

      expect(sandboxFlyoutProps).toBeDefined();
      act(() => {
        sandboxFlyoutProps?.onQueryChange?.({
          base: 'FROM logs-* | WHERE count > 100',
          breach: { segment: '' },
        });
      });
      act(() => {
        fireEvent.click(screen.getByTestId('mockSandboxApply'));
      });

      const committed = readCommittedQuery?.();
      expect(committed?.base).toContain('FROM logs-*');
      expect(committed?.breach.segment).toContain('WHERE count > 100');
      expect(screen.getByTestId('composeDiscoverNext')).not.toBeDisabled();
    });

    it('runs heuristic split and commits the result in edit + alert unified editor', () => {
      renderFlyout({
        mode: 'edit',
        rule: {
          id: 'rule-1',
          kind: 'alert',
          enabled: true,
          version: 1,
          metadata: { name: 'Edit rule', tags: [] },
          time_field: '@timestamp',
          schedule: { every: '1m', lookback: '5m' },
          query: {
            base: 'FROM logs-*',
            breach: { segment: '| WHERE count > 100' },
          },
          created_by: { profile_uid: 'test' },
          created_at: '2026-01-01T00:00:00Z',
          updated_by: { profile_uid: 'test' },
          updated_at: '2026-01-01T00:00:00Z',
        },
      });

      act(() => {
        mockComposeDiscoverForm.mock.calls[
          mockComposeDiscoverForm.mock.calls.length - 1
        ][0].dispatch({ type: 'OPEN_CHILD_FOR_STEP', step: 0, isAlert: true });
      });

      expect(sandboxFlyoutProps).toBeDefined();
      act(() => {
        sandboxFlyoutProps?.onQueryChange?.({
          base: 'FROM logs-* | WHERE count > 200',
          breach: { segment: '' },
        });
      });
      act(() => {
        fireEvent.click(screen.getByTestId('mockSandboxApply'));
      });

      const committed = readCommittedQuery?.();
      expect(committed?.base).toContain('FROM logs-*');
      expect(committed?.breach.segment).toContain('WHERE count > 200');
    });

    it('does not re-split in edit mode YAML and commits the sandbox structure as-is', () => {
      const editFormValues: FormValues = {
        kind: 'alert',
        metadata: { name: 'Edit rule', enabled: true, description: '', tags: [] },
        timeField: '@timestamp',
        schedule: { every: '1m', lookback: '5m' },
        query: {
          base: 'FROM logs-*',
          breach: { segment: '| WHERE count > 100' },
        },
        stateTransitionAlertDelayMode: 'immediate',
        stateTransitionRecoveryDelayMode: 'immediate',
        artifacts: [],
      };

      mockParseYamlToFormValues = () => ({
        values: editFormValues,
        error: null,
      });

      renderFlyout({
        mode: 'edit',
        rule: {
          id: 'rule-1',
          kind: 'alert',
          enabled: true,
          version: 1,
          metadata: { name: 'Edit rule', tags: [] },
          time_field: '@timestamp',
          schedule: { every: '1m', lookback: '5m' },
          query: {
            base: 'FROM logs-*',
            breach: { segment: '| WHERE count > 100' },
          },
          created_by: { profile_uid: 'test' },
          created_at: '2026-01-01T00:00:00Z',
          updated_by: { profile_uid: 'test' },
          updated_at: '2026-01-01T00:00:00Z',
        },
      });

      clickEditMode('yaml');
      expect(sandboxFlyoutProps).toBeDefined();

      act(() => {
        sandboxFlyoutProps?.onQueryChange?.({
          base: 'FROM metrics-*',
          breach: { segment: '| WHERE count > 50' },
        });
      });
      act(() => {
        fireEvent.click(screen.getByTestId('mockSandboxApply'));
      });

      const committed = readCommittedQuery?.();
      expect(committed).toEqual({
        base: 'FROM metrics-*',
        breach: { segment: '| WHERE count > 50' },
      });
    });

    it('commits manual split base/alert verbatim without running the heuristic', () => {
      renderFlyout({ mode: 'create' });
      openSandbox();

      expect(sandboxFlyoutProps).toBeDefined();
      act(() => {
        sandboxFlyoutProps?.onQueryChange?.({
          base: 'FROM logs-* | WHERE count > 100',
          breach: { segment: '' },
        });
      });
      clickSplitBaseAndAlert();

      expect(sandboxFlyoutProps?.query).toMatchObject({
        base: 'FROM logs-*',
        breach: { segment: '| WHERE count > 100' },
      });

      const manualSplitQuery: RuleQuery = {
        base: 'FROM custom-base',
        breach: { segment: '| WHERE custom > 1' },
      };
      act(() => {
        sandboxFlyoutProps?.onQueryChange?.(manualSplitQuery);
      });
      act(() => {
        fireEvent.click(screen.getByTestId('mockSandboxApply'));
      });

      expect(readCommittedQuery?.()).toEqual(manualSplitQuery);
    });

    it('keeps an empty segment when manual split is applied without an alert condition', () => {
      renderFlyout({ mode: 'create' });
      openSandbox();

      act(() => {
        sandboxFlyoutProps?.onQueryChange?.({
          base: 'FROM logs-* | STATS count = COUNT(*) BY host.name',
          breach: { segment: '' },
        });
      });
      clickSplitBaseAndAlert();

      // Simulate user leaving alert condition tab empty
      act(() => {
        sandboxFlyoutProps?.onQueryChange?.({
          base: 'FROM logs-* | STATS count = COUNT(*) BY host.name',
          breach: { segment: '' },
        });
      });
      act(() => {
        fireEvent.click(screen.getByTestId('mockSandboxApply'));
      });

      // Leaving everything in base is valid; the breach block is simply omitted on save.
      expect(readCommittedQuery?.()).toEqual({
        base: 'FROM logs-* | STATS count = COUNT(*) BY host.name',
        breach: { segment: '' },
      });
    });

    it('preserves custom recovery when applying manual split edits', () => {
      renderFlyout({
        mode: 'edit',
        rule: {
          id: 'rule-1',
          kind: 'alert',
          enabled: true,
          version: 1,
          metadata: { name: 'Edit rule', tags: [] },
          time_field: '@timestamp',
          schedule: { every: '1m', lookback: '5m' },
          query: {
            base: 'FROM logs-*',
            breach: { segment: '| WHERE count > 100' },
          },
          recovery: { strategy: 'condition', segment: '| WHERE count < 50' },
          created_by: { profile_uid: 'test' },
          created_at: '2026-01-01T00:00:00Z',
          updated_by: { profile_uid: 'test' },
          updated_at: '2026-01-01T00:00:00Z',
        },
      });

      act(() => {
        mockComposeDiscoverForm.mock.calls[
          mockComposeDiscoverForm.mock.calls.length - 1
        ][0].dispatch({ type: 'OPEN_CHILD_FOR_STEP', step: 0, isAlert: true });
      });

      expect(sandboxFlyoutProps?.recovery).toEqual({
        strategy: 'condition',
        segment: '| WHERE count < 50',
      });

      act(() => {
        sandboxFlyoutProps?.onQueryChange?.({
          base: 'FROM logs-* | WHERE count > 100',
          breach: { segment: '' },
        });
      });
      clickSplitBaseAndAlert();

      expect(sandboxFlyoutProps?.query).toMatchObject({
        base: 'FROM logs-*',
        breach: { segment: '| WHERE count > 100' },
      });

      act(() => {
        sandboxFlyoutProps?.onQueryChange?.({
          base: 'FROM logs-*',
          breach: { segment: '| WHERE count > 200' },
        });
      });
      act(() => {
        fireEvent.click(screen.getByTestId('mockSandboxApply'));
      });

      expect(readCommittedQuery?.()).toEqual({
        base: 'FROM logs-*',
        breach: { segment: '| WHERE count > 200' },
      });
      expect(readRecovery?.()).toEqual({
        strategy: 'condition',
        segment: '| WHERE count < 50',
      });
    });

    it('commits subsequent recovery edits when manualSplitEnabled is stale from alert condition', async () => {
      renderFlyout({ mode: 'create' });
      openSandbox();

      act(() => {
        sandboxFlyoutProps?.onQueryChange?.({
          base: 'FROM logs-* | WHERE count > 100',
          breach: { segment: '' },
        });
      });
      clickSplitBaseAndAlert();

      act(() => {
        sandboxFlyoutProps?.onQueryChange?.({
          base: 'FROM logs-*',
          breach: { segment: '| WHERE count > 100' },
        });
      });
      act(() => {
        fireEvent.click(screen.getByTestId('mockSandboxApply'));
      });

      await clickComposeDiscoverNext();

      act(() => {
        getLatestFormProps().onRecoveryTypeChange('condition');
      });

      const firstRecoveryEdit: RuleRecovery = {
        strategy: 'condition',
        segment: '| WHERE count < 50',
      };
      act(() => {
        sandboxFlyoutProps?.onRecoveryChange?.(firstRecoveryEdit);
      });
      act(() => {
        fireEvent.click(screen.getByTestId('mockSandboxApply'));
      });
      expect(readRecovery?.()).toEqual(firstRecoveryEdit);

      act(() => {
        getLatestFormProps().dispatch({ type: 'OPEN_CHILD_FOR_STEP', step: 1, isAlert: true });
      });

      const secondRecoveryEdit: RuleRecovery = {
        strategy: 'condition',
        segment: '| WHERE count < 10',
      };
      act(() => {
        sandboxFlyoutProps?.onRecoveryChange?.(secondRecoveryEdit);
      });
      act(() => {
        fireEvent.click(screen.getByTestId('mockSandboxApply'));
      });

      expect(readRecovery?.()).toEqual(secondRecoveryEdit);
    });
  });

  describe('sandbox time field selection', () => {
    it('keeps a manually selected sandbox time field instead of reverting to the form value (#281806)', () => {
      renderFlyout({ mode: 'create' });
      openSandbox();

      const select = screen.getByTestId('querySandboxTimeField') as HTMLSelectElement;
      expect(select.value).toBe('@timestamp');

      act(() => {
        fireEvent.change(select, { target: { value: 'event.ingested' } });
      });

      expect(select.value).toBe('event.ingested');

      act(() => {
        fireEvent.click(screen.getByTestId('mockSandboxApply'));
      });

      expect(readTimeField?.()).toBe('event.ingested');
    });

    it('syncs a form-step time field change into the draft while the sandbox is closed', () => {
      renderFlyout({ mode: 'create' });
      openSandbox();
      fireEvent.click(screen.getByTestId('composeDiscoverChildMockClose'));

      act(() => {
        fireEvent.click(screen.getByTestId('mockSetFormTimeField'));
      });
      act(() => {
        getLatestFormProps().dispatch({ type: 'OPEN_CHILD_FOR_STEP', step: 0, isAlert: true });
      });

      expect(sandboxFlyoutProps?.timeField).toBe('event.ingested');
    });
  });

  describe('manual split mode', () => {
    it('shows the split button before any query is typed', () => {
      renderFlyout({ mode: 'create' });
      openSandbox();

      // The gear menu is the entry point; the split action lives inside it.
      expect(screen.getByTestId('querySandboxSettingsButton')).toBeInTheDocument();
      openSandboxSettings();
      expect(screen.getByTestId('querySandboxSplitBaseAndAlert')).toBeInTheDocument();
    });

    it('shows split controls in edit mode when the sandbox is open', () => {
      renderFlyout({
        mode: 'edit',
        rule: {
          id: 'rule-1',
          kind: 'alert',
          enabled: true,
          version: 1,
          metadata: { name: 'Edit rule', tags: [] },
          time_field: '@timestamp',
          schedule: { every: '1m', lookback: '5m' },
          query: {
            base: 'FROM logs-*',
            breach: { segment: '| WHERE count > 100' },
          },
          created_by: { profile_uid: 'test' },
          created_at: '2026-01-01T00:00:00Z',
          updated_by: { profile_uid: 'test' },
          updated_at: '2026-01-01T00:00:00Z',
        },
      });

      act(() => {
        getLatestFormProps().dispatch({ type: 'OPEN_CHILD_FOR_STEP', step: 0, isAlert: true });
      });

      expect(screen.getByTestId('querySandboxSettingsButton')).toBeInTheDocument();
      expect(screen.getByTestId('querySandboxUnifiedHelper')).toBeInTheDocument();
      openSandboxSettings();
      expect(screen.getByTestId('querySandboxSplitBaseAndAlert')).toBeInTheDocument();
    });

    it('resets manual split when the sandbox is closed without Apply', () => {
      renderFlyout({ mode: 'create' });
      openSandbox();

      act(() => {
        sandboxFlyoutProps?.onQueryChange?.({
          base: 'FROM logs-* | WHERE count > 100',
          breach: { segment: '' },
        });
      });
      clickSplitBaseAndAlert();
      expect(getLatestFormProps().state.manualSplitEnabled).toBe(true);

      fireEvent.click(screen.getByTestId('composeDiscoverChildMockClose'));

      expect(getLatestFormProps().state.manualSplitEnabled).toBe(false);
    });

    it('keeps manual split enabled after Apply in manual split mode', () => {
      renderFlyout({ mode: 'create' });
      openSandbox();

      act(() => {
        sandboxFlyoutProps?.onQueryChange?.({
          base: 'FROM logs-* | WHERE count > 100',
          breach: { segment: '' },
        });
      });
      clickSplitBaseAndAlert();

      const manualSplitQuery: RuleQuery = {
        base: 'FROM logs-*',
        breach: { segment: '| WHERE count > 100' },
      };
      act(() => {
        sandboxFlyoutProps?.onQueryChange?.(manualSplitQuery);
      });
      act(() => {
        fireEvent.click(screen.getByTestId('mockSandboxApply'));
      });

      expect(getLatestFormProps().state.manualSplitEnabled).toBe(true);
    });

    it('resets manual split when switching to YAML mode', () => {
      renderFlyout({ mode: 'create' });
      openSandbox();

      act(() => {
        sandboxFlyoutProps?.onQueryChange?.({
          base: 'FROM logs-* | WHERE count > 100',
          breach: { segment: '' },
        });
      });
      clickSplitBaseAndAlert();
      expect(getLatestFormProps().state.manualSplitEnabled).toBe(true);

      const manualSplitQuery: RuleQuery = {
        base: 'FROM logs-*',
        breach: { segment: '| WHERE count > 100' },
      };
      act(() => {
        sandboxFlyoutProps?.onQueryChange?.(manualSplitQuery);
      });
      act(() => {
        fireEvent.click(screen.getByTestId('mockSandboxApply'));
      });
      expect(getLatestFormProps().state.manualSplitEnabled).toBe(true);
      expect(screen.queryByTestId('composeDiscoverChildMock')).not.toBeInTheDocument();

      clickEditMode('yaml');
      clickEditMode('form');

      expect(getLatestFormProps().state.manualSplitEnabled).toBe(false);
    });

    it('shows split controls and unified helper on the alert condition step only', () => {
      renderFlyout({ mode: 'create' });
      openSandbox();

      act(() => {
        sandboxFlyoutProps?.onQueryChange?.({
          base: 'FROM logs-* | WHERE count > 100',
          breach: { segment: '' },
        });
      });

      expect(screen.getByTestId('querySandboxSettingsButton')).toBeInTheDocument();
      expect(screen.getByTestId('querySandboxUnifiedHelper')).toBeInTheDocument();
      openSandboxSettings();
      expect(screen.getByTestId('querySandboxSplitBaseAndAlert')).toBeInTheDocument();
    });

    it('hides split controls and unified helper on the custom recovery step', async () => {
      renderFlyout({ mode: 'create' });
      openSandbox();

      act(() => {
        sandboxFlyoutProps?.onQueryChange?.({
          base: 'FROM logs-* | WHERE count > 100',
          breach: { segment: '' },
        });
      });
      act(() => {
        fireEvent.click(screen.getByTestId('mockSandboxApply'));
      });

      await clickComposeDiscoverNext();

      act(() => {
        getLatestFormProps().onRecoveryTypeChange('condition');
      });

      expect(screen.getByTestId('composeDiscoverChildMock')).toBeInTheDocument();
      // The gear menu (and therefore the split action) is not rendered on recovery.
      expect(screen.queryByTestId('querySandboxSettingsButton')).not.toBeInTheDocument();
      expect(screen.queryByTestId('querySandboxSplitBaseAndAlert')).not.toBeInTheDocument();
      expect(screen.queryByTestId('querySandboxUseSingleEditor')).not.toBeInTheDocument();
      expect(screen.queryByTestId('querySandboxUnifiedHelper')).not.toBeInTheDocument();
      expect(screen.queryByTestId('querySandboxManualSplitHelper')).not.toBeInTheDocument();
    });
  });

  describe('forced YAML mode for non-representable rules', () => {
    // An independent recovery query has no Form-view editor, so it is YAML-only.
    const nonRepresentableRule = {
      id: 'test-rule-id',
      kind: 'alert' as const,
      enabled: true,
      metadata: { name: 'Recovery query alert', tags: [] },
      time_field: '@timestamp',
      schedule: { every: '5m', lookback: '1m' },
      query: {
        base: 'FROM logs-* | STATS c = COUNT(*) BY h',
        breach: { segment: 'WHERE c > 10' },
      },
      recovery: { strategy: 'query' as const, query: 'FROM logs-* | WHERE c < 5' },
    };

    const representableRule = {
      id: 'test-rule-id',
      kind: 'alert' as const,
      enabled: true,
      metadata: { name: 'Condition recovery alert', tags: [] },
      time_field: '@timestamp',
      schedule: { every: '5m', lookback: '1m' },
      query: {
        base: 'FROM logs-*',
        breach: { segment: 'WHERE count > 100' },
      },
      recovery: { strategy: 'condition' as const, segment: 'WHERE count < 50' },
    };

    it('opens in YAML mode with sandbox when rule is non-representable', () => {
      renderFlyout({ mode: 'edit', rule: nonRepresentableRule as any });

      expect(screen.getByTestId('yamlRuleFormMock')).toBeInTheDocument();
      expect(screen.queryByTestId('composeDiscoverFormMock')).not.toBeInTheDocument();
      expect(screen.getByTestId('composeDiscoverChildMock')).toBeInTheDocument();
    });

    it('disables the edit mode toggle for non-representable rules', () => {
      renderFlyout({ mode: 'edit', rule: nonRepresentableRule as any });

      const toggle = screen.getByTestId('composeDiscoverEditModeToggle');
      const buttons = toggle.querySelectorAll('button');
      buttons.forEach((btn) => expect(btn).toBeDisabled());
    });

    it('opens in form mode for representable rules', () => {
      renderFlyout({ mode: 'edit', rule: representableRule as any });

      expect(screen.getByTestId('composeDiscoverFormMock')).toBeInTheDocument();
      expect(screen.queryByTestId('yamlRuleFormMock')).not.toBeInTheDocument();
    });

    it('does not disable the toggle for representable rules', () => {
      renderFlyout({ mode: 'edit', rule: representableRule as any });

      const toggle = screen.getByTestId('composeDiscoverEditModeToggle');
      const buttons = toggle.querySelectorAll('button');
      buttons.forEach((btn) => expect(btn).not.toBeDisabled());
    });

    it.each(['and', 'or'] as const)(
      'opens in YAML mode when pending joins count and timeframe with %s',
      (operator) => {
        renderFlyout({
          mode: 'edit',
          rule: {
            ...representableRule,
            state_transition: { pending: { count: 3, timeframe: '5m', operator } },
          } as any,
        });

        expect(screen.getByTestId('yamlRuleFormMock')).toBeInTheDocument();
        expect(screen.queryByTestId('composeDiscoverFormMock')).not.toBeInTheDocument();
      }
    );

    it.each(['and', 'or'] as const)(
      'opens in YAML mode when recovering joins count and timeframe with %s',
      (operator) => {
        renderFlyout({
          mode: 'edit',
          rule: {
            ...representableRule,
            recovery: { strategy: 'no_breach' as const },
            state_transition: { recovering: { count: 4, timeframe: '20m', operator } },
          } as any,
        });

        expect(screen.getByTestId('yamlRuleFormMock')).toBeInTheDocument();
      }
    );

    it('keeps the form toggle locked when recovery becomes manual while recovering still joins both thresholds', () => {
      renderFlyout({
        mode: 'edit',
        rule: {
          ...representableRule,
          recovery: { strategy: 'no_breach' as const },
          state_transition: {
            pending: { count: 3 },
            recovering: { count: 4, timeframe: '20m', operator: 'and' as const },
          },
        } as any,
      });

      screen
        .getByTestId('composeDiscoverEditModeToggle')
        .querySelectorAll('button')
        .forEach((btn) => expect(btn).toBeDisabled());

      const stillCombined: FormValues = {
        ...defaultYamlFormValues,
        kind: 'alert',
        recovery: { strategy: 'manual' },
        noData: { strategy: 'ignore' },
        query: { base: 'FROM logs-*', breach: { segment: 'WHERE count > 100' } },
        stateTransition: {
          pendingCount: 3,
          pendingTimeframe: null,
          recoveringCount: 4,
          recoveringTimeframe: '20m',
          recoveringOperator: 'and',
        },
        stateTransitionAlertDelayMode: 'breaches',
        stateTransitionRecoveryDelayMode: 'duration',
      };
      mockParseYamlToFormValues = () => ({ values: stillCombined, error: null });
      act(() => {
        yamlRuleFormProps?.onBlurSync(stillCombined);
      });

      screen
        .getByTestId('composeDiscoverEditModeToggle')
        .querySelectorAll('button')
        .forEach((btn) => expect(btn).toBeDisabled());

      clickEditMode('form');

      expect(screen.getByTestId('yamlRuleFormMock')).toBeInTheDocument();
      expect(screen.queryByTestId('composeDiscoverFormMock')).not.toBeInTheDocument();
    });

    it('unlocks the form toggle once a manual rule no longer joins both recovering thresholds', () => {
      renderFlyout({
        mode: 'edit',
        rule: {
          ...representableRule,
          recovery: { strategy: 'manual' as const },
          state_transition: {
            pending: { count: 3 },
            recovering: { count: 4, timeframe: '20m', operator: 'and' as const },
          },
        } as any,
      });

      screen
        .getByTestId('composeDiscoverEditModeToggle')
        .querySelectorAll('button')
        .forEach((btn) => expect(btn).toBeDisabled());

      const singleDimension: FormValues = {
        ...defaultYamlFormValues,
        kind: 'alert',
        recovery: { strategy: 'manual' },
        noData: { strategy: 'ignore' },
        query: { base: 'FROM logs-*', breach: { segment: 'WHERE count > 100' } },
        stateTransition: {
          pendingCount: 3,
          recoveringCount: 4,
          recoveringTimeframe: null,
          recoveringOperator: null,
        },
        stateTransitionAlertDelayMode: 'breaches',
        stateTransitionRecoveryDelayMode: 'recoveries',
      };
      mockParseYamlToFormValues = () => ({ values: singleDimension, error: null });
      act(() => {
        yamlRuleFormProps?.onBlurSync(singleDimension);
      });

      screen
        .getByTestId('composeDiscoverEditModeToggle')
        .querySelectorAll('button')
        .forEach((btn) => expect(btn).not.toBeDisabled());

      clickEditMode('form');

      expect(screen.getByTestId('composeDiscoverFormMock')).toBeInTheDocument();
      expect(screen.queryByTestId('yamlRuleFormMock')).not.toBeInTheDocument();
    });

    it('unlocks the form toggle once YAML no longer joins both delay thresholds', () => {
      renderFlyout({
        mode: 'edit',
        rule: {
          ...representableRule,
          state_transition: { pending: { count: 3, timeframe: '5m', operator: 'and' } },
        } as any,
      });

      screen
        .getByTestId('composeDiscoverEditModeToggle')
        .querySelectorAll('button')
        .forEach((btn) => expect(btn).toBeDisabled());

      const representableValues: FormValues = {
        ...defaultYamlFormValues,
        kind: 'alert',
        recovery: { strategy: 'no_breach' },
        noData: { strategy: 'ignore' },
        query: { base: 'FROM logs-*', breach: { segment: 'WHERE count > 100' } },
        stateTransition: { pendingCount: 3, pendingTimeframe: null, pendingOperator: null },
        stateTransitionAlertDelayMode: 'breaches',
      };
      mockParseYamlToFormValues = () => ({ values: representableValues, error: null });
      act(() => {
        yamlRuleFormProps?.onBlurSync(representableValues);
      });

      screen
        .getByTestId('composeDiscoverEditModeToggle')
        .querySelectorAll('button')
        .forEach((btn) => expect(btn).not.toBeDisabled());

      clickEditMode('form');

      expect(screen.getByTestId('composeDiscoverFormMock')).toBeInTheDocument();
      expect(screen.queryByTestId('yamlRuleFormMock')).not.toBeInTheDocument();
    });

    it('opens in form mode for a single-dimension delay', () => {
      renderFlyout({
        mode: 'edit',
        rule: {
          ...representableRule,
          state_transition: { pending: { count: 3 } },
        } as any,
      });

      expect(screen.getByTestId('composeDiscoverFormMock')).toBeInTheDocument();
      expect(screen.queryByTestId('yamlRuleFormMock')).not.toBeInTheDocument();
    });

    it('shows YAML badge instead of stepper for non-representable rules', () => {
      renderFlyout({ mode: 'edit', rule: nonRepresentableRule as any });

      expect(screen.queryByRole('group', { name: /Step \d+ of \d+/ })).not.toBeInTheDocument();
      expect(screen.getByTestId('composeDiscoverYamlBadge')).toBeInTheDocument();
    });
  });

  describe('step clamping after a YAML-edited kind change', () => {
    it('clamps step back into range when YAML changes kind to one with fewer steps', () => {
      renderFlyout({ mode: 'create' });

      // Notifications (step 3) only exists for alert kind — reachable before the
      // YAML edit below drops the rule to signal (3 steps: indices 0-2).
      act(() => {
        getLatestFormProps().dispatch({ type: 'SET_STEP', step: 3 });
      });
      expect(getLatestFormProps().state.step).toBe(3);

      // Enabling YAML mode applies the mocked parse, which returns kind: 'signal'.
      clickEditMode('yaml');
      // Disabling re-parses the same buffer through the fix's clamp logic.
      clickEditMode('form');

      expect(getLatestFormProps().state.step).toBe(2);
    });

    it('still clamps when the buffer is unparseable at the moment of toggling back to Form', () => {
      renderFlyout({ mode: 'create' });

      act(() => {
        getLatestFormProps().dispatch({ type: 'SET_STEP', step: 3 });
      });
      expect(getLatestFormProps().state.step).toBe(3);

      // Enabling YAML mode's own parse succeeds and applies kind: 'signal' to RHF.
      clickEditMode('yaml');

      // The buffer is now broken (e.g. a mid-edit typo) at the exact moment the
      // user toggles back to Form — this parse attempt fails, but RHF's kind is
      // already 'signal' from the successful parse above.
      mockParseYamlToFormValues = () => ({ values: null, error: 'bad yaml' });

      clickEditMode('form');

      expect(getLatestFormProps().state.step).toBe(2);
    });
  });

  describe('YAML lock for a non-representable live form state', () => {
    const toggleToFormWith = (values: FormValues) => {
      renderFlyout({ mode: 'create' });
      clickEditMode('yaml');
      mockParseYamlToFormValues = () => ({ values, error: null });
      clickEditMode('form');
    };

    it('stays in YAML mode and disables the toggle for an alert with an independent recovery query', () => {
      toggleToFormWith({
        ...defaultYamlFormValues,
        kind: 'alert',
        query: { base: 'FROM logs-*', breach: { segment: 'WHERE a > 1' } },
        recovery: { strategy: 'query', query: 'FROM logs-* | WHERE a < 1' },
      });

      expect(screen.getByTestId('composeDiscoverYamlBadge')).toBeInTheDocument();
      const buttons = screen
        .getByTestId('composeDiscoverEditModeToggle')
        .querySelectorAll('button');
      buttons.forEach((btn) => expect(btn).toBeDisabled());
    });

    it('returns to Form view for a signal state with a breach segment', () => {
      toggleToFormWith({
        ...defaultYamlFormValues,
        kind: 'signal',
        query: { base: 'FROM logs-*', breach: { segment: 'WHERE a > 1' } },
      });

      expect(screen.queryByTestId('composeDiscoverYamlBadge')).not.toBeInTheDocument();
      expect(screen.getByTestId('composeDiscoverFormMock')).toBeInTheDocument();
    });

    it.each(['and', 'or'] as const)(
      'stays in YAML mode when a parsed %s operator joins pending count and timeframe',
      (operator) => {
        toggleToFormWith({
          ...defaultYamlFormValues,
          kind: 'alert',
          recovery: { strategy: 'no_breach' },
          stateTransition: {
            pendingCount: 3,
            pendingTimeframe: '5m',
            pendingOperator: operator,
          },
          stateTransitionAlertDelayMode: 'duration',
        });

        expect(screen.getByTestId('composeDiscoverYamlBadge')).toBeInTheDocument();
        const buttons = screen
          .getByTestId('composeDiscoverEditModeToggle')
          .querySelectorAll('button');
        buttons.forEach((btn) => expect(btn).toBeDisabled());
      }
    );

    it('stays in YAML mode when recovering joins both thresholds and recovery is manual', () => {
      toggleToFormWith({
        ...defaultYamlFormValues,
        kind: 'alert',
        recovery: { strategy: 'manual' },
        stateTransition: {
          pendingCount: 3,
          recoveringCount: 4,
          recoveringTimeframe: '20m',
          recoveringOperator: 'and',
        },
        stateTransitionAlertDelayMode: 'breaches',
        stateTransitionRecoveryDelayMode: 'duration',
      });

      expect(screen.getByTestId('composeDiscoverYamlBadge')).toBeInTheDocument();
      const buttons = screen
        .getByTestId('composeDiscoverEditModeToggle')
        .querySelectorAll('button');
      buttons.forEach((btn) => expect(btn).toBeDisabled());
    });

    it('returns to Form view for an alert recovering on a condition', () => {
      toggleToFormWith({
        ...defaultYamlFormValues,
        kind: 'alert',
        query: { base: 'FROM logs-*', breach: { segment: 'WHERE a > 1' } },
        recovery: { strategy: 'condition', segment: 'WHERE a < 1' },
      });

      expect(screen.queryByTestId('composeDiscoverYamlBadge')).not.toBeInTheDocument();
      expect(screen.getByTestId('composeDiscoverFormMock')).toBeInTheDocument();
    });

    it('does not lock the toggle when a non-representable recovery is set from Form mode', () => {
      // Not reachable via any real UI path today (the recovery dropdown never offers
      // the 'query' strategy) — this pins the escape hatch in case that ever changes.
      renderFlyout({ mode: 'create' });

      fireEvent.click(screen.getByTestId('mockSetNonRepresentableRecovery'));

      const buttons = screen
        .getByTestId('composeDiscoverEditModeToggle')
        .querySelectorAll('button');
      buttons.forEach((btn) => expect(btn).not.toBeDisabled());
    });
  });

  describe('recovery strategy changes', () => {
    const ruleWithRecovery = {
      id: 'test-rule-id',
      kind: 'alert' as const,
      enabled: true,
      metadata: { name: 'No breach recovery', tags: [] },
      time_field: '@timestamp',
      schedule: { every: '5m', lookback: '1m' },
      query: {
        base: 'FROM logs-*',
        breach: { segment: 'WHERE count > 100' },
      },
      recovery: { strategy: 'no_breach' as const },
      no_data: { strategy: 'ignore' as const },
    };

    it('opens in GUI mode for recovery strategy no_breach', () => {
      renderFlyout({ mode: 'edit', rule: ruleWithRecovery as any });

      expect(screen.getByTestId('composeDiscoverFormMock')).toBeInTheDocument();
      expect(screen.queryByTestId('yamlRuleFormMock')).not.toBeInTheDocument();
    });

    it('opens in GUI mode for recovery strategy manual', () => {
      const rule = { ...ruleWithRecovery, recovery: { strategy: 'manual' as const } };
      renderFlyout({ mode: 'edit', rule: rule as any });

      expect(screen.getByTestId('composeDiscoverFormMock')).toBeInTheDocument();
      expect(screen.queryByTestId('yamlRuleFormMock')).not.toBeInTheDocument();
    });

    it('sets the recovery strategy to manual when No recovery is selected', () => {
      renderFlyout({ mode: 'edit', rule: ruleWithRecovery as any });

      act(() => {
        getLatestFormProps().onRecoveryTypeChange('manual');
      });

      expect(readRecovery?.()).toEqual({ strategy: 'manual' });
    });

    it('sets the recovery strategy to no_breach when Default is selected', () => {
      const rule = { ...ruleWithRecovery, recovery: { strategy: 'manual' as const } };
      renderFlyout({ mode: 'edit', rule: rule as any });

      act(() => {
        getLatestFormProps().onRecoveryTypeChange('no_breach');
      });

      expect(readRecovery?.()).toEqual({ strategy: 'no_breach' });
    });

    const registerBuilder = (overrides: Partial<RuleBuilderDefinition>) => {
      const ruleBuilderRegistry = new RuleBuilderRegistry();
      ruleBuilderRegistry.register({
        type: 'custom-builder',
        stepTitle: 'Custom',
        createDefaultState: () => ({}),
        renderStep: () => null,
        renderRecoveryStep: () => null,
        parseState: () => null,
        ...overrides,
      });
      return ruleBuilderRegistry;
    };

    it('applies the state a builder returns from clearRecovery', () => {
      renderFlyout({
        mode: 'create',
        ruleBuilderRegistry: registerBuilder({
          clearRecovery: (state) => ({ clearedFrom: state }),
        }),
        builderType: 'custom-builder',
        initialBuilderState: { recovery: 'mine' },
      });

      act(() => {
        getLatestFormProps().onRecoveryTypeChange('manual');
      });

      expect(screen.getByTestId('mockBuilderState')).toHaveTextContent(
        '{"clearedFrom":{"recovery":"mine"}}'
      );
    });

    it.each([
      ['an array', [{ fn: 'count' }], '[{"fn":"count"}]'],
      ['an object holding its own recovery', { recovery: 'mine' }, '{"recovery":"mine"}'],
    ])(
      'leaves %s untouched when the builder does not implement clearRecovery',
      (_, initialBuilderState, serialized) => {
        renderFlyout({
          mode: 'create',
          ruleBuilderRegistry: registerBuilder({}),
          builderType: 'custom-builder',
          initialBuilderState,
        });

        act(() => {
          getLatestFormProps().onRecoveryTypeChange('manual');
        });

        expect(screen.getByTestId('mockBuilderState')).toHaveTextContent(serialized);
      }
    );

    it('sets the recovery strategy to condition when Custom is selected, and keeps the recovery tab visible', async () => {
      renderFlyout({ mode: 'edit', rule: ruleWithRecovery as any });

      await clickComposeDiscoverNext();

      act(() => {
        getLatestFormProps().onRecoveryTypeChange('condition');
      });

      expect(readRecovery?.()?.strategy).toBe('condition');
      expect(sandboxFlyoutProps?.tabs).toEqual(['recovery']);
    });

    it('clears recovery when kind changes to signal, so it is never sent for signal rules', () => {
      renderFlyout({ mode: 'edit', rule: ruleWithRecovery as any });

      expect(readRecovery?.()).toEqual({ strategy: 'no_breach' });

      act(() => {
        getLatestFormProps().onKindChange('signal');
      });

      expect(readRecovery?.()).toBeUndefined();
    });

    it('clears routing tags when kind changes to signal, so they are never sent for signal rules', () => {
      const rule = {
        ...ruleWithRecovery,
        metadata: { ...ruleWithRecovery.metadata, routing_tags: ['sre'] },
      };
      renderFlyout({ mode: 'edit', rule: rule as any });

      expect(readRoutingTags?.()).toEqual(['sre']);

      act(() => {
        getLatestFormProps().onKindChange('signal');
      });

      expect(readRoutingTags?.()).toBeUndefined();
    });

    it('clears the reason when kind changes to signal, so it is never sent for signal rules', () => {
      const rule = { ...ruleWithRecovery, reason: { template: 'CPU {{ data.cpu }}' } };
      renderFlyout({ mode: 'edit', rule: rule as any });

      expect(readReason?.()).toEqual({ template: 'CPU {{ data.cpu }}' });

      act(() => {
        getLatestFormProps().onKindChange('signal');
      });

      expect(readReason?.()).toBeUndefined();
    });

    it('resets recovery to no_breach when kind changes back to alert', () => {
      renderFlyout({ mode: 'edit', rule: ruleWithRecovery as any });

      act(() => {
        getLatestFormProps().onKindChange('signal');
      });
      act(() => {
        getLatestFormProps().onKindChange('alert');
      });

      expect(readRecovery?.()).toEqual({ strategy: 'no_breach' });
    });

    it('opens in YAML mode for no-data strategy alert, which the strategy select omits', () => {
      const rule = { ...ruleWithRecovery, no_data: { strategy: 'alert' as const } };
      renderFlyout({ mode: 'edit', rule: rule as any });

      expect(screen.getByTestId('yamlRuleFormMock')).toBeInTheDocument();
    });

    it('opens in YAML mode for a no-data presence query, which the form cannot show', () => {
      const rule = {
        ...ruleWithRecovery,
        no_data: { strategy: 'keep_last' as const, query: 'FROM heartbeat-* | LIMIT 1' },
      };
      renderFlyout({ mode: 'edit', rule: rule as any });

      expect(screen.getByTestId('yamlRuleFormMock')).toBeInTheDocument();
    });

    it('opens in YAML mode for an independent recovery query', () => {
      const rule = {
        ...ruleWithRecovery,
        recovery: { strategy: 'query' as const, query: 'FROM logs-* | WHERE count < 50' },
      };
      renderFlyout({ mode: 'edit', rule: rule as any });

      expect(screen.getByTestId('yamlRuleFormMock')).toBeInTheDocument();
    });
  });

  describe('recovery sync from YAML edits', () => {
    const alertYamlFormValues: FormValues = {
      ...defaultYamlFormValues,
      kind: 'alert',
      query: {
        base: 'FROM logs-*',
        breach: { segment: '| WHERE count > 100' },
      },
      recovery: { strategy: 'no_breach' },
      noData: { strategy: 'ignore' },
    };

    const withRecovery = (values: FormValues, segment: string): FormValues => ({
      ...values,
      recovery: { strategy: 'condition', segment },
    });

    it('updates the recovery dropdown value when the recovery strategy is edited in YAML and the user returns to form view', () => {
      mockParseYamlToFormValues = (yaml) => ({
        values:
          yaml === 'name: changed\n'
            ? { ...alertYamlFormValues, recovery: { strategy: 'manual' } }
            : alertYamlFormValues,
        error: null,
      });
      renderFlyout();

      clickEditMode('yaml');
      expect(readRecovery?.()).toEqual({ strategy: 'no_breach' });

      fireEvent.click(screen.getByTestId('mockMakeYamlDirty'));
      clickEditMode('form');

      expect(readRecovery?.()).toEqual({ strategy: 'manual' });
    });

    it('adds the recovery tab when YAML gains a custom recovery block', () => {
      mockParseYamlToFormValues = () => ({ values: alertYamlFormValues, error: null });
      renderFlyout();

      clickEditMode('yaml');
      expect(sandboxFlyoutProps?.tabs).toEqual(['base', 'alert']);

      act(() => {
        yamlRuleFormProps?.onBlurSync(withRecovery(alertYamlFormValues, '| WHERE count < 50'));
      });

      expect(sandboxFlyoutProps?.tabs).toEqual(['base', 'alert', 'recovery']);
    });

    it('removes the recovery tab when YAML drops the custom recovery block', () => {
      mockParseYamlToFormValues = () => ({
        values: withRecovery(alertYamlFormValues, '| WHERE count < 50'),
        error: null,
      });
      renderFlyout();

      clickEditMode('yaml');
      expect(sandboxFlyoutProps?.tabs).toEqual(['base', 'alert', 'recovery']);

      act(() => {
        yamlRuleFormProps?.onBlurSync({
          ...alertYamlFormValues,
          recovery: { strategy: 'manual' },
        });
      });

      expect(sandboxFlyoutProps?.tabs).toEqual(['base', 'alert']);
    });
  });
});
