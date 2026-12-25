/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { monaco } from '@kbn/code-editor';
import { ESQL_APPLY_TEXT_REPLACEMENT_COMMAND, suggest } from '@kbn/esql-language';
import { coreMock } from '@kbn/core/public/mocks';
import { uiActionsPluginMock } from '@kbn/ui-actions-plugin/public/mocks';
import { ESQLVariableType, ControlTriggerSource } from '@kbn/esql-types';
import {
  registerCustomCommands,
  addCommentLineAction,
  addEditorKeyBindings,
  type MonacoCommandDependencies,
} from './custom_editor_commands';
import type { ESQLEditorTelemetryService } from './telemetry/telemetry_service';
import { ESQL_CONTROL_TRIGGER } from '@kbn/ui-actions-plugin/common/trigger_ids';

const mockModel = {
  getFullModelRange: jest.fn(),
  getLineCount: jest.fn(),
  getLineMaxColumn: jest.fn(),
  getValue: jest.fn(),
  getPositionAt: jest.fn(),
};

const mockEditor = {
  addCommand: jest.fn(),
  addAction: jest.fn(() => ({ dispose: jest.fn() })),
  getPosition: jest.fn(),
  getValue: jest.fn(),
  getModel: jest.fn(() => mockModel),
  executeEdits: jest.fn(),
  setPosition: jest.fn(),
  focus: jest.fn(),
  trigger: jest.fn(),
} as unknown as monaco.editor.IStandaloneCodeEditor;

const mockUiActions = {
  ...uiActionsPluginMock.createStartContract(),
};

const mockTelemetryService = {
  trackEsqlControlFlyoutOpened: jest.fn(),
  trackRecommendedQueryClicked: jest.fn(),
} as unknown as ESQLEditorTelemetryService;

