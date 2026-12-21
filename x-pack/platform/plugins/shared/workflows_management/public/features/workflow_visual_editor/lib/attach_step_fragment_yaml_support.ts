/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { debounce } from 'lodash';
import { monaco, YAML_LANG_ID } from '@kbn/monaco';
import {
  BATCHED_CUSTOM_MARKER_OWNER,
  filterHighlightableValidationResults,
  type YamlValidationResult,
} from '@kbn/workflows-yaml';
import type { z } from '@kbn/zod/v4';
import { getStepSourceRange, getTriggerSourceRange } from './yaml_mutations';
import type { ComputedData } from '../../../entities/workflows/store/workflow_detail/types';
import { performComputation } from '../../../entities/workflows/store/workflow_detail/utils/computation';
import {
  createStepFragmentModelUri,
  registerStepFragmentModel,
  type StepFragmentTarget,
} from '../../../widgets/workflow_yaml_editor/lib/step_fragment/step_fragment_models';
import {
  buildStepFragmentVirtualYaml,
  mapValidationResultsToFragment,
  type StepFragmentVirtualYaml,
} from '../../../widgets/workflow_yaml_editor/lib/step_fragment/step_fragment_virtual_yaml';
import {
  collectYamlSchemaValidationResults,
  mergeWorkflowYamlValidationResults,
} from '../../change_history/collect_yaml_schema_validation_results';
import {
  collectFullWorkflowYamlValidationResults,
  type WorkflowYamlValidationContext,
} from '../../validate_workflow_yaml/lib/collect_full_workflow_yaml_validation_results';
import { createMarkersAndDecorations } from '../../validate_workflow_yaml/lib/create_yaml_validation_markers_and_decorations';

// Matches the main editor's `workflowComputationMiddleware` debounce (see
// `entities/workflows/store/workflow_detail/middleware.ts`).
const VALIDATION_DEBOUNCE_MS = 250;

export interface StepFragmentYamlSupportInputs {
  readonly workflowYaml: string;
  /** The step the fragment is; set when a step is open. */
  readonly stepName: string | undefined;
  /** The trigger the fragment is (its index in `triggers`); set when a trigger is open. */
  readonly triggerIndex?: number;
  readonly workflowZodSchema: z.ZodSchema;
  readonly validationContext: WorkflowYamlValidationContext;
}

/** What a validation run is about: the shadow document and the YAML document parsed from it. */
interface ResolvedFragmentTarget {
  readonly virtual: StepFragmentVirtualYaml;
  readonly yamlDocument: NonNullable<ComputedData['yamlDocument']>;
}

export interface StepFragmentYamlSupportHandle {
  /** Re-runs validation against the latest `getInputs()` snapshot. */
  readonly revalidate: () => void;
  readonly dispose: () => void;
}

/** The subset of `IStandaloneCodeEditor` this module needs — kept narrow so it's easy to fake in tests. */
export type StepFragmentYamlSupportEditor = Pick<
  monaco.editor.IStandaloneCodeEditor,
  'getModel' | 'setModel' | 'onDidDispose'
>;

/**
 * Wires a step- or trigger-fragment `CodeEditor` (de-indented YAML) so it validates
 * and autocompletes as if it were still nested inside the full workflow YAML:
 *
 * 1. Swaps the editor's model for one with a step-fragment URI, excluded from
 *    the full-workflow JSON schema (see `STEP_FRAGMENT_SCHEMA_FILE_MATCH_EXCLUSION`).
 * 2. Keeps a hidden "shadow" model holding the full workflow YAML with the
 *    live fragment text spliced back into the step's original position.
 *    monaco-yaml validates and autocompletes that model normally.
 * 3. Registers the fragment model so the global completion provider (and this
 *    module's own validation pass) can resolve its shadow target.
 * 4. Runs the same custom + schema validation pipeline as the main editor
 *    against the shadow model, maps results back to fragment coordinates,
 *    and publishes them as markers on the fragment model.
 */
