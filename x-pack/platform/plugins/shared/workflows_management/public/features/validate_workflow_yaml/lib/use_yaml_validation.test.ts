/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux-v7';
import { monaco } from '@kbn/monaco';

const mockValidateEsqlSteps = jest.fn().mockResolvedValue([]);

jest.mock('../../../widgets/workflow_yaml_editor/lib/esql_validation/validate_esql_steps', () => ({
  validateEsqlSteps: (...args: unknown[]) => mockValidateEsqlSteps(...args),
}));

jest.mock('./use_workflow_yaml_validation_context', () => {
  const actual = jest.requireActual('./use_workflow_yaml_validation_context');
  // Required lazily: the factory body runs before this module's own consts initialize.
  const { createMockWorkflowContextRegistry: createRegistry } = jest.requireActual(
    '../../../../common/lib/create_workflow_context_registry.mock'
  );
  const { z: zod } = jest.requireActual('@kbn/zod/v4');
  const mockValidationContext = {
    registry: createRegistry(),
    workflowZodSchema: zod.object({}),
    connectorTypes: { status: 'ready', value: {} },
    connectorsManagementUrl: 'http://test/connectors',
    workflows: { workflows: {}, totalWorkflows: 0 },
    getPropertyHandler: () => undefined,
    esqlCallbacks: {},
  };

  return {
    ...actual,
    useWorkflowYamlValidationContext: jest.fn(() => mockValidationContext),
  };
});

jest.mock(
  '../../../widgets/workflow_yaml_editor/lib/esql_validation/use_workflow_esql_callbacks',
  () => ({
    useWorkflowEsqlCallbacks: () => ({}),
  })
);

import type { WorkflowLookup } from '@kbn/workflows-yaml';
import { z as zod } from '@kbn/zod/v4';
import type { WorkflowYamlValidationContext } from './collect_full_workflow_yaml_validation_results';
import { useWorkflowYamlValidationContext } from './use_workflow_yaml_validation_context';
import { useYamlValidation } from './use_yaml_validation';
import { createMockWorkflowContextRegistry } from '../../../../common/lib/create_workflow_context_registry.mock';
import { WorkflowsContextProvider } from '../../../common/context';
import { selectDetail } from '../../../entities/workflows/store';
import { createWorkflowsStore } from '../../../entities/workflows/store/store';
import {
  setActiveTab,
  setYamlString,
} from '../../../entities/workflows/store/workflow_detail/slice';
import { useKibana } from '../../../hooks/use_kibana';
import { createStartServicesMock, createUseKibanaMockValue } from '../../../mocks';

const emptyRegistry = createMockWorkflowContextRegistry();

const mockKibanaValue = createUseKibanaMockValue();
const readyValidationContext: WorkflowYamlValidationContext = {
  registry: emptyRegistry,
  workflowZodSchema: zod.object({}),
  isManaged: false,
  connectorTypes: { status: 'ready', value: {} },
  connectorsManagementUrl: 'http://test/connectors',
  workflows: { workflows: {}, totalWorkflows: 0 },
  getPropertyHandler: () => null,
  esqlCallbacks: {},
};

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: jest.fn(() => mockKibanaValue),
}));

// Mock Monaco editor
const createMockEditor = (value: string) => {
  const lines = value.split('\n');
  const model = {
    getValue: () => value,
    getPositionAt: (offset: number) => ({ lineNumber: 1, column: offset + 1 }),
    getLineMaxColumn: (lineNumber: number) => {
      const line = lines[lineNumber - 1];
      return line ? line.length + 1 : 1;
    },
    uri: { path: '/test.yaml' },
  };

  return {
    getModel: () => model,
    createDecorationsCollection: jest.fn(() => ({
      clear: jest.fn(),
    })),
  };
};

// Mock Monaco setModelMarkers
const mockSetModelMarkers = jest.fn();
(monaco.editor as any).setModelMarkers = mockSetModelMarkers;

const getBatchedMarkerCalls = () =>
  mockSetModelMarkers.mock.calls.filter((call) => call[1] === 'custom-yaml-validation');

const waitForBatchedMarkers = async () => {
  await waitFor(() => {
    expect(getBatchedMarkerCalls().length).toBeGreaterThan(0);
  });
};

const getLastBatchedMarkers = (): unknown[] => {
  const batchedCalls = getBatchedMarkerCalls();
  return batchedCalls[batchedCalls.length - 1][2];
};