describe('Custom Editor Commands', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockModel.getValue.mockReturnValue('');
    mockModel.getPositionAt.mockReturnValue({ lineNumber: 1, column: 1 });
    // Mock monaco.editor.registerCommand to return a disposable
    jest.spyOn(monaco.editor, 'registerCommand').mockReturnValue({
      dispose: jest.fn(),
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('registerCustomCommands', () => {
    it('accepts Identify patterns after FROM with the existing header and source', async () => {
      const source = 'SET unmapped_fields = "LOAD";\nFROM kibana_sample_data_logs';
      const items = await suggest(source, source.length, {
        getSources: async () => [{ name: 'kibana_sample_data_logs', hidden: false }],
        getColumnsFor: async () => [{ name: 'message', type: 'text', userDefined: false }],
        getLicense: async () => ({ isActive: true, hasAtLeast: () => true }),
      });
      const command = items.find(({ label }) => label === 'Identify patterns')?.command;
      const range = { startLineNumber: 1, startColumn: 1, endLineNumber: 2, endColumn: 29 };
      mockModel.getFullModelRange.mockReturnValue(range);
      registerCustomCommands({
        uiActions: mockUiActions,
        telemetryService: mockTelemetryService,
        editorRef: { current: mockEditor },
        getCurrentQuery: () => source,
        esqlVariables: { current: [] },
        controlsContext: { current: undefined },
        openTimePickerPopover: jest.fn(),
      });
      const registration = jest
        .mocked(monaco.editor.registerCommand)
        .mock.calls.find(([id]) => id === command?.id);
      if (!registration || !command?.arguments)
        throw new Error('Missing Identify patterns command');
      await registration[1](null, ...command.arguments);
      expect(mockEditor.executeEdits).toHaveBeenCalledWith('standaloneQuery', [
        {
          range,
          text: `SET approximation = true;\n${source}\n| STATS count = COUNT(*) BY pattern = CATEGORIZE(message)\n  | SORT count DESC`,
        },
      ]);
    });

    it('should use current ref values for esqlVariables and controlsContext when command is executed', async () => {
      const initialVariables = [{ key: 'var1', type: ESQLVariableType.VALUES, value: 'initial' }];
      const updatedVariables = [{ key: 'var2', type: ESQLVariableType.VALUES, value: 'updated' }];

      const initialContext = {
        onSaveControl: jest.fn(),
        onCancelControl: jest.fn(),
        supportsControls: false,
      };
      const updatedContext = {
        onSaveControl: jest.fn(),
        onCancelControl: jest.fn(),
        supportsControls: true,
      };

      // Create refs
      const esqlVariablesRef = { current: initialVariables };
      const controlsContextRef = { current: initialContext };
      const editorRef = { current: mockEditor };

      const deps = {
        application: coreMock.createStart().application,
        uiActions: mockUiActions,
        telemetryService: mockTelemetryService,
        editorRef,
        getCurrentQuery: jest.fn().mockReturnValue('FROM index'),
        esqlVariables: esqlVariablesRef,
        controlsContext: controlsContextRef,
        openTimePickerPopover: jest.fn(),
      } as unknown as MonacoCommandDependencies;

      registerCustomCommands(deps);

      const registerCommandCalls = (monaco.editor.registerCommand as jest.Mock).mock.calls;
      const controlCommandCall = registerCommandCalls.find(
        ([commandId]) => commandId === 'esql.control.values.create'
      );
      expect(controlCommandCall).toBeDefined();

      const commandHandler = controlCommandCall[1];

      // Simulate state changes
      esqlVariablesRef.current = updatedVariables;
      controlsContextRef.current = updatedContext;

      await commandHandler(null, { triggerSource: ControlTriggerSource.ADD_CONTROL_BTN });

      expect(mockUiActions.executeTriggerActions).toHaveBeenCalledWith(
        ESQL_CONTROL_TRIGGER,
        expect.objectContaining({
          esqlVariables: updatedVariables,
          onSaveControl: updatedContext.onSaveControl,
          onCancelControl: updatedContext.onCancelControl,
        })
      );
    });

    it('should use getCurrentQuery function that accesses current editor state', async () => {
      const getCurrentQuery = jest.fn().mockReturnValue('FROM updated_index');
      const esqlVariablesRef = { current: [] };
      const controlsContextRef = { current: null };
      const editorRef = { current: mockEditor };

      const deps = {
        application: coreMock.createStart().application,
        uiActions: mockUiActions,
        telemetryService: mockTelemetryService,
        editorRef,
        getCurrentQuery,
        esqlVariables: esqlVariablesRef,
        controlsContext: controlsContextRef,
        openTimePickerPopover: jest.fn(),
      } as unknown as MonacoCommandDependencies;

      registerCustomCommands(deps);

      const registerCommandCalls = (monaco.editor.registerCommand as jest.Mock).mock.calls;
      const controlCommandCall = registerCommandCalls.find(
        ([commandId]) => commandId === 'esql.control.values.create'
      );
      const commandHandler = controlCommandCall[1];

      await commandHandler(null, { triggerSource: ControlTriggerSource.ADD_CONTROL_BTN });

      expect(getCurrentQuery).toHaveBeenCalled();
      expect(mockTelemetryService.trackEsqlControlFlyoutOpened).toHaveBeenCalledWith(
        true,
        ESQLVariableType.VALUES,
        ControlTriggerSource.ADD_CONTROL_BTN,
        'FROM updated_index'
      );
    });

    it('applies text replacement commands with absolute offsets', () => {
      mockModel.getValue.mockReturnValue('ROW a = 1\nFROM my_timeseries_index');
      mockModel.getPositionAt
        .mockReturnValueOnce({ lineNumber: 2, column: 1 })
        .mockReturnValueOnce({ lineNumber: 2, column: 25 })
        .mockReturnValueOnce({ lineNumber: 2, column: 23 });

      const deps = {
        application: coreMock.createStart().application,
        uiActions: mockUiActions,
        telemetryService: mockTelemetryService,
        editorRef: { current: mockEditor },
        getCurrentQuery: jest.fn(),
        esqlVariables: { current: [] },
        controlsContext: { current: null },
        openTimePickerPopover: jest.fn(),
      } as unknown as MonacoCommandDependencies;

      registerCustomCommands(deps);

      const registerCommandCalls = (monaco.editor.registerCommand as jest.Mock).mock.calls;
      const acceptCommandCall = registerCommandCalls.find(
        ([commandId]) => commandId === ESQL_APPLY_TEXT_REPLACEMENT_COMMAND
      );
      const commandHandler = acceptCommandCall[1];

      commandHandler(null, {
        replacementText: 'TS my_timeseries_index',
        replaceStart: '10',
        replaceEnd: '34',
      });

      expect(mockEditor.executeEdits).toHaveBeenCalledWith('applyTextReplacement', [
        {
          range: new monaco.Range(2, 1, 2, 25),
          text: 'TS my_timeseries_index',
        },
      ]);
      expect(mockEditor.setPosition).toHaveBeenCalledWith({
        lineNumber: 2,
        column: 23,
      });
    });
  });

  describe('addEditorKeyBindings', () => {
    const findAction = (keybinding: number) =>
      (mockEditor.addAction as jest.Mock).mock.calls.find(([action]) =>
        action.keybindings.includes(keybinding)
      )?.[0];

    // Registered as actions so the keybindings stay scoped to this editor instead of firing while
    // another editor on the page has focus.
    it('registers scoped actions rather than page-wide commands', () => {
      addEditorKeyBindings(mockEditor, jest.fn(), jest.fn());

      expect(mockEditor.addAction).toHaveBeenCalledTimes(3);
      expect(mockEditor.addCommand).not.toHaveBeenCalled();
    });

    it('returns a disposable per registered action', () => {
      const disposables = addEditorKeyBindings(mockEditor, jest.fn(), jest.fn());

      expect(disposables).toHaveLength(3);
      disposables.forEach((disposable) => expect(typeof disposable.dispose).toBe('function'));
    });

    it('registers the generate-from-comment action only when the callback is supplied', () => {
      addEditorKeyBindings(mockEditor, jest.fn(), jest.fn(), jest.fn());

      expect(mockEditor.addAction).toHaveBeenCalledTimes(4);
      // eslint-disable-next-line no-bitwise
      expect(findAction(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyJ)).toBeDefined();
    });

    it('calls onQuerySubmit on CMD+Enter when query is non-empty', () => {
      const mockOnQuerySubmit = jest.fn();
      (mockEditor.getValue as jest.Mock).mockReturnValue('FROM logs');
      addEditorKeyBindings(mockEditor, mockOnQuerySubmit, jest.fn());

      // eslint-disable-next-line no-bitwise
      findAction(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter).run();

      expect(mockOnQuerySubmit).toHaveBeenCalledWith('manual');
    });

    it('does not call onQuerySubmit on CMD+Enter when query is empty', () => {
      const mockOnQuerySubmit = jest.fn();
      (mockEditor.getValue as jest.Mock).mockReturnValue('   ');
      addEditorKeyBindings(mockEditor, mockOnQuerySubmit, jest.fn());

      // eslint-disable-next-line no-bitwise
      findAction(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter).run();

      expect(mockOnQuerySubmit).not.toHaveBeenCalled();
    });

    it('calls onPrettifyQuery on CMD+I', () => {
      const mockOnPrettifyQuery = jest.fn();
      addEditorKeyBindings(mockEditor, jest.fn(), mockOnPrettifyQuery);

      // eslint-disable-next-line no-bitwise
      findAction(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyI).run();

      expect(mockOnPrettifyQuery).toHaveBeenCalledTimes(1);
    });

    it('inserts a newline on Shift+Enter', () => {
      addEditorKeyBindings(mockEditor, jest.fn(), jest.fn(), jest.fn());

      // The action receives the focused editor, so the newline lands there rather than in a
      // closed-over reference to this one.
      // eslint-disable-next-line no-bitwise
      findAction(monaco.KeyMod.Shift | monaco.KeyCode.Enter).run(mockEditor);

      expect(mockEditor.trigger).toHaveBeenCalledWith('keyboard', 'type', { text: '\n' });
    });
  });

  describe('addCommentLineAction', () => {
    it('registers a scoped action for Cmd/Ctrl+/, rather than a page-wide command', () => {
      addCommentLineAction(mockEditor, jest.fn());

      expect(mockEditor.addCommand).not.toHaveBeenCalled();
      expect(mockEditor.addAction).toHaveBeenCalledTimes(1);
      expect(mockEditor.addAction).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'esql.commentLine',
          // eslint-disable-next-line no-bitwise
          keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Slash],
        })
      );
    });

    it('toggles the comment on the line when the action runs', () => {
      const onCommentLine = jest.fn();
      addCommentLineAction(mockEditor, onCommentLine);

      (mockEditor.addAction as jest.Mock).mock.calls[0][0].run();

      expect(onCommentLine).toHaveBeenCalledTimes(1);
    });

    it('returns the disposable of the action', () => {
      const disposable = { dispose: jest.fn() };
      (mockEditor.addAction as jest.Mock).mockReturnValueOnce(disposable);

      expect(addCommentLineAction(mockEditor, jest.fn())).toBe(disposable);
    });
  });
});