export const attachStepFragmentYamlSupport = (
  editor: StepFragmentYamlSupportEditor,
  getInputs: () => StepFragmentYamlSupportInputs
): StepFragmentYamlSupportHandle => {
  const originalModel = editor.getModel();
  const fragmentModel = monaco.editor.createModel(
    originalModel?.getValue() ?? '',
    YAML_LANG_ID,
    createStepFragmentModelUri()
  );
  editor.setModel(fragmentModel);
  originalModel?.dispose();

  const shadowModel = monaco.editor.createModel('', YAML_LANG_ID);

  let isDisposed = false;
  let lastVirtualYaml: string | undefined;
  let lastComputed: ComputedData | undefined;
  let abortController: AbortController | undefined;
  /** The custom results of the last finished validation, with the target they were run on. */
  let lastCustom:
    | { readonly results: YamlValidationResult[]; readonly target: ResolvedFragmentTarget }
    | undefined;
  /** The shadow text, by line, that monaco-yaml's markers were last published for. */
  let schemaMarkersLines: readonly string[] = [];
  /** The step's or trigger's range for the last workflow text, so a keystroke in the fragment does not re-parse the workflow. */
  let lastRange:
    | {
        readonly workflowYaml: string;
        readonly stepName: string | undefined;
        readonly triggerIndex: number | undefined;
        readonly range: readonly [number, number] | undefined;
      }
    | undefined;

  const getRange = (
    workflowYaml: string,
    stepName: string | undefined,
    triggerIndex: number | undefined
  ) => {
    if (
      lastRange?.workflowYaml !== workflowYaml ||
      lastRange.stepName !== stepName ||
      lastRange.triggerIndex !== triggerIndex
    ) {
      const range = stepName
        ? getStepSourceRange(workflowYaml, stepName)
        : triggerIndex !== undefined
          ? getTriggerSourceRange(workflowYaml, triggerIndex)
          : undefined;
      lastRange = { workflowYaml, stepName, triggerIndex, range };
    }
    return lastRange.range;
  };

  /** Memoized on the virtual YAML text: only re-parses/re-computes when it actually changed. */
  const resolveTarget = (): StepFragmentTarget | undefined => {
    const { workflowYaml, stepName, triggerIndex } = getInputs();
    const range = getRange(workflowYaml, stepName, triggerIndex);
    if (!range) return undefined;
    const virtual = buildStepFragmentVirtualYaml(workflowYaml, range, fragmentModel.getValue());
    if (virtual.yaml !== lastVirtualYaml || !lastComputed) {
      lastVirtualYaml = virtual.yaml;
      lastComputed = performComputation(virtual.yaml);
      if (shadowModel.getValue() !== virtual.yaml) {
        shadowModel.setValue(virtual.yaml);
      }
    }
    return { model: shadowModel, virtual, computed: lastComputed };
  };

  const registration = registerStepFragmentModel(fragmentModel, resolveTarget);

  const publish = (
    results: readonly YamlValidationResult[],
    virtual: StepFragmentVirtualYaml
  ): void => {
    if (isDisposed) return;
    const { markers } = createMarkersAndDecorations(
      mapValidationResultsToFragment(results, virtual)
    );
    monaco.editor.setModelMarkers(fragmentModel, BATCHED_CUSTOM_MARKER_OWNER, markers);
  };

  /**
   * The custom results beside the schema markers monaco-yaml has published for the shadow model so far. Its
   * markers describe the text it last validated, which can be older: a marker is kept only where its lines are
   * unchanged since.
   */
  const publishWithSchemaMarkers = (
    customResults: YamlValidationResult[],
    { virtual, yamlDocument }: ResolvedFragmentTarget
  ): void => {
    const lines = shadowModel.getLinesContent();
    const isUnchanged = (line: number) => lines[line - 1] === schemaMarkersLines[line - 1];
    const schemaResults = collectYamlSchemaValidationResults(
      shadowModel,
      yamlDocument,
      getInputs().workflowZodSchema
    ).filter(
      ({ startLineNumber, endLineNumber }) =>
        isUnchanged(startLineNumber) && isUnchanged(endLineNumber)
    );
    const merged = mergeWorkflowYamlValidationResults(customResults, schemaResults);
    publish(filterHighlightableValidationResults(merged), virtual);
  };

  const runValidation = async (): Promise<void> => {
    if (isDisposed) return;
    abortController?.abort();
    lastCustom = undefined;
    const target = resolveTarget();
    if (!target) {
      monaco.editor.setModelMarkers(fragmentModel, BATCHED_CUSTOM_MARKER_OWNER, []);
      return;
    }
    const { computed, virtual } = target;
    if (!computed.yamlDocument || !computed.yamlLineCounter) {
      monaco.editor.setModelMarkers(fragmentModel, BATCHED_CUSTOM_MARKER_OWNER, []);
      return;
    }

    const controller = new AbortController();
    abortController = controller;
    const { validationContext } = getInputs();

    try {
      const customResults = await collectFullWorkflowYamlValidationResults({
        yamlString: virtual.yaml,
        model: shadowModel,
        yamlDocument: computed.yamlDocument,
        lineCounter: computed.yamlLineCounter,
        workflowLookup: computed.workflowLookup,
        workflowGraph: computed.workflowGraph,
        workflowDefinition: computed.workflowDefinition ?? undefined,
        graphBuildError: computed.graphBuildError,
        context: { ...validationContext, signal: controller.signal },
      });
      if (controller.signal.aborted || isDisposed) return;

      const resolved = { virtual, yamlDocument: computed.yamlDocument };
      lastCustom = { results: customResults, target: resolved };
      publishWithSchemaMarkers(customResults, resolved);
    } catch {
      if (!controller.signal.aborted && !isDisposed) {
        publish([], virtual);
      }
    }
  };

  const debouncedValidate = debounce(() => void runValidation(), VALIDATION_DEBOUNCE_MS);

  const contentListener = fragmentModel.onDidChangeContent(() => debouncedValidate());
  // monaco-yaml's own ('yaml'-owner) schema markers for the shadow model arrive
  // asynchronously from its worker, after `runValidation` has already read an
  // empty set. Read them again beside the custom results of that run, which do not
  // depend on them; while a run is under way it reads them itself when it ends.
  const markersListener = monaco.editor.onDidChangeMarkers((uris) => {
    if (!uris.some((uri) => uri.toString() === shadowModel.uri.toString())) return;
    // monaco-yaml publishes only a result whose model version is still current, so this is the text it is for.
    schemaMarkersLines = shadowModel.getLinesContent();
    // Setting markers while monaco delivers this event makes it drop the notice of the new ones: they are
    // stored but never drawn, until the next change. So publish once the event is delivered.
    queueMicrotask(() => {
      if (isDisposed || !lastCustom || lastCustom.target.virtual.yaml !== shadowModel.getValue()) {
        return;
      }
      publishWithSchemaMarkers(lastCustom.results, lastCustom.target);
    });
  });

  void runValidation();

  function dispose(): void {
    if (isDisposed) return;
    isDisposed = true;
    debouncedValidate.cancel();
    abortController?.abort();
    contentListener.dispose();
    markersListener.dispose();
    disposeListener.dispose();
    registration.dispose();
    shadowModel.dispose();
  }

  const disposeListener = editor.onDidDispose(dispose);

  return {
    revalidate: () => void runValidation(),
    dispose,
  };
};