// Mock schema functions
jest.mock('../../../../common/schema', () => ({
  ...jest.requireActual('../../../../common/schema'),
  getCachedDynamicConnectorTypes: jest.fn(() => ({})),
  getWorkflowZodSchemaLoose: jest.fn(() => {
    // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
    const { z } = require('@kbn/zod/v4');
    // mock actual schema, we only test the name uniqueness validation
    return z
      .object({
        version: z.string().optional(),
        name: z.string(),
        enabled: z.boolean().optional(),
        triggers: z.array(z.any()).optional(),
        steps: z
          .array(
            z.object({
              name: z.string(),
              type: z.string(),
            })
          )
          .optional(),
      })
      .passthrough();
  }),
}));

// Helper to render hook with proper Redux context
const renderHookWithProviders = (
  editor: monaco.editor.IStandaloneCodeEditor | null,
  yamlContent: string,
  isModelCurrent = true
) => {
  const store = createWorkflowsStore(createStartServicesMock());

  // Set the YAML content which will trigger computation via middleware
  store.dispatch(setYamlString(yamlContent));
  store.dispatch(setActiveTab('workflow'));

  const wrapper = ({ children }: { children: React.ReactNode }) => {
    return React.createElement(
      WorkflowsContextProvider,
      null,
      React.createElement(Provider, { store }, children)
    );
  };

  const model = { isCurrent: isModelCurrent };
  const hook = renderHook(() => useYamlValidation(editor, model.isCurrent), { wrapper });

  return {
    ...hook,
    store,
    setIsModelCurrent: (isCurrent: boolean) => {
      model.isCurrent = isCurrent;
      hook.rerender();
    },
  };
};

