/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { monaco, YAML_LANG_ID } from '@kbn/monaco';
import { BATCHED_CUSTOM_MARKER_OWNER, type YamlValidationResult } from '@kbn/workflows-yaml';
import { z } from '@kbn/zod/v4';
import {
  attachStepFragmentYamlSupport,
  type StepFragmentYamlSupportEditor,
  type StepFragmentYamlSupportInputs,
} from './attach_step_fragment_yaml_support';
import { createMockWorkflowContextRegistry } from '../../../../common/lib/create_workflow_context_registry.mock';
import {
  isStepFragmentModel,
  resolveStepFragmentTarget,
  type StepFragmentTarget,
} from '../../../widgets/workflow_yaml_editor/lib/step_fragment/step_fragment_models';
import type { WorkflowYamlValidationContext } from '../../validate_workflow_yaml/lib/collect_full_workflow_yaml_validation_results';

const mockGetStepSourceRange = jest.fn();
jest.mock('./yaml_mutations', () => {
  const actual = jest.requireActual('./yaml_mutations');
  return {
    ...actual,
    getStepSourceRange: (...args: unknown[]) => {
      mockGetStepSourceRange(...args);
      return actual.getStepSourceRange(...args);
    },
  };
});

const mockCollectFullWorkflowYamlValidationResults = jest.fn().mockResolvedValue([]);
jest.mock('../../validate_workflow_yaml/lib/collect_full_workflow_yaml_validation_results', () => ({
  collectFullWorkflowYamlValidationResults: (...args: unknown[]) =>
    mockCollectFullWorkflowYamlValidationResults(...args),
}));

const BASE_YAML = `name: demo
triggers:
  - type: manual
steps:
  - name: first
    type: console
    with:
      message: hello
  - name: second
    type: http
    with:
      url: https://example.com
`;

const makeResult = (overrides: Partial<YamlValidationResult>): YamlValidationResult =>
  ({
    id: 'r',
    owner: 'step-property-validation',
    ruleId: null,
    severity: 'error',
    message: 'bad',
    startLineNumber: 1,
    startColumn: 1,
    endLineNumber: 1,
    endColumn: 1,
    hoverMessage: null,
    ...overrides,
  }) as unknown as YamlValidationResult;

/** A fake `IStandaloneCodeEditor` exposing just `getModel`/`setModel`/`onDidDispose`. */
const createFakeEditor = (
  initialModel: monaco.editor.ITextModel
): StepFragmentYamlSupportEditor & {
  triggerDispose: () => void;
} => {
  let currentModel: monaco.editor.ITextModel | null = initialModel;
  const listeners = new Set<() => void>();
  return {
    getModel: () => currentModel,
    setModel: ((model: monaco.editor.ITextModel | null) => {
      currentModel = model;
    }) as StepFragmentYamlSupportEditor['setModel'],
    onDidDispose: ((listener: () => void) => {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    }) as StepFragmentYamlSupportEditor['onDidDispose'],
    triggerDispose: () => listeners.forEach((listener) => listener()),
  };
};

