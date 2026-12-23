/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';
import { fieldFormatsServiceMock } from '@kbn/field-formats-plugin/public/mocks';
import { kqlPluginMock } from '@kbn/kql/public/mocks';
import { monaco, YAML_LANG_ID } from '@kbn/monaco';
import { WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID } from '@kbn/workflows';
import { useWorkflowsCapabilities } from '@kbn/workflows-ui';
import { useAgentBuilderIntegration } from './hooks/use_agent_builder_integration';
import type { WorkflowYAMLEditorProps } from './workflow_yaml_editor';
import { WorkflowYAMLEditor } from './workflow_yaml_editor';
import { useSaveYaml } from '../../../entities/workflows/model/use_save_yaml';
import {
  selectEditedEditorType,
  setActiveTab,
  setExecution,
  setWorkflow,
  setYamlString,
} from '../../../entities/workflows/store';
import { createMockStore } from '../../../entities/workflows/store/__mocks__/store.mock';
import { saveYamlThunk } from '../../../entities/workflows/store/workflow_detail/thunks/save_yaml_thunk';
import {
  useYamlValidation,
  type UseYamlValidationResult,
} from '../../../features/validate_workflow_yaml/lib/use_yaml_validation';
import { mockWorkflowsManagementCapabilities } from '../../../hooks/__mocks__/use_workflows_capabilities';
import { createStartServicesMock } from '../../../mocks';
import { getTestProvider } from '../../../shared/mocks/test_providers';
import { createMockWorkflowExecutionDto } from '../../../shared/test_utils/mock_workflow_factories';
import { getCompletionItemProvider } from '../lib/autocomplete/get_completion_item_provider';
import { MINIMAP_RESERVE_PX } from '../styles/constants';

let mockYamlEditorOptions: { scrollbar?: { vertical?: string } } | undefined;
let mockYamlEditorOnChange: ((value: string) => void) | undefined;

// Mock the YamlEditor component to avoid Monaco complexity in tests.
// Uses createMockMonacoEditor (which includes getVisibleRanges, onDid* listeners,
// revealLineInCenter, etc.) instead of a hand-rolled inline mock, so the minimap's
// viewport-tracking code path is exercised without needing the real Monaco environment.
jest.mock('../../../shared/ui/yaml_editor', () => {
  // require() is mandatory here: jest.mock factories run before ES-import transforms.
  // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
  const { createMockMonacoEditor } = require('../../../shared/test_utils/mock_monaco');
  // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
  const { createElement } = require('react');
  return {
    YamlEditor: ({ value, onChange, editorDidMount, options }: any) => {
      mockYamlEditorOptions = options;
      mockYamlEditorOnChange = onChange;
      return createElement(
        'div',
        { 'data-testid': 'yaml-editor' },
        createElement('textarea', {
          ref: (el: HTMLTextAreaElement | null): void => {
            if (el) {
              // getModel returns undefined so handleEditorDidMount skips provider
              // registration (the `if (!model) return` guard). This keeps the
              // YamlEditor mock minimal — provider registration is separately mocked.
              const { editor } = createMockMonacoEditor(value ?? '', {
                getModel: jest.fn(),
              } as any);
              editorDidMount?.(editor);
            }
          },
          value: value || '',
          onChange: (e: any) => onChange?.(e.target.value),
          readOnly: Boolean(options?.readOnly),
          'data-testid': 'yaml-textarea',
        })
      );
    },
  };
});

// Mock the validation hook
jest.mock('../../../features/validate_workflow_yaml/lib/use_yaml_validation', () => ({
  useYamlValidation: jest.fn(() => ({
    error: null,
    isLoading: false,
    validationResults: [],
  })),
}));

// Mock the UnsavedChangesPrompt
jest.mock('../../../shared/ui/unsaved_changes_prompt', () => ({
  UnsavedChangesPrompt: () => null,
}));

// Mock the validation errors component
jest.mock('./workflow_yaml_validation_accordion', () => ({
  WorkflowYamlValidationAccordion: () => null,
}));

// Mock the useAvailableConnectors hook
jest.mock('../../../entities/connectors/model/use_available_connectors', () => ({
  useAvailableConnectors: jest.fn().mockReturnValue({
    connectorTypes: {},
    totalConnectors: 0,
  }),
}));

const mockSaveYaml = jest.fn();
const mockUseSaveYaml = useSaveYaml as jest.MockedFunction<typeof useSaveYaml>;
const mockUseParams = jest.fn();

// Mock the useSaveYaml hook - now returns just the function, not an array
jest.mock('../../../entities/workflows/model/use_save_yaml', () => ({
  useSaveYaml: jest.fn(),
}));
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => mockUseParams(),
}));

const mockKqlStart = kqlPluginMock.createStartContract();
const mockFieldFormatsStart = fieldFormatsServiceMock.createStartContract();