describe('useYamlValidation - Step Name Uniqueness', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    jest.mocked(useKibana).mockReturnValue(mockKibanaValue);
    jest.mocked(useWorkflowYamlValidationContext).mockReturnValue(readyValidationContext);
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  it('should not report errors for unique step names', async () => {
    const yamlContent = `
version: "1"
name: "Test Workflow"
enabled: true
triggers:
  - type: manual
    enabled: true
steps:
  - name: step1
    type: console
  - name: step2
    type: http
  - name: step3
    type: console
`;

    const mockEditor = createMockEditor(yamlContent);
    const { result, store } = renderHookWithProviders(mockEditor as any, yamlContent);

    // Fast-forward through the debounced computation
    jest.advanceTimersByTime(500);

    // Wait for the Redux state to have computed data
    await waitFor(
      () => {
        const state = selectDetail(store.getState());
        // Debug: log the state to understand what's happening
        // console.log('Redux state:', JSON.stringify(state, null, 2));
        expect(state.computed).toBeDefined();
        expect(state.computed?.yamlDocument).toBeDefined();
        expect(state.computed?.workflowDefinition).toBeDefined();
      },
      { timeout: 2000 }
    );

    // Wait for validation to complete
    await waitFor(() => {
      expect(result.current.error).toBeNull();
    });

    await waitForBatchedMarkers();

    const stepNameMarkers = getLastBatchedMarkers().filter(
      (m: any) => m.source === 'step-name-validation'
    );
    expect(stepNameMarkers).toEqual([]);
  });

  it('should report errors for duplicate step names', async () => {
    const yamlContent = `
version: "1"
name: "Test Workflow"
enabled: true
triggers:
  - type: manual
    enabled: true
steps:
  - name: step1
    type: console
  - name: step2
    type: http
  - name: step1
    type: console
`;

    const mockEditor = createMockEditor(yamlContent);
    const { result } = renderHookWithProviders(mockEditor as any, yamlContent);

    // Fast-forward through the debounced computation
    jest.advanceTimersByTime(500);

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    await waitForBatchedMarkers();

    const markers = getLastBatchedMarkers().filter((m: any) => m.source === 'step-name-validation');
    expect(markers).toHaveLength(2); // Two errors for the duplicate "step1"

    markers.forEach((marker: any) => {
      expect(marker.message).toContain('Step name "step1" is not unique');
      expect(marker.message).toContain('Found 2 steps with this name');
    });
  });

  it('should handle nested steps in foreach', async () => {
    const yamlContent = `
name: "Test Workflow"
steps:
  - name: foreach_step
    type: foreach
    foreach: items
    steps:
      - name: nested_step
        type: console
      - name: nested_step
        type: http
`;

    const mockEditor = createMockEditor(yamlContent);
    const { result } = renderHookWithProviders(mockEditor as any, yamlContent);

    // Fast-forward through the debounced computation
    jest.advanceTimersByTime(500);

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    await waitForBatchedMarkers();

    const markers = getLastBatchedMarkers().filter((m: any) => m.source === 'step-name-validation');
    expect(markers).toHaveLength(2); // Two errors for the duplicate "nested_step"

    markers.forEach((marker: any) => {
      expect(marker.message).toContain('Step name "nested_step" is not unique');
    });
  });

  it('should handle nested steps in if/else', async () => {
    const yamlContent = `
name: "Test Workflow"
steps:
  - name: if_step
    type: if
    condition: true
    steps:
      - name: duplicate_name
        type: console
    else:
      - name: duplicate_name
        type: http
`;

    const mockEditor = createMockEditor(yamlContent);
    const { result } = renderHookWithProviders(mockEditor as any, yamlContent);

    // Fast-forward through the debounced computation
    jest.advanceTimersByTime(500);

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    await waitForBatchedMarkers();

    const markers = getLastBatchedMarkers().filter((m: any) => m.source === 'step-name-validation');
    expect(markers).toHaveLength(2); // Two errors for the duplicate "duplicate_name"

    markers.forEach((marker: any) => {
      expect(marker.message).toContain('Step name "duplicate_name" is not unique');
    });
  });

  it('should handle nested steps in a parallel branch body', async () => {
    const yamlContent = `
name: "Test Workflow"
steps:
  - name: parallel_step
    type: parallel
    foreach: "{{ steps.list.output }}"
    steps:
      - name: branch_step
        type: console
      - name: branch_step
        type: http
`;

    const mockEditor = createMockEditor(yamlContent);
    const { result } = renderHookWithProviders(mockEditor as any, yamlContent);

    // Fast-forward through the debounced computation
    jest.advanceTimersByTime(500);

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    await waitForBatchedMarkers();

    const markers = getLastBatchedMarkers().filter((m: any) => m.source === 'step-name-validation');
    expect(markers).toHaveLength(2); // Two errors for the duplicate "branch_step"

    markers.forEach((marker: any) => {
      expect(marker.message).toContain('Step name "branch_step" is not unique');
    });
  });

  it('should handle complex nested scenarios with multiple duplicates', async () => {
    const yamlContent = `
name: "Test Workflow"
steps:
  - name: root_step
    type: console
  - name: foreach_step
    type: foreach
    foreach: items
    steps:
      - name: root_step
        type: console
      - name: inner_step
        type: http
  - name: if_step
    type: if
    condition: true
    steps:
      - name: inner_step
        type: console
    else:
      - name: root_step
        type: http
`;

    const mockEditor = createMockEditor(yamlContent);
    const { result } = renderHookWithProviders(mockEditor as any, yamlContent);

    // Fast-forward through the debounced computation
    jest.advanceTimersByTime(500);

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    await waitForBatchedMarkers();

    const markers = getLastBatchedMarkers().filter((m: any) => m.source === 'step-name-validation');

    // Should have 5 errors: 3 for "root_step", 2 for "inner_step"
    expect(markers).toHaveLength(5);

    const rootStepErrors = markers.filter((m: any) => m.message.includes('root_step'));
    const innerStepErrors = markers.filter((m: any) => m.message.includes('inner_step'));

    expect(rootStepErrors).toHaveLength(3);
    expect(innerStepErrors).toHaveLength(2);

    rootStepErrors.forEach((marker: any) => {
      expect(marker.message).toContain('Found 3 steps with this name');
    });

    innerStepErrors.forEach((marker: any) => {
      expect(marker.message).toContain('Found 2 steps with this name');
    });
  });
});