describe('attachStepFragmentYamlSupport', () => {
  let inputs: StepFragmentYamlSupportInputs;

  beforeEach(() => {
    jest.useFakeTimers();
    mockCollectFullWorkflowYamlValidationResults.mockReset().mockResolvedValue([]);
    inputs = {
      workflowYaml: BASE_YAML,
      stepName: 'first',
      workflowZodSchema: z.object({}),
      validationContext: {
        registry: createMockWorkflowContextRegistry(),
        workflowZodSchema: z.object({}),
        connectorTypes: { status: 'ready', value: {} },
        connectorsManagementUrl: 'http://test/connectors',
        workflows: { workflows: {}, totalWorkflows: 0 },
        getPropertyHandler: () => null,
        esqlCallbacks: {} as WorkflowYamlValidationContext['esqlCallbacks'],
        isManaged: false,
      },
    };
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('swaps the editor model to a step-fragment model and disposes the original', () => {
    const originalModel = monaco.editor.createModel('name: first\ntype: console\n', YAML_LANG_ID);
    const editor = createFakeEditor(originalModel);

    const handle = attachStepFragmentYamlSupport(editor, () => inputs);

    const fragmentModel = editor.getModel();
    expect(fragmentModel).not.toBe(originalModel);
    expect(fragmentModel).not.toBeNull();
    expect(isStepFragmentModel(fragmentModel!)).toBe(true);
    expect(originalModel.isDisposed()).toBe(true);

    handle.dispose();
  });

  it('resolves the shadow target with the fragment spliced back into the full workflow YAML', () => {
    const originalModel = monaco.editor.createModel(
      'name: first\ntype: console\nwith:\n  message: hi\n',
      YAML_LANG_ID
    );
    const editor = createFakeEditor(originalModel);
    const handle = attachStepFragmentYamlSupport(editor, () => inputs);

    const fragmentModel = editor.getModel()!;
    const target = resolveStepFragmentTarget(fragmentModel);
    expect(target).toBeDefined();
    expect(target?.computed.workflowDefinition?.steps?.[0]).toMatchObject({
      name: 'first',
      type: 'console',
      with: { message: 'hi' },
    });
    expect(target?.computed.workflowDefinition?.steps?.[1]).toMatchObject({ name: 'second' });

    handle.dispose();
  });

  describe('for a trigger', () => {
    const TRIGGER_FRAGMENT = 'type: scheduled\nwith:\n  every: 5m\n';

    it('resolves the shadow target with the fragment spliced back under triggers', () => {
      const editor = createFakeEditor(monaco.editor.createModel(TRIGGER_FRAGMENT, YAML_LANG_ID));
      inputs = { ...inputs, stepName: undefined, triggerIndex: 0 };
      const handle = attachStepFragmentYamlSupport(editor, () => inputs);

      const target = resolveStepFragmentTarget(editor.getModel()!);
      expect(target).toBeDefined();
      expect(target?.computed.workflowDefinition?.triggers?.[0]).toMatchObject({
        type: 'scheduled',
        with: { every: '5m' },
      });
      expect(target?.computed.workflowDefinition?.steps?.[0]).toMatchObject({ name: 'first' });

      handle.dispose();
    });

    it('has no target when neither a step nor a trigger is open', () => {
      const editor = createFakeEditor(monaco.editor.createModel(TRIGGER_FRAGMENT, YAML_LANG_ID));
      inputs = { ...inputs, stepName: undefined, triggerIndex: undefined };
      const handle = attachStepFragmentYamlSupport(editor, () => inputs);

      expect(resolveStepFragmentTarget(editor.getModel()!)).toBeUndefined();

      handle.dispose();
    });

    it('publishes a result inside the trigger, mapped to fragment coordinates', async () => {
      const editor = createFakeEditor(monaco.editor.createModel(TRIGGER_FRAGMENT, YAML_LANG_ID));
      inputs = { ...inputs, stepName: undefined, triggerIndex: 0 };
      const handle = attachStepFragmentYamlSupport(editor, () => inputs);
      const fragmentModel = editor.getModel()!;
      const target = resolveStepFragmentTarget(fragmentModel)!;
      // `every` is the third line of the fragment.
      mockCollectFullWorkflowYamlValidationResults.mockResolvedValue([
        makeResult({
          startLineNumber: target.virtual.startLineNumber + 2,
          startColumn: target.virtual.columnOffset + 3,
          endLineNumber: target.virtual.startLineNumber + 2,
          endColumn: target.virtual.columnOffset + 8,
        }),
      ]);

      handle.revalidate();
      await jest.advanceTimersByTimeAsync(300);

      expect(
        monaco.editor.getModelMarkers({
          resource: fragmentModel.uri,
          owner: BATCHED_CUSTOM_MARKER_OWNER,
        })
      ).toEqual([expect.objectContaining({ startLineNumber: 3, startColumn: 3, endColumn: 8 })]);

      handle.dispose();
    });
  });

  it('publishes a validation result inside the step, mapped to fragment coordinates', async () => {
    const originalModel = monaco.editor.createModel('name: first\ntype: console\n', YAML_LANG_ID);
    const editor = createFakeEditor(originalModel);
    const handle = attachStepFragmentYamlSupport(editor, () => inputs);
    const fragmentModel = editor.getModel()!;

    const target = resolveStepFragmentTarget(fragmentModel);
    expect(target).toBeDefined();
    // Line 1 of the virtual document ('name: first', at the step's own start line).
    mockCollectFullWorkflowYamlValidationResults.mockResolvedValue([
      makeResult({
        startLineNumber: target!.virtual.startLineNumber,
        startColumn: target!.virtual.columnOffset + 1,
        endLineNumber: target!.virtual.startLineNumber,
        endColumn: target!.virtual.columnOffset + 5,
      }),
    ]);

    handle.revalidate();
    await jest.advanceTimersByTimeAsync(300);

    const markers = monaco.editor.getModelMarkers({
      resource: fragmentModel.uri,
      owner: BATCHED_CUSTOM_MARKER_OWNER,
    });
    expect(markers).toEqual([
      expect.objectContaining({ startLineNumber: 1, startColumn: 1, endColumn: 5 }),
    ]);

    handle.dispose();
  });

  describe('when the schema markers of the shadow model arrive after validation ran', () => {
    const attach = () => {
      const originalModel = monaco.editor.createModel('name: first\ntype: console\n', YAML_LANG_ID);
      const editor = createFakeEditor(originalModel);
      const handle = attachStepFragmentYamlSupport(editor, () => inputs);
      const fragmentModel = editor.getModel()!;
      return { handle, fragmentModel, target: resolveStepFragmentTarget(fragmentModel)! };
    };
    const schemaMarkerAt = ({
      virtual: { startLineNumber, columnOffset },
    }: StepFragmentTarget): monaco.editor.IMarkerData => ({
      severity: monaco.MarkerSeverity.Error,
      message: 'Incorrect type. Expected "string".',
      startLineNumber,
      startColumn: columnOffset + 1,
      endLineNumber: startLineNumber,
      endColumn: columnOffset + 5,
    });

    it('shows them without running the custom validations again', async () => {
      const { handle, fragmentModel, target } = attach();
      handle.revalidate();
      await jest.advanceTimersByTimeAsync(300);
      const runs = mockCollectFullWorkflowYamlValidationResults.mock.calls.length;

      monaco.editor.setModelMarkers(target.model, 'yaml', [schemaMarkerAt(target)]);
      await jest.advanceTimersByTimeAsync(300);

      expect(mockCollectFullWorkflowYamlValidationResults).toHaveBeenCalledTimes(runs);
      expect(
        monaco.editor.getModelMarkers({
          resource: fragmentModel.uri,
          owner: BATCHED_CUSTOM_MARKER_OWNER,
        })
      ).toEqual([expect.objectContaining({ startLineNumber: 1, startColumn: 1 })]);

      handle.dispose();
    });

    it('lets monaco know the markers of the fragment changed, which is what draws them', async () => {
      // Monaco draws a squiggle when it is told a model's markers changed, and drops that notice when
      // the markers are set while it is delivering another one: the marker is stored but never drawn.
      const { handle, fragmentModel, target } = attach();
      handle.revalidate();
      await jest.advanceTimersByTimeAsync(300);
      const changed: string[] = [];
      const subscription = monaco.editor.onDidChangeMarkers((uris) =>
        uris.forEach((uri) => changed.push(uri.toString()))
      );

      monaco.editor.setModelMarkers(target.model, 'yaml', [schemaMarkerAt(target)]);
      await jest.advanceTimersByTimeAsync(300);

      expect(changed).toContain(fragmentModel.uri.toString());

      subscription.dispose();
      handle.dispose();
    });

    it('keeps the custom results beside them', async () => {
      const { handle, fragmentModel, target } = attach();
      mockCollectFullWorkflowYamlValidationResults.mockResolvedValue([
        makeResult({
          startLineNumber: target.virtual.startLineNumber + 1,
          startColumn: target.virtual.columnOffset + 1,
          endLineNumber: target.virtual.startLineNumber + 1,
          endColumn: target.virtual.columnOffset + 5,
        }),
      ]);
      handle.revalidate();
      await jest.advanceTimersByTimeAsync(300);

      monaco.editor.setModelMarkers(target.model, 'yaml', [schemaMarkerAt(target)]);
      await jest.advanceTimersByTimeAsync(300);

      const lines = monaco.editor
        .getModelMarkers({ resource: fragmentModel.uri, owner: BATCHED_CUSTOM_MARKER_OWNER })
        .map((marker) => marker.startLineNumber)
        .sort();
      expect(lines).toEqual([1, 2]);

      handle.dispose();
    });

    it('drops a marker whose line changed since it was published, and keeps the others', async () => {
      // monaco-yaml validates a while after the last edit, so until it catches up its markers
      // describe older text.
      const { handle, fragmentModel, target } = attach();
      fragmentModel.setValue('name: first\nty pe: console\n');
      await jest.advanceTimersByTimeAsync(300);
      const onLine = (line: number): monaco.editor.IMarkerData => ({
        ...schemaMarkerAt(target),
        startLineNumber: target.virtual.startLineNumber + line - 1,
        endLineNumber: target.virtual.startLineNumber + line - 1,
      });
      monaco.editor.setModelMarkers(target.model, 'yaml', [onLine(1), onLine(2)]);
      await jest.advanceTimersByTimeAsync(300);
      const markerLines = () =>
        monaco.editor
          .getModelMarkers({ resource: fragmentModel.uri, owner: BATCHED_CUSTOM_MARKER_OWNER })
          .map((marker) => marker.startLineNumber)
          .sort();
      expect(markerLines()).toEqual([1, 2]);

      fragmentModel.setValue('name: first\ntype: console\n');
      await jest.advanceTimersByTimeAsync(300);

      expect(markerLines()).toEqual([1]);

      handle.dispose();
    });
  });

  it('works out where the step is once for the same workflow text', () => {
    const originalModel = monaco.editor.createModel('name: first\ntype: console\n', YAML_LANG_ID);
    const editor = createFakeEditor(originalModel);
    const handle = attachStepFragmentYamlSupport(editor, () => inputs);
    const fragmentModel = editor.getModel()!;
    mockGetStepSourceRange.mockClear();

    resolveStepFragmentTarget(fragmentModel);
    resolveStepFragmentTarget(fragmentModel);
    expect(mockGetStepSourceRange).toHaveBeenCalledTimes(0);

    inputs = { ...inputs, workflowYaml: `${BASE_YAML}# changed\n` };
    resolveStepFragmentTarget(fragmentModel);
    resolveStepFragmentTarget(fragmentModel);
    expect(mockGetStepSourceRange).toHaveBeenCalledTimes(1);

    handle.dispose();
  });

  it('drops a validation result outside the step', async () => {
    const originalModel = monaco.editor.createModel('name: first\ntype: console\n', YAML_LANG_ID);
    const editor = createFakeEditor(originalModel);
    const handle = attachStepFragmentYamlSupport(editor, () => inputs);
    const fragmentModel = editor.getModel()!;

    mockCollectFullWorkflowYamlValidationResults.mockResolvedValue([
      makeResult({ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 5 }), // `name: demo` — outside the step
    ]);

    handle.revalidate();
    await jest.advanceTimersByTimeAsync(300);

    const markers = monaco.editor.getModelMarkers({
      resource: fragmentModel.uri,
      owner: BATCHED_CUSTOM_MARKER_OWNER,
    });
    expect(markers).toEqual([]);

    handle.dispose();
  });

  it('clears markers and the resolved target when the step cannot be located', async () => {
    const originalModel = monaco.editor.createModel('name: first\ntype: console\n', YAML_LANG_ID);
    const editor = createFakeEditor(originalModel);
    const handle = attachStepFragmentYamlSupport(editor, () => inputs);
    const fragmentModel = editor.getModel()!;

    mockCollectFullWorkflowYamlValidationResults.mockResolvedValue([
      makeResult({ startLineNumber: 5, startColumn: 1, endLineNumber: 5, endColumn: 5 }),
    ]);
    handle.revalidate();
    await jest.advanceTimersByTimeAsync(300);
    expect(
      monaco.editor.getModelMarkers({
        resource: fragmentModel.uri,
        owner: BATCHED_CUSTOM_MARKER_OWNER,
      })
    ).not.toEqual([]);

    inputs = { ...inputs, stepName: 'missing-step' };
    handle.revalidate();
    await jest.advanceTimersByTimeAsync(300);

    expect(resolveStepFragmentTarget(fragmentModel)).toBeUndefined();
    expect(
      monaco.editor.getModelMarkers({
        resource: fragmentModel.uri,
        owner: BATCHED_CUSTOM_MARKER_OWNER,
      })
    ).toEqual([]);

    handle.dispose();
  });

  it('unregisters the fragment model and disposes the shadow model on dispose', () => {
    const originalModel = monaco.editor.createModel('name: first\ntype: console\n', YAML_LANG_ID);
    const editor = createFakeEditor(originalModel);
    const handle = attachStepFragmentYamlSupport(editor, () => inputs);
    const fragmentModel = editor.getModel()!;

    const targetBeforeDispose = resolveStepFragmentTarget(fragmentModel);
    expect(targetBeforeDispose).toBeDefined();

    handle.dispose();

    expect(resolveStepFragmentTarget(fragmentModel)).toBeUndefined();
    expect(targetBeforeDispose!.model.isDisposed()).toBe(true);
  });

  it('does nothing when asked to revalidate after it was disposed', async () => {
    const originalModel = monaco.editor.createModel('name: first\ntype: console\n', YAML_LANG_ID);
    const editor = createFakeEditor(originalModel);
    const handle = attachStepFragmentYamlSupport(editor, () => inputs);
    const fragmentModel = editor.getModel()!;
    handle.dispose();
    // What the panel does on close: the editor takes its model with it.
    fragmentModel.dispose();
    const readFragment = jest.spyOn(fragmentModel, 'getValue');

    handle.revalidate();
    await jest.advanceTimersByTimeAsync(300);

    expect(readFragment).not.toHaveBeenCalled();
  });

  it('disposes via the editor-level onDidDispose event, cleaning up the shadow model', () => {
    const originalModel = monaco.editor.createModel('name: first\ntype: console\n', YAML_LANG_ID);
    const editor = createFakeEditor(originalModel);
    attachStepFragmentYamlSupport(editor, () => inputs);
    const fragmentModel = editor.getModel()!;
    const target = resolveStepFragmentTarget(fragmentModel);

    editor.triggerDispose();

    expect(resolveStepFragmentTarget(fragmentModel)).toBeUndefined();
    expect(target!.model.isDisposed()).toBe(true);
  });
});