// Mock the useKibana hook
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: jest.fn(() => ({
    services: {
      application: { capabilities: {} },
      security: { serviceAccounts: { isEnabled: jest.fn(() => false) } },
      http: {},
      notifications: {
        toasts: {
          addSuccess: jest.fn(),
          addError: jest.fn(),
        },
      },
      kql: mockKqlStart,
      fieldFormats: mockFieldFormatsStart,
    },
  })),
}));

const mockRegisterKeyboardCommands = jest.fn();
const mockUnregisterKeyboardCommands = jest.fn();
let capturedKeyboardHandlers: {
  save?: () => void;
  run?: () => void;
  saveAndRun?: () => void;
} = {};

jest.mock('../lib/use_register_keyboard_commands', () => ({
  useRegisterKeyboardCommands: jest.fn(() => ({
    registerKeyboardCommands: (params: any) => {
      capturedKeyboardHandlers = {
        save: params.save,
        run: params.run,
        saveAndRun: params.saveAndRun,
      };
      mockRegisterKeyboardCommands(params);
    },
    unregisterKeyboardCommands: mockUnregisterKeyboardCommands,
  })),
}));

const mockRegisterHoverCommands = jest.fn();
const mockUnregisterHoverCommands = jest.fn();
jest.mock('../lib/use_register_hover_commands', () => ({
  useRegisterHoverCommands: jest.fn(() => ({
    registerHoverCommands: (params: any) => {
      mockRegisterHoverCommands(params);
    },
    unregisterHoverCommands: mockUnregisterHoverCommands,
  })),
}));

jest.mock('./step_actions', () => ({
  StepActions: () => null,
}));

jest.mock('./actions_menu_button', () => ({
  ActionsMenuButton: () => null,
}));

jest.mock('./decorations', () => ({
  useAlertTriggerDecorations: jest.fn(),
  useConnectorTypeDecorations: jest.fn(),
  useFocusedStepDecoration: jest.fn(),
  useLineDifferencesDecorations: jest.fn(),
  useStepDecorationsInExecution: jest.fn(() => ({ styles: {} })),
  useStepDurationDecorations: jest.fn(() => ({ styles: {} })),
  useTriggerTypeDecorations: jest.fn(),
  useWorkflowEventsOnDecorations: jest.fn(),
  useWorkflowIdDecorations: jest.fn(),
}));

jest.mock('../styles/use_workflow_editor_styles', () => ({
  useWorkflowEditorStyles: jest.fn(() => ({})),
}));

jest.mock('@kbn/workflows-ui', () => ({
  ...jest.requireActual('@kbn/workflows-ui'),
  useWorkflowsCapabilities: jest.fn(),
}));

const mockUseWorkflowsCapabilities = useWorkflowsCapabilities as jest.MockedFunction<
  typeof useWorkflowsCapabilities
>;

jest.mock('../styles/use_dynamic_type_icons', () => ({
  useDynamicTypeIcons: jest.fn(),
}));

jest.mock('../styles/global_workflow_editor_styles', () => ({
  GlobalWorkflowEditorStyles: () => null,
}));

let mockCloseActionsPopover: (() => void) | undefined;
let mockDisabledTriggerIds: readonly string[] | undefined;
jest.mock('../../../features/actions_menu_popover', () => ({
  useWarmActionsMenu: jest.fn(),
  ActionsMenuPopover: ({
    closePopover,
    disabledTriggerIds,
  }: {
    closePopover: () => void;
    disabledTriggerIds?: readonly string[];
  }) => {
    mockCloseActionsPopover = closePopover;
    mockDisabledTriggerIds = disabledTriggerIds;
    return null;
  },
}));

jest.mock('../lib/utils', () => ({
  navigateToErrorPosition: jest.fn(),
}));

jest.mock('../../../features/validate_workflow_yaml/model/use_workflow_json_schema', () => ({
  useWorkflowJsonSchema: jest.fn(() => ({
    jsonSchema: null,
    uri: null,
  })),
}));

jest.mock(
  '../../../features/validate_workflow_yaml/lib/use_monaco_markers_changed_interceptor',
  () => ({
    useMonacoMarkersChangedInterceptor: jest.fn(() => ({
      validationErrors: [],
      transformMonacoMarkers: jest.fn(),
      handleMarkersChanged: jest.fn(),
    })),
  })
);

const mockCompletionProvider = {
  triggerCharacters: ['@', '.', ' ', '|', '{'],
  provideCompletionItems: jest.fn(),
};

jest.mock('../lib/esql_validation/use_workflow_esql_callbacks', () => ({
  useWorkflowEsqlCallbacks: () => ({}),
}));

jest.mock('../lib/autocomplete/get_completion_item_provider', () => ({
  getCompletionItemProvider: jest.fn(() => mockCompletionProvider),
}));