describe('useYamlValidation - Marker Batching', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    jest.mocked(useKibana).mockReturnValue(mockKibanaValue);
    jest.mocked(useWorkflowYamlValidationContext).mockReturnValue(readyValidationContext);
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  it('should batch all custom markers into a single setModelMarkers call', async () => {
    const yamlContent = `
version: "1"
name: "Test Workflow"
enabled: true
triggers:
  - type: manual
    enabled: true
steps:
  - name: step1
    type: console
    with:
      message: "{{ inputs.message }}"
  - name: step2
    type: http
    with:
      url: "https://example.com"
      method: GET
`;

    const mockEditor = createMockEditor(yamlContent);
    const { result } = renderHookWithProviders(mockEditor as any, yamlContent);

    jest.advanceTimersByTime(500);

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    await waitForBatchedMarkers();

    // All custom validations should be batched into exactly one call per validation run
    expect(getBatchedMarkerCalls()).toHaveLength(1);
  });

  it('should include markers from all validation sources in the batched call', async () => {
    const yamlContent = `
version: "1"
name: "Test Workflow"
enabled: true
triggers:
  - type: manual
    enabled: true
steps:
  - name: step1
    type: console
    with:
      message: "hello"
`;

    const mockEditor = createMockEditor(yamlContent);
    const { result } = renderHookWithProviders(mockEditor as any, yamlContent);

    jest.advanceTimersByTime(500);

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    await waitForBatchedMarkers();

    expect(getBatchedMarkerCalls()).toHaveLength(1);

    // Verify no individual owner calls were made (only batched)
    const individualOwnerCalls = mockSetModelMarkers.mock.calls.filter(
      (call) => call[1] !== 'custom-yaml-validation'
    );
    expect(individualOwnerCalls).toHaveLength(0);
  });

  it('uses the YAML source paired with the computed validation snapshot', async () => {
    const computedYaml = `
version: "1"
name: "Test Workflow"
enabled: true
triggers:
  - type: manual
steps:
  - name: step1
    type: console
    with:
      message: "plain text"
`;
    const editorYaml = computedYaml.replace('plain text', '{{ unknown }}');
    const mockEditor = createMockEditor(editorYaml);
    const { result } = renderHookWithProviders(mockEditor as any, computedYaml);

    jest.advanceTimersByTime(500);

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.validationResults).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ owner: 'variable-validation' })])
    );
  });

  it('writes no markers while the editor model lags the store, then validates once it caught up', async () => {
    const yamlContent = `
version: "1"
name: "Test Workflow"
enabled: true
triggers:
  - type: manual
steps:
  - name: step1
    type: console
    with:
      message: "plain text"
`;
    const mockEditor = createMockEditor(yamlContent);
    const { setIsModelCurrent } = renderHookWithProviders(mockEditor as any, yamlContent, false);

    await act(async () => {
      jest.advanceTimersByTime(500);
    });

    expect(getBatchedMarkerCalls()).toHaveLength(0);
    expect(mockEditor.createDecorationsCollection).not.toHaveBeenCalled();

    setIsModelCurrent(true);
    await waitForBatchedMarkers();

    expect(getBatchedMarkerCalls()).toHaveLength(1);
  });

  it('surfaces unexpected validation failures outside diagnostic results', async () => {
    const yamlContent = `
version: "1"
name: "Test Workflow"
steps: []
`;
    const mockEditor = createMockEditor(yamlContent);
    mockEditor.createDecorationsCollection.mockImplementation(() => {
      throw new Error('Validation pipeline failed');
    });

    const { result } = renderHookWithProviders(mockEditor as any, yamlContent);
    await act(async () => {
      jest.advanceTimersByTime(500);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
      expect(result.current.error?.message).toBe('Validation pipeline failed');
    });
    expect(result.current.validationResults).toEqual([]);
  });

  it('clears stale results when connector metadata goes back to loading', async () => {
    const yamlContent = `
version: "1"
name: "Test Workflow"
enabled: true
triggers:
  - type: manual
    enabled: true
steps:
  - name: duplicate
    type: console
  - name: duplicate
    type: console
`;
    const mockEditor = createMockEditor(yamlContent);
    const { result, rerender } = renderHookWithProviders(mockEditor as any, yamlContent);

    await act(async () => {
      jest.advanceTimersByTime(500);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
      expect(result.current.validationResults.length).toBeGreaterThan(0);
    });

    // A connector refresh puts the store back into `loading`.
    jest.mocked(useWorkflowYamlValidationContext).mockReturnValue({
      ...readyValidationContext,
      connectorTypes: { status: 'loading' },
    });
    await act(async () => {
      rerender();
      jest.advanceTimersByTime(500);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(true);
    });
    expect(result.current.validationResults).toEqual([]);
    expect(getLastBatchedMarkers()).toEqual([]);
  });

  it('keeps workflow validation results when an execution is opened', async () => {
    const yamlContent = `
version: "1"
name: "Test Workflow"
enabled: true
triggers:
  - type: manual
    enabled: true
steps:
  - name: duplicate
    type: console
  - name: duplicate
    type: console
`;
    const mockEditor = createMockEditor(yamlContent);
    const { result, store } = renderHookWithProviders(mockEditor as any, yamlContent);

    await act(async () => {
      jest.advanceTimersByTime(500);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.validationResults.length).toBeGreaterThan(0);
    });

    await act(async () => {
      store.dispatch(setActiveTab('executions'));
      jest.advanceTimersByTime(500);
      await Promise.resolve();
    });

    expect(result.current.validationResults.length).toBeGreaterThan(0);
    expect(getLastBatchedMarkers()).toEqual([]);
  });

  it('reports failed connector metadata as a prerequisite error, not a diagnostic', async () => {
    jest.mocked(useWorkflowYamlValidationContext).mockReturnValue({
      ...readyValidationContext,
      connectorTypes: { status: 'failed', error: 'Connector request failed' },
    });
    const yamlContent = `
version: "1"
name: "Test Workflow"
steps: []
`;
    const mockEditor = createMockEditor(yamlContent);

    const { result } = renderHookWithProviders(mockEditor as any, yamlContent);
    await act(async () => {
      jest.advanceTimersByTime(500);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
      expect(result.current.error?.message).toContain('connectors failed to load');
      expect(result.current.error?.cause).toBe('Connector request failed');
    });
    expect(result.current.validationResults).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ owner: 'connector-id-validation' })])
    );
  });
});

