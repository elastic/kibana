/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { WorkflowSettingsFlyout } from './workflow_settings_flyout';
import { createMockStore } from '../../../entities/workflows/store/__mocks__/store.mock';
import {
  selectEditorWorkflowDefinition,
  selectYamlString,
} from '../../../entities/workflows/store/workflow_detail/selectors';
import {
  setConnectors,
  setWorkflow,
  setYamlString,
} from '../../../entities/workflows/store/workflow_detail/slice';
import { TestWrapper } from '../../../shared/test_utils/test_wrapper';

jest.mock('../../../entities/workflows/model/use_workflow_stats', () => ({
  useWorkflowFiltersOptions: () => ({
    data: {
      tags: [
        { label: 'shared', key: 'shared' },
        { label: 'shared-team', key: 'shared-team' },
      ],
    },
  }),
  useWorkflowStats: () => ({ data: undefined }),
}));

const BASE_YAML = `version: "1"
name: Test Workflow
description: A short description
tags:
  - alpha
consts:
  region: us-east-1
triggers:
  - type: manual
steps:
  - name: log
    type: console
    with:
      message: hello
`;

describe('WorkflowSettingsFlyout', () => {
  const renderFlyout = (yaml = BASE_YAML, readOnly = false) => {
    const store = createMockStore();
    store.dispatch(
      setWorkflow({
        id: 'wf-1',
        name: 'Test Workflow',
        enabled: true,
        yaml,
        lastUpdatedAt: '2024-01-01T00:00:00Z',
        createdAt: '2024-01-01T00:00:00Z',
        createdBy: 'test-user',
        lastUpdatedBy: 'test-user',
        definition: null,
        valid: true,
        tags: ['alpha'],
      })
    );
    store.dispatch(setYamlString(yaml));
    // Real store shape — ConnectorsResponse, not an array. Outputs tab must unwrap it.
    store.dispatch(
      setConnectors({
        connectorTypes: {},
        totalConnectors: 0,
      })
    );

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <TestWrapper store={store}>{children}</TestWrapper>
    );

    return {
      store,
      ...render(<WorkflowSettingsFlyout isOpen onClose={jest.fn()} readOnly={readOnly} />, {
        wrapper,
      }),
    };
  };

  it('opens on General with name, description, and tags', () => {
    renderFlyout();

    expect(screen.getByTestId('workflowSettingsFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('workflowSettingsTab-general')).toBeInTheDocument();
    expect(screen.getByTestId('workflowSettingsTab-constants')).toBeInTheDocument();
    expect(screen.getByTestId('workflowSettingsTab-outputs')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowSettingsTab-sharing')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflowSettingsTab-serviceAccount')).not.toBeInTheDocument();

    expect(screen.getByTestId('workflowSettingsNameInput')).toHaveValue('Test Workflow');
    expect(screen.getByTestId('workflowSettingsDescriptionInput')).toHaveValue(
      'A short description'
    );
    expect(screen.getByTestId('workflowSettingsTagsInput')).toBeInTheDocument();
  });

  describe('run name', () => {
    it('writes the run name as the top-level run-name and removes it when emptied', () => {
      const { store } = renderFlyout();
      const input = screen.getByTestId('workflowSettingsRunNameInput');

      fireEvent.change(input, { target: { value: 'Triage {{ event.host.name }}' } });
      fireEvent.blur(input);
      expect(selectYamlString(store.getState())).toMatch(
        /^run-name: Triage \{\{ event\.host\.name \}\}$/m
      );

      fireEvent.change(input, { target: { value: '' } });
      fireEvent.blur(input);
      expect(selectYamlString(store.getState())).not.toContain('run-name');
    });

    it('shows the run name the workflow already has', () => {
      renderFlyout(`${BASE_YAML}run-name: nightly\n`);

      expect(screen.getByTestId('workflowSettingsRunNameInput')).toHaveValue('nightly');
    });

    it('does not write a run name longer than the limit', () => {
      const { store } = renderFlyout();
      const input = screen.getByTestId('workflowSettingsRunNameInput');

      fireEvent.change(input, { target: { value: 'x'.repeat(1025) } });
      fireEvent.blur(input);

      expect(selectYamlString(store.getState())).not.toContain('run-name');
      expect(screen.getByText('The run name can be at most 1024 characters.')).toBeInTheDocument();
    });
  });

  describe('execution settings', () => {
    const settle = (testId: string, value: string) => {
      const input = screen.getByTestId(testId);
      fireEvent.change(input, { target: { value } });
      fireEvent.blur(input);
    };

    it('writes the timeout, the maximum step size and the concurrency into the workflow settings', () => {
      const { store } = renderFlyout();

      settle('workflowSettingsTimeoutInput', '20m');
      settle('workflowSettingsMaxStepSizeInput', '10mb');
      settle('workflowSettingsConcurrencyKeyInput', 'case-{{ event.id }}');
      fireEvent.change(screen.getByTestId('workflowSettingsConcurrencyStrategySelect'), {
        target: { value: 'drop' },
      });
      settle('workflowSettingsConcurrencyMaxInput', '1');

      const yaml = selectYamlString(store.getState());
      expect(yaml).toMatch(/settings:\n\s+timeout: 20m\n\s+max-step-size: 10mb\n\s+concurrency:/);
      expect(yaml).toMatch(/key: case-\{\{ event\.id \}\}/);
      expect(yaml).toMatch(/strategy: drop/);
      expect(yaml).toMatch(/max: 1/);
    });

    it('writes the time zone into the workflow settings and keeps the other settings', () => {
      const { store } = renderFlyout(`${BASE_YAML}settings:\n  timeout: 5m\n`);

      fireEvent.change(screen.getByTestId('workflowSettingsTimezoneSelect'), {
        target: { value: 'Europe/Rome' },
      });

      expect(selectYamlString(store.getState())).toMatch(
        /settings:\n\s+timeout: 5m\n\s+timezone: Europe\/Rome/
      );
    });

    it('shows the settings a workflow already has and removes one that is emptied', () => {
      const { store } = renderFlyout(`${BASE_YAML}settings:\n  timeout: 5m\n`);

      expect(screen.getByTestId('workflowSettingsTimeoutInput')).toHaveValue('5m');

      settle('workflowSettingsTimeoutInput', '');

      expect(selectYamlString(store.getState())).not.toContain('settings');
    });
  });

  describe('what the form shows when it opens', () => {
    it('shows the settings of the YAML when the parsed workflow has not caught up with it', () => {
      const { store, rerender } = renderFlyout(BASE_YAML);
      rerender(<WorkflowSettingsFlyout isOpen={false} onClose={jest.fn()} />);

      // The parse of an edit comes a moment later: the definition still says "no settings".
      store.dispatch(setYamlString(`${BASE_YAML}settings:\n  timeout: 5m\n`));
      expect(selectEditorWorkflowDefinition(store.getState())?.settings).toBeUndefined();
      rerender(<WorkflowSettingsFlyout isOpen onClose={jest.fn()} />);

      expect(screen.getByTestId('workflowSettingsTimeoutInput')).toHaveValue('5m');
    });

    it('does not take back a space typed into the name while the parse catches up', async () => {
      const { store } = renderFlyout(BASE_YAML);
      const name = screen.getByTestId('workflowSettingsNameInput');

      fireEvent.change(name, { target: { value: 'Renamed Workflow ' } });
      await waitFor(() =>
        expect(selectEditorWorkflowDefinition(store.getState())?.name).toBe('Renamed Workflow')
      );

      expect(name).toHaveValue('Renamed Workflow ');
    });

    it('does not clear a description that is typed and not applied yet when the name is parsed', async () => {
      const { store } = renderFlyout(BASE_YAML);

      fireEvent.change(screen.getByTestId('workflowSettingsNameInput'), {
        target: { value: 'Renamed' },
      });
      fireEvent.change(screen.getByTestId('workflowSettingsDescriptionInput'), {
        target: { value: 'A longer description' },
      });
      await waitFor(() =>
        expect(selectEditorWorkflowDefinition(store.getState())?.name).toBe('Renamed')
      );

      expect(screen.getByTestId('workflowSettingsDescriptionInput')).toHaveValue(
        'A longer description'
      );
    });
  });

  it('adds a typed tag that is also part of another suggestion', () => {
    const { store } = renderFlyout();
    const input = within(screen.getByTestId('workflowSettingsTagsInput')).getByTestId(
      'comboBoxSearchInput'
    );

    // "shared" is an existing tag and a part of "shared-team", so two suggestions match it.
    fireEvent.change(input, { target: { value: 'shared' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(selectYamlString(store.getState())).toMatch(/tags:\n\s+- alpha\n\s+- shared\n/);
  });

  it('adds a typed tag that matches no suggestion', () => {
    const { store } = renderFlyout();
    const input = within(screen.getByTestId('workflowSettingsTagsInput')).getByTestId(
      'comboBoxSearchInput'
    );

    fireEvent.change(input, { target: { value: 'brand-new' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(selectYamlString(store.getState())).toMatch(/- alpha\n\s+- brand-new\n/);
  });

  it('does not add a tag twice, whatever its case', () => {
    const { store } = renderFlyout();
    const input = within(screen.getByTestId('workflowSettingsTagsInput')).getByTestId(
      'comboBoxSearchInput'
    );

    fireEvent.change(input, { target: { value: 'ALPHA' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(selectYamlString(store.getState())).not.toMatch(/ALPHA/);
    expect(selectYamlString(store.getState()).match(/- alpha/g)).toHaveLength(1);
  });

  it('updates the draft YAML when the name changes', () => {
    const { store } = renderFlyout();

    fireEvent.change(screen.getByTestId('workflowSettingsNameInput'), {
      target: { value: 'Renamed Workflow' },
    });

    expect(selectYamlString(store.getState())).toContain('name: Renamed Workflow');
  });

  it('removes description from YAML when cleared', () => {
    const { store } = renderFlyout();

    fireEvent.change(screen.getByTestId('workflowSettingsDescriptionInput'), {
      target: { value: '' },
    });
    fireEvent.blur(screen.getByTestId('workflowSettingsDescriptionInput'));

    expect(selectYamlString(store.getState())).not.toContain('description');
  });

  it('shows the Manual-trigger inputs hint on General', () => {
    renderFlyout();
    expect(screen.getByTestId('workflowSettingsInputsHint')).toBeInTheDocument();
  });

  it('loads existing constants on the Constants tab and can add another', () => {
    const { store } = renderFlyout();

    fireEvent.click(screen.getByTestId('workflowSettingsTab-constants'));
    expect(screen.getByTestId('workflowSettingsConstAdd')).toBeInTheDocument();
    expect(screen.getByText('region')).toBeInTheDocument();
    expect(screen.getByText('· string')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('workflowSettingsConstAdd'));
    expect(screen.getByTestId(/workflowSettingsConstDone-/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('workflowSettingsFlyoutDone'));
    expect(selectYamlString(store.getState())).toContain('region');
  });

  it('shows the outputs empty state when none are defined', async () => {
    renderFlyout();

    fireEvent.click(screen.getByTestId('workflowSettingsTab-outputs'));
    expect(screen.getByTestId('workflowSettingsOutputEmpty')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('workflowSettingsOutputAdd'));
    expect(screen.queryByTestId('workflowSettingsOutputEmpty')).not.toBeInTheDocument();
    // The output fields load lazily.
    expect(await screen.findByTestId(/workflowSettingsOutputFallback-/)).toBeInTheDocument();
  });

  describe('outputs the builder cannot write back', () => {
    const YAML_WITH_PATTERN_OUTPUT = `${BASE_YAML}outputs:
  properties:
    code:
      type: string
      pattern: "^[A-Z]+$"
`;

    it('says to edit them in the YAML, with no list to edit and no Add that would replace them', async () => {
      const { store } = renderFlyout(YAML_WITH_PATTERN_OUTPUT);

      fireEvent.click(screen.getByTestId('workflowSettingsTab-outputs'));

      expect(screen.getByTestId('workflowSettingsOutputsUnsupported')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowSettingsOutputAdd')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowSettingsOutputEmpty')).not.toBeInTheDocument();
      expect(selectYamlString(store.getState())).toBe(YAML_WITH_PATTERN_OUTPUT);
    });
  });

  describe('changing the type of an output with allowed values', () => {
    const YAML_WITH_ENUM_OUTPUT = `${BASE_YAML}outputs:
  type: object
  properties:
    status:
      type: string
      enum:
        - ok
        - failed
  required:
    - status
`;

    it('drops the allowed values, which the new type could not hold, and keeps required', async () => {
      const { store } = renderFlyout(YAML_WITH_ENUM_OUTPUT);
      fireEvent.click(screen.getByTestId('workflowSettingsTab-outputs'));
      const type = await screen.findByTestId(/^workflowSettingsOutputType-/);

      fireEvent.change(type, { target: { value: 'number' } });

      const yaml = selectYamlString(store.getState());
      expect(yaml).toContain('type: number');
      expect(yaml).not.toContain('enum');
      expect(yaml).toContain('required');
    });
  });

  describe('renaming an output', () => {
    const YAML_WITH_NAMED_OUTPUT = `${BASE_YAML}outputs:
  - name: summary
    type: string
    default: n/a
`;

    it('asks once, when the name is left, however many keys were typed', async () => {
      renderFlyout(YAML_WITH_NAMED_OUTPUT);
      fireEvent.click(screen.getByTestId('workflowSettingsTab-outputs'));
      const name = await screen.findByTestId(/^workflowSettingsOutputName-/);

      fireEvent.change(name, { target: { value: 'summa' } });
      fireEvent.change(name, { target: { value: 'overview' } });
      expect(screen.queryByText('Rename output?')).not.toBeInTheDocument();

      fireEvent.blur(name);
      expect(screen.getAllByText('Rename output?')).toHaveLength(1);
    });
  });

  describe('when read-only', () => {
    const YAML_WITH_OUTPUT = `${BASE_YAML}outputs:
  - name: summary
    type: string
    default: n/a
`;

    it('shows the general settings but cannot change them', () => {
      const { store } = renderFlyout(BASE_YAML, true);

      expect(screen.getByTestId('workflowSettingsNameInput')).toBeDisabled();
      expect(screen.getByTestId('workflowSettingsDescriptionInput')).toBeDisabled();
      expect(
        within(screen.getByTestId('workflowSettingsTagsInput')).getByRole('combobox')
      ).toBeDisabled();
      expect(selectYamlString(store.getState())).toBe(BASE_YAML);
    });

    it('offers Close but not Done', () => {
      renderFlyout(BASE_YAML, true);

      expect(screen.getByTestId('workflowSettingsFlyoutClose')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowSettingsFlyoutDone')).not.toBeInTheDocument();
    });

    it('lists the constants without add or remove controls', () => {
      renderFlyout(BASE_YAML, true);

      fireEvent.click(screen.getByTestId('workflowSettingsTab-constants'));

      expect(screen.getByText('region')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowSettingsConstAdd')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Remove constant')).not.toBeInTheDocument();
    });

    it('lists the outputs with disabled fields and no add or remove controls', async () => {
      renderFlyout(YAML_WITH_OUTPUT, true);

      fireEvent.click(screen.getByTestId('workflowSettingsTab-outputs'));

      expect(await screen.findByTestId(/workflowSettingsOutputFallback-/)).toBeDisabled();
      expect(screen.queryByTestId('workflowSettingsOutputAdd')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Remove output')).not.toBeInTheDocument();
    });

    it('keeps the editable flyout editable (positive control)', async () => {
      renderFlyout(YAML_WITH_OUTPUT, false);

      expect(screen.getByTestId('workflowSettingsNameInput')).toBeEnabled();
      expect(screen.getByTestId('workflowSettingsFlyoutDone')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('workflowSettingsTab-outputs'));
      expect(await screen.findByTestId(/workflowSettingsOutputFallback-/)).toBeEnabled();
      expect(screen.getByTestId('workflowSettingsOutputAdd')).toBeInTheDocument();
    });
  });
});