// Mock interceptMonacoYamlProvider to be a no-op so the original mock remains
jest.mock('../lib/autocomplete/intercept_monaco_yaml_provider', () => ({
  interceptMonacoYamlProvider: jest.fn(),
}));

jest.mock('./hooks/use_agent_builder_integration', () => ({
  useAgentBuilderIntegration: jest.fn(() => ({
    openAgentChat: jest.fn(),
    isAgentBuilderAvailable: false,
    proposalManager: null,
  })),
}));

jest.mock('@kbn/monaco', () => {
  const actual = jest.requireActual('@kbn/monaco');

  return {
    ...actual,
    monaco: {
      editor: {
        ...actual.monaco.editor,
        setModelMarkers: jest.fn(),
        registerCommand: jest.fn().mockReturnValue({
          dispose: jest.fn(),
        }),
      },
      languages: {
        registerCompletionItemProvider: jest.fn().mockReturnValue({
          dispose: jest.fn(),
        }),
        registerCodeActionProvider: jest.fn().mockReturnValue({
          dispose: jest.fn(),
        }),
      },
    },
    initializeSupportedLanguages: jest.fn(),
  };
});

describe('WorkflowYAMLEditor', () => {
  const defaultProps: WorkflowYAMLEditorProps = {
    onStepRun: jest.fn(),
    editorRef: { current: null },
  };
  const mockWorkflow = {
    id: 'test-123',
    name: 'Test Workflow',
    enabled: true,
    yaml: 'version: "1"\nname: "test"',
    createdAt: '2024-01-01T00:00:00Z',
    createdBy: 'test-user',
    lastUpdatedAt: '2024-01-01T00:00:00Z',
    lastUpdatedBy: 'test-user',
    definition: null,
    valid: true,
  };

  const renderWithProviders = (
    component: React.ReactElement,
    store?: ReturnType<typeof createMockStore>,
    initialEntries?: string[]
  ) => {
    return render(component, { wrapper: getTestProvider({ store, initialEntries }) });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useYamlValidation).mockReturnValue({
      error: null,
      isLoading: false,
      validationResults: [],
    });
    capturedKeyboardHandlers = {};
    mockCloseActionsPopover = undefined;
    mockDisabledTriggerIds = undefined;
    defaultProps.editorRef.current = null;
    mockSaveYaml.mockResolvedValue(undefined);
    // useSaveYaml now returns just the function, not an array
    mockUseSaveYaml.mockReturnValue(mockSaveYaml);
    mockUseWorkflowsCapabilities.mockReturnValue(mockWorkflowsManagementCapabilities);
    mockUseParams.mockReturnValue({ id: 'test-123' });
    mockYamlEditorOptions = undefined;
    mockYamlEditorOnChange = undefined;
  });

  describe('experimental step minimap', () => {
    const renderWithExperimentalFeatures = async (enabled: boolean) => {
      const services = createStartServicesMock();
      services.settings.client.get.mockImplementation(
        (key: string) => key === WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID && enabled
      );
      const result = render(<WorkflowYAMLEditor {...defaultProps} />, {
        wrapper: getTestProvider({ services }),
      });
      await waitFor(() => {
        expect(document.querySelector('[data-testid="yaml-editor"]')).toBeInTheDocument();
      });
      const editorContainer = document.querySelector('[data-testid="yaml-editor"]')?.parentElement;
      return { ...result, editorContainer: editorContainer as HTMLElement };
    };

    it('mounts the minimap, reserves space for it and hides the Monaco scrollbar when enabled', async () => {
      const { getByTestId, editorContainer } = await renderWithExperimentalFeatures(true);

      expect(getByTestId('workflowYamlEditorMinimapContainer')).toBeInTheDocument();
      expect(getComputedStyle(editorContainer).paddingRight).toBe(`${MINIMAP_RESERVE_PX}px`);
      expect(mockYamlEditorOptions?.scrollbar?.vertical).toBe('hidden');
    });

    it('keeps the minimap, its reserved space and the Monaco scrollbar off when disabled', async () => {
      const { queryByTestId, editorContainer } = await renderWithExperimentalFeatures(false);

      expect(queryByTestId('workflowYamlEditorMinimapContainer')).not.toBeInTheDocument();
      expect(getComputedStyle(editorContainer).paddingRight).not.toBe(`${MINIMAP_RESERVE_PX}px`);
      expect(mockYamlEditorOptions?.scrollbar?.vertical).not.toBe('hidden');
    });
  });

  describe('the document a proposal starts from', () => {
    const storeYaml = ['version: "1"', 'name: from-the-store', 'triggers: []', 'steps: []'].join(
      '\n'
    );

    const latestYamlFor = async (isActive: boolean) => {
      const store = createMockStore();
      store.dispatch(setYamlString(storeYaml));
      store.dispatch(setActiveTab('workflow'));
      render(<WorkflowYAMLEditor {...defaultProps} isActive={isActive} />, {
        wrapper: getTestProvider({ store }),
      });
      await waitFor(() =>
        expect(document.querySelector('[data-testid="yaml-editor"]')).toBeInTheDocument()
      );
      const { calls } = jest.mocked(useAgentBuilderIntegration).mock;
      return calls[calls.length - 1][0].getLatestYaml?.();
    };

    it('is left to the visible editor, whose model is ahead of the store while it is typed in', async () => {
      expect(await latestYamlFor(true)).toBeUndefined();
    });

    it('is the store while the graph hides the editor and its model trails', async () => {
      expect(await latestYamlFor(false)).toBe(storeYaml);
    });
  });

  describe('validation while the graph hides the editor', () => {
    const yamlOf = (name: string) =>
      ['version: "1"', `name: ${name}`, 'triggers: []', 'steps: []'].join('\n');
    const lastModelCurrentFlag = () => {
      const { calls } = jest.mocked(useYamlValidation).mock;
      return calls[calls.length - 1][1];
    };

    it('waits for the editor model to catch up with the store, so its markers are not wiped', async () => {
      // The editor only trails the store with the experimental features on.
      const services = createStartServicesMock();
      services.settings.client.get.mockImplementation(
        (key: string) => key === WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID
      );
      const store = createMockStore();
      store.dispatch(setYamlString(yamlOf('before')));
      store.dispatch(setActiveTab('workflow'));
      render(<WorkflowYAMLEditor {...defaultProps} isActive={false} />, {
        wrapper: getTestProvider({ services, store }),
      });
      await waitFor(() =>
        expect(document.querySelector('[data-testid="yaml-editor"]')).toBeInTheDocument()
      );
      expect(lastModelCurrentFlag()).toBe(true);

      act(() => {
        store.dispatch(setYamlString(yamlOf('after')));
      });

      expect(lastModelCurrentFlag()).toBe(false);
      await waitFor(() => expect(lastModelCurrentFlag()).toBe(true));
    });
  });

  describe('Manual trigger in the actions menu', () => {
    const yamlWithManualTrigger = [
      'version: "1"',
      'name: "test"',
      'triggers:',
      '  - type: manual',
      'steps:',
      '  - name: step1',
      '    type: console',
      '    with:',
      '      message: hi',
    ].join('\n');

    const renderWithExperimentalFeatures = async (enabled: boolean) => {
      const services = createStartServicesMock();
      services.settings.client.get.mockImplementation(
        (key: string) => key === WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID && enabled
      );
      const store = createMockStore();
      store.dispatch(setYamlString(yamlWithManualTrigger));
      store.dispatch(setActiveTab('workflow'));
      render(<WorkflowYAMLEditor {...defaultProps} />, {
        wrapper: getTestProvider({ services, store }),
      });
      await waitFor(() => {
        expect(document.querySelector('[data-testid="yaml-editor"]')).toBeInTheDocument();
      });
    };

    it('stays listed when the workflow has one, with the experimental features off', async () => {
      await renderWithExperimentalFeatures(false);

      expect(mockCloseActionsPopover).toBeDefined();
      expect(mockDisabledTriggerIds).toBeUndefined();
    });

    it('is left out once the workflow has one, with the experimental features on', async () => {
      await renderWithExperimentalFeatures(true);

      await waitFor(() => expect(mockDisabledTriggerIds).toEqual(['manual']));
    });
  });

  describe('while the graph hides the editor', () => {
    const before = ['version: "1"', 'name: before', 'triggers: []', 'steps: []'].join('\n');
    const after = before.replace('name: before', 'name: after');

    const textAfterStoreEdit = async (experimentalFeaturesEnabled: boolean) => {
      const services = createStartServicesMock();
      services.settings.client.get.mockImplementation(
        (key: string) =>
          key === WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID && experimentalFeaturesEnabled
      );
      const store = createMockStore();
      store.dispatch(setYamlString(before));
      store.dispatch(setActiveTab('workflow'));
      render(<WorkflowYAMLEditor {...defaultProps} isActive={false} />, {
        wrapper: getTestProvider({ services, store }),
      });
      const textarea = () =>
        document.querySelector('[data-testid="yaml-textarea"]') as HTMLTextAreaElement;
      await waitFor(() => expect(textarea()).toBeInTheDocument());

      act(() => {
        store.dispatch(setYamlString(after));
      });
      return textarea().value;
    };

    it('follows the store at once with the experimental features off, as before', async () => {
      expect(await textAfterStoreEdit(false)).toBe(after);
    });

    it('trails the store with the experimental features on', async () => {
      expect(await textAfterStoreEdit(true)).toBe(before);
    });
  });

  it('renders without crashing', async () => {
    renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />);
    // Wait for async state updates (setTimeout in handleEditorDidMount)
    await waitFor(() => {
      expect(document.querySelector('[data-testid="yaml-editor"]')).toBeInTheDocument();
    });
  });

  it('restores editor focus when the actions menu closes', async () => {
    renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />);

    await waitFor(() => {
      expect(mockCloseActionsPopover).toBeDefined();
      expect(defaultProps.editorRef.current).not.toBeNull();
    });

    const requestAnimationFrame = jest
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((callback) => {
        callback(0);
        return 0;
      });

    try {
      const focus = defaultProps.editorRef.current?.focus as jest.Mock;
      focus.mockClear();

      act(() => mockCloseActionsPopover?.());

      expect(focus).toHaveBeenCalledTimes(1);
    } finally {
      requestAnimationFrame.mockRestore();
    }
  });

  it('updates store when editor content changes', async () => {
    const store = createMockStore();
    const { container } = renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);

    const textarea = container.querySelector(
      '[data-testid="yaml-textarea"]'
    ) as HTMLTextAreaElement;
    const newValue = 'version: "1"\nname: "test"';

    // Simulate typing using React Testing Library
    fireEvent.change(textarea, { target: { value: newValue } });

    // Wait for the store to be updated (the component uses setTimeout to defer state updates)
    await waitFor(() => {
      expect(store.getState().detail.yamlString).toBe(newValue);
    });
  });

  describe('editor type of the edits', () => {
    const renderEditor = (store: ReturnType<typeof createMockStore>) => {
      renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);
      return document.querySelector('[data-testid="yaml-textarea"]') as HTMLTextAreaElement;
    };

    it('counts a change that differs from what the editor was handed as a YAML edit', async () => {
      const store = createMockStore();
      store.dispatch(setWorkflow(mockWorkflow));
      store.dispatch(setActiveTab('workflow'));
      const textarea = renderEditor(store);

      const newValue = 'version: "1"\nname: "typed"';
      fireEvent.change(textarea, { target: { value: newValue } });

      await waitFor(() => expect(store.getState().detail.yamlString).toBe(newValue));
      expect(selectEditedEditorType(store.getState())).toBe('yaml');
    });

    it('does not count the editor adopting a value it was handed, such as a canvas write', async () => {
      const store = createMockStore();
      store.dispatch(setWorkflow(mockWorkflow));
      store.dispatch(setActiveTab('workflow'));
      const textarea = renderEditor(store);
      const handedToEditor = textarea.value;

      act(() => mockYamlEditorOnChange?.(handedToEditor));

      expect(selectEditedEditorType(store.getState())).toBeUndefined();
    });

    it('does not count an adopted value that the editor sanitizes', async () => {
      const store = createMockStore();
      store.dispatch(setWorkflow(mockWorkflow));
      store.dispatch(setYamlString('version: "1"\nname: \u2018canvas\u2019'));
      store.dispatch(setActiveTab('workflow'));
      renderEditor(store);

      act(() => mockYamlEditorOnChange?.('version: "1"\nname: \'canvas\''));

      expect(selectEditedEditorType(store.getState())).toBeUndefined();
    });

    it('does not count a change to a read-only workflow', async () => {
      const store = createMockStore();
      store.dispatch(setWorkflow({ ...mockWorkflow, managed: true }));
      store.dispatch(setYamlString(mockWorkflow.yaml));
      store.dispatch(setActiveTab('workflow'));
      const textarea = renderEditor(store);

      fireEvent.change(textarea, { target: { value: 'version: "1"\nname: "changed"' } });
      await waitFor(() => expect(store.getState().detail.yamlString).toBe(mockWorkflow.yaml));

      expect(selectEditedEditorType(store.getState())).toBeUndefined();
    });
  });

  it('renders managed workflow YAML as read-only', async () => {
    const store = createMockStore();
    store.dispatch(setWorkflow({ ...mockWorkflow, managed: true }));
    store.dispatch(setYamlString(mockWorkflow.yaml));
    store.dispatch(setActiveTab('workflow'));

    renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);

    await waitFor(() => {
      const textarea = document.querySelector(
        '[data-testid="yaml-textarea"]'
      ) as HTMLTextAreaElement;
      expect(textarea).toBeInTheDocument();
      expect(textarea.readOnly).toBe(true);
    });
  });

  it('does not update YAML for managed workflows when change events fire', async () => {
    const store = createMockStore();
    store.dispatch(setWorkflow({ ...mockWorkflow, managed: true }));
    store.dispatch(setYamlString(mockWorkflow.yaml));
    store.dispatch(setActiveTab('workflow'));

    renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);

    const textarea = document.querySelector('[data-testid="yaml-textarea"]') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'version: "1"\nname: "changed"' } });

    await waitFor(() => {
      expect(store.getState().detail.yamlString).toBe(mockWorkflow.yaml);
    });
  });

  it('renders workflow YAML as read-only without update privileges', async () => {
    const store = createMockStore();
    store.dispatch(setWorkflow(mockWorkflow));
    mockUseWorkflowsCapabilities.mockReturnValue({
      ...mockWorkflowsManagementCapabilities,
      canUpdateWorkflow: false,
    });

    renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);

    await waitFor(() => {
      const textarea = document.querySelector(
        '[data-testid="yaml-textarea"]'
      ) as HTMLTextAreaElement;
      expect(textarea.readOnly).toBe(true);
    });
  });

  it('keeps workflow YAML editable on the executions tab without a selection', async () => {
    const store = createMockStore();
    store.dispatch(setWorkflow(mockWorkflow));
    store.dispatch(setActiveTab('workflow'));

    renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store, ['/?tab=executions']);

    await waitFor(() => {
      const textarea = document.querySelector(
        '[data-testid="yaml-textarea"]'
      ) as HTMLTextAreaElement;
      expect(textarea.readOnly).toBe(false);
    });
  });

  it('keeps saved workflow validation errors when an execution is opened', async () => {
    jest.mocked(useYamlValidation).mockReturnValue({
      error: null,
      isLoading: false,
      validationResults: [
        {
          severity: 'error',
        } as UseYamlValidationResult['validationResults'][number],
      ],
    });
    const store = createMockStore();
    store.dispatch(setWorkflow(mockWorkflow));
    store.dispatch(setActiveTab('workflow'));

    const view = renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);
    await waitFor(() => {
      expect(store.getState().detail.hasYamlSchemaValidationErrors).toBe(true);
    });

    jest.mocked(useYamlValidation).mockReturnValue({
      error: null,
      isLoading: false,
      validationResults: [],
    });
    act(() => {
      store.dispatch(setActiveTab('executions'));
      view.rerender(<WorkflowYAMLEditor {...defaultProps} />);
    });

    expect(store.getState().detail.hasYamlSchemaValidationErrors).toBe(true);
  });

  it('keeps cached execution YAML read-only while the selection is cleared', async () => {
    const store = createMockStore();
    store.dispatch(setWorkflow(mockWorkflow));
    store.dispatch(setActiveTab('executions'));
    store.dispatch(
      setExecution(
        createMockWorkflowExecutionDto({
          id: 'test-execution-id',
          yaml: mockWorkflow.yaml,
        })
      )
    );

    renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store, ['/?tab=executions']);

    await waitFor(() => {
      const textarea = document.querySelector(
        '[data-testid="yaml-textarea"]'
      ) as HTMLTextAreaElement;
      expect(textarea.readOnly).toBe(true);
    });
  });

  describe('alert trigger decorations', () => {
    const yamlWithAlertTrigger = `
version: "1"
name: "test workflow"
triggers:
  - type: alert
steps:
  - name: step1
    type: console.log
    with:
      message: "Alert triggered!"
`.trim();

    it('renders without crashing with alert trigger YAML', async () => {
      const store = createMockStore();
      store.dispatch(setYamlString(yamlWithAlertTrigger));
      store.dispatch(setActiveTab('workflow'));

      renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);

      // Wait for async state updates (setTimeout in handleEditorDidMount)
      await waitFor(() => {
        expect(document.querySelector('[data-testid="yaml-editor"]')).toBeInTheDocument();
      });
    });

    it('renders selected execution YAML as read-only', async () => {
      const store = createMockStore();
      store.dispatch(setActiveTab('executions'));
      store.dispatch(
        setExecution(
          createMockWorkflowExecutionDto({
            id: 'test-execution-id',
            yaml: yamlWithAlertTrigger,
          })
        )
      );

      renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store, [
        '/?tab=executions&executionId=test-execution-id',
      ]);

      await waitFor(() => {
        const textarea = document.querySelector(
          '[data-testid="yaml-textarea"]'
        ) as HTMLTextAreaElement;
        expect(textarea.readOnly).toBe(true);
      });
    });

    it('handles invalid YAML gracefully', async () => {
      const invalidYaml = `
version: "1"
name: "test workflow"
triggers:
  - type: alert
    invalid: [ unclosed array
steps:
  - name: step1
`.trim();

      const store = createMockStore();
      store.dispatch(setYamlString(invalidYaml));
      store.dispatch(setActiveTab('workflow'));

      // Should not throw an error
      expect(() => {
        renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);
      }).not.toThrow();

      // Wait for async state updates (setTimeout in handleEditorDidMount)
      await waitFor(() => {
        expect(document.querySelector('[data-testid="yaml-editor"]')).toBeInTheDocument();
      });
    });
  });

  describe('editor initialization', () => {
    it('renders correctly when editor mounts with content', async () => {
      const yamlContent = 'version: "1"\nname: "test"';
      const store = createMockStore();
      store.dispatch(setYamlString(yamlContent));
      store.dispatch(setActiveTab('workflow'));

      renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);

      // Wait for async state updates (setTimeout in handleEditorDidMount)
      await waitFor(() => {
        expect(document.querySelector('[data-testid="yaml-editor"]')).toBeInTheDocument();
        expect(document.querySelector('[data-testid="yaml-textarea"]')).toBeInTheDocument();
      });

      const textarea = document.querySelector(
        '[data-testid="yaml-textarea"]'
      ) as HTMLTextAreaElement;
      expect(textarea?.value).toBe(yamlContent);
    });
  });

  describe('completion provider', () => {
    it('registers the completion provider when the editor mounts', async () => {
      const yamlContent = 'version: "1"\nname: "test"';
      const store = createMockStore();
      store.dispatch(setYamlString(yamlContent));
      store.dispatch(setActiveTab('workflow'));

      renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);

      // Wait for async state updates (setTimeout in handleEditorDidMount)
      await waitFor(() => {
        // Verify that registerCompletionItemProvider was called with the correct parameters
        expect(monaco.languages.registerCompletionItemProvider).toHaveBeenCalledWith(
          YAML_LANG_ID,
          mockCompletionProvider
        );
      });

      // Verify that getCompletionItemProvider was called
      expect(getCompletionItemProvider).toHaveBeenCalled();

      // Get the second argument passed to registerCompletionItemProvider
      const registeredProvider = (monaco.languages.registerCompletionItemProvider as jest.Mock).mock
        .calls[0][1];

      // Verify it's the same object returned by our mock
      expect(registeredProvider).toBe(mockCompletionProvider);
      expect(registeredProvider).toHaveProperty('triggerCharacters', ['@', '.', ' ', '|', '{']);
      expect(registeredProvider).toHaveProperty('provideCompletionItems');
    });

    it('should dispose the completion provider when the editor unmounts', async () => {
      const yamlContent = 'version: "1"\nname: "test"';
      const store = createMockStore();
      store.dispatch(setYamlString(yamlContent));
      store.dispatch(setActiveTab('workflow'));

      const mockDispose = jest.fn();
      (monaco.languages.registerCompletionItemProvider as jest.Mock).mockReturnValue({
        dispose: mockDispose,
      });

      const { unmount } = renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);
      // Wait for async state updates (setTimeout in handleEditorDidMount)
      await waitFor(() => {
        expect(monaco.languages.registerCompletionItemProvider).toHaveBeenCalled();
      });

      unmount();

      // Verify that dispose was called on the completion provider
      expect(mockDispose).toHaveBeenCalled();
    });
  });

  describe('monaco markers monkey patching', () => {
    it('should call original setModelMarkers for models that do not match the current editor', async () => {
      const store = createMockStore();
      store.dispatch(setYamlString('version: "1"\nname: "test"'));
      store.dispatch(setActiveTab('workflow'));

      const originalSetModelMarkers = monaco.editor.setModelMarkers;
      const setModelMarkersSpy = jest.fn();
      monaco.editor.setModelMarkers = setModelMarkersSpy;

      renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);

      // Wait for the component to mount and monkey patching to be applied
      await waitFor(() => {
        expect(document.querySelector('[data-testid="yaml-editor"]')).toBeInTheDocument();
      });

      // Create a mock model with a different URI than the editor's model
      const mockModel = {
        uri: {
          path: '/different/model/path',
          toString: () => 'inmemory://different/model',
        },
      } as any;

      const mockOwner = 'test-owner';
      const mockMarkers = [
        {
          severity: 8,
          message: 'Test error',
          startLineNumber: 1,
          startColumn: 1,
          endLineNumber: 1,
          endColumn: 10,
        },
      ];

      // Get the monkey-patched function
      const monkeyPatchedSetModelMarkers = monaco.editor.setModelMarkers;

      // Call the monkey-patched function with a different model
      monkeyPatchedSetModelMarkers(mockModel, mockOwner, mockMarkers);

      // Verify that the original setModelMarkers was called (not skipped)
      expect(setModelMarkersSpy).toHaveBeenCalledWith(mockModel, mockOwner, mockMarkers);

      // Restore original function
      monaco.editor.setModelMarkers = originalSetModelMarkers;
    });
  });

  describe('keyboard commands', () => {
    it('should register keyboard commands when editor mounts', async () => {
      const store = createMockStore();
      store.dispatch(setYamlString('version: "1"\nname: "test"'));
      store.dispatch(setActiveTab('workflow'));

      renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);

      // Wait for async state updates (setTimeout in handleEditorDidMount)
      await waitFor(() => {
        expect(mockRegisterKeyboardCommands).toHaveBeenCalled();
      });

      const callArgs = mockRegisterKeyboardCommands.mock.calls[0][0];
      expect(callArgs).toHaveProperty('save');
      expect(callArgs).toHaveProperty('run');
      expect(callArgs).toHaveProperty('saveAndRun');
    });

    it('should call save handler when save keyboard shortcut is triggered', () => {
      const store = createMockStore();
      store.dispatch(setYamlString('version: "1"\nname: "test"'));
      store.dispatch(setActiveTab('workflow'));

      renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);

      expect(capturedKeyboardHandlers.save).toBeDefined();
      capturedKeyboardHandlers.save!();

      expect(mockSaveYaml).toHaveBeenCalledTimes(1);
    });

    it('should prevent multiple saves when one is already in progress', async () => {
      const store = createMockStore();
      store.dispatch(setYamlString('version: "1"\nname: "test"'));
      store.dispatch(setActiveTab('workflow'));

      // Set loading state to true in the store to simulate a save in progress
      store.dispatch(saveYamlThunk.pending('', undefined));

      renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);

      // Wait for handlers to be registered
      await waitFor(() => {
        expect(capturedKeyboardHandlers.save).toBeDefined();
      });

      // Try to save multiple times
      capturedKeyboardHandlers.save!();
      capturedKeyboardHandlers.save!();
      capturedKeyboardHandlers.save!();

      // Should not call saveYaml because isSaving is true
      expect(mockSaveYaml).not.toHaveBeenCalled();
    });

    it('should call saveAndRun handler when saveAndRun keyboard shortcut is triggered', () => {
      const store = createMockStore();
      store.dispatch(setYamlString('version: "1"\nname: "test"'));
      store.dispatch(setActiveTab('workflow'));

      renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);

      expect(capturedKeyboardHandlers.saveAndRun).toBeDefined();
      capturedKeyboardHandlers.saveAndRun!();

      expect(mockSaveYaml).toHaveBeenCalledTimes(1);
    });

    it('should prevent multiple saveAndRun when one is already in progress', async () => {
      const store = createMockStore();
      store.dispatch(setYamlString('version: "1"\nname: "test"'));
      store.dispatch(setActiveTab('workflow'));

      // Set loading state to true in the store to simulate a save in progress
      store.dispatch(saveYamlThunk.pending('', undefined));

      renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);

      // Wait for handlers to be registered
      await waitFor(() => {
        expect(capturedKeyboardHandlers.saveAndRun).toBeDefined();
      });

      // Try to saveAndRun multiple times
      capturedKeyboardHandlers.saveAndRun!();
      capturedKeyboardHandlers.saveAndRun!();

      // Should not call saveYaml because isSaving is true
      expect(mockSaveYaml).not.toHaveBeenCalled();
    });

    it('should allow save after previous save completes', async () => {
      const store = createMockStore();
      store.dispatch(setYamlString('version: "1"\nname: "test"'));
      store.dispatch(setActiveTab('workflow'));

      renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);

      // Wait for handlers to be registered
      await waitFor(() => {
        expect(capturedKeyboardHandlers.save).toBeDefined();
      });

      // First save should work
      capturedKeyboardHandlers.save!();
      expect(mockSaveYaml).toHaveBeenCalledTimes(1);

      // Clear the mock call count and let the save complete (still not loading)
      mockSaveYaml.mockClear();
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

      // Second save should also work since isSaving is false
      capturedKeyboardHandlers.save!();
      expect(mockSaveYaml).toHaveBeenCalledTimes(1);
    });

    it('should not save managed workflow YAML with keyboard shortcuts', async () => {
      const store = createMockStore();
      store.dispatch(setWorkflow({ ...mockWorkflow, managed: true }));
      store.dispatch(setYamlString(mockWorkflow.yaml));
      store.dispatch(setActiveTab('workflow'));

      renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);

      await waitFor(() => {
        expect(capturedKeyboardHandlers.save).toBeDefined();
        expect(capturedKeyboardHandlers.saveAndRun).toBeDefined();
      });

      capturedKeyboardHandlers.save!();
      capturedKeyboardHandlers.saveAndRun!();

      expect(mockSaveYaml).not.toHaveBeenCalled();
    });
  });

  describe('hover commands', () => {
    it('should register keyboard commands when editor mounts', async () => {
      const store = createMockStore();
      store.dispatch(setYamlString('version: "1"\nname: "test"'));
      store.dispatch(setActiveTab('workflow'));

      renderWithProviders(<WorkflowYAMLEditor {...defaultProps} />, store);

      // Wait for async state updates (setTimeout in handleEditorDidMount)
      await waitFor(() => {
        expect(mockRegisterHoverCommands).toHaveBeenCalled();
      });
    });
  });
});