describe('useYamlValidation - ES|QL step wiring', () => {
  beforeEach(() => {
    jest.mocked(useKibana).mockReturnValue(mockKibanaValue);
    jest.mocked(useWorkflowYamlValidationContext).mockReturnValue(readyValidationContext);
    mockValidateEsqlSteps.mockReset();
    mockValidateEsqlSteps.mockResolvedValue([]);
  });

  it('calls validateEsqlSteps when the workflow has an elasticsearch.esql.query step', async () => {
    const yamlContent = `
version: "1"
name: "ES|QL Workflow"
enabled: true
triggers:
  - type: manual
    enabled: true
steps:
  - name: esql_step
    type: elasticsearch.esql.query
    with:
      query: |
        FROM logs-* | LIMIT 10
`;
    const mockEditor = createMockEditor(yamlContent);
    renderHookWithProviders(mockEditor as any, yamlContent);

    await waitFor(
      () => {
        expect(mockValidateEsqlSteps).toHaveBeenCalled();
      },
      { timeout: 3000 }
    );
  });

  it('validateEsqlSteps early-outs when no elasticsearch.esql.query step exists', async () => {
    mockValidateEsqlSteps.mockImplementation(async (workflowLookup: WorkflowLookup) => {
      const hasEsqlStep = Object.values(workflowLookup.steps).some(
        (step) => step.stepType === 'elasticsearch.esql.query'
      );
      expect(hasEsqlStep).toBe(false);
      return [];
    });

    const yamlContent = `
version: "1"
name: "No ES|QL Workflow"
enabled: true
triggers:
  - type: manual
    enabled: true
steps:
  - name: log_step
    type: console
    with:
      message: "elasticsearch.esql.query is documented in the guide"
`;
    const mockEditor = createMockEditor(yamlContent);
    renderHookWithProviders(mockEditor as any, yamlContent);

    await waitFor(
      () => {
        expect(mockValidateEsqlSteps).toHaveBeenCalled();
      },
      { timeout: 3000 }
    );
  });

  it('completes validation when validateEsqlSteps throws a non-abort error', async () => {
    mockValidateEsqlSteps.mockRejectedValueOnce(new Error('ES|QL region mapping failed'));

    const yamlContent = `
version: "1"
name: "ES|QL Workflow"
enabled: true
triggers:
  - type: manual
    enabled: true
steps:
  - name: esql_step
    type: elasticsearch.esql.query
    with:
      query: |
        FROM logs-* | LIMIT 10
`;
    const mockEditor = createMockEditor(yamlContent);
    const { result } = renderHookWithProviders(mockEditor as any, yamlContent);

    await waitFor(
      () => {
        expect(result.current.isLoading).toBe(false);
      },
      { timeout: 3000 }
    );

    expect(result.current.error).toBeNull();
    expect(
      result.current.validationResults.some(
        (validationResult) => validationResult.owner === 'esql-validation'
      )
    ).toBe(false);
  });
});
