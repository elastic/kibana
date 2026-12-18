/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux-v7';
import { monaco } from '@kbn/code-editor';
import {
  BATCHED_CUSTOM_MARKER_OWNER,
  validationResultsFingerprint,
  type YamlValidationResult,
} from '@kbn/workflows-yaml';
import { collectFullWorkflowYamlValidationResults } from './collect_full_workflow_yaml_validation_results';
import { createMarkersAndDecorations } from './create_yaml_validation_markers_and_decorations';
import {
  getWorkflowYamlValidationContextError,
  useWorkflowYamlValidationContext,
} from './use_workflow_yaml_validation_context';
import { selectIsWorkflowTab, selectYamlComputed } from '../../../entities/workflows/store';

export interface UseYamlValidationResult {
  error: Error | null;
  isLoading: boolean;
  /** Custom validation results (source of truth for accordion; avoids interceptor timing issues) */
  validationResults: YamlValidationResult[];
}

/**
 * Validates the computed workflow and writes the markers and decorations to the editor's model.
 * `isModelCurrent` is false while the model still holds older text than the store (a hidden editor
 * catches up after a pause): markers written then would be wiped when it does, and nothing would
 * validate again. Validation waits and runs once the model is current.
 */
export function useYamlValidation(
  editor: monaco.editor.IStandaloneCodeEditor | null,
  isModelCurrent = true
): UseYamlValidationResult {
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [validationResults, setValidationResults] = useState<YamlValidationResult[]>([]);
  const lastFingerprintRef = useRef<string>('');
  const setStableValidationResults = useCallback((results: YamlValidationResult[]) => {
    const fingerprint = validationResultsFingerprint(results);
    if (fingerprint !== lastFingerprintRef.current) {
      lastFingerprintRef.current = fingerprint;
      setValidationResults(results);
    }
  }, []);
  const decorationsCollection = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const {
    yamlString,
    yamlDocument,
    workflowLookup,
    workflowGraph,
    workflowDefinition,
    graphBuildError,
    yamlLineCounter: lineCounter,
  } = useSelector(selectYamlComputed) ?? {};
  const isWorkflowTab = useSelector(selectIsWorkflowTab);
  const validationContext = useWorkflowYamlValidationContext();

  useEffect(() => {
    const esqlAbortController = new AbortController();
    // The cleanup of the previous run has already stopped a validation of the older text.
    if (!isModelCurrent) {
      return undefined;
    }

    async function validateYaml() {
      if (!editor) {
        return;
      }

      const model = editor.getModel();
      if (!model) {
        return;
      }

      if (!isWorkflowTab) {
        // Drop markers on the execution snapshot. Keep the last workflow-tab results so
        // opening an execution does not report the saved workflow as valid.
        if (decorationsCollection.current) {
          decorationsCollection.current.clear();
        }
        monaco.editor.setModelMarkers(model, BATCHED_CUSTOM_MARKER_OWNER, []);
        setIsLoading(false);
        setError(null);
        return;
      }

      if (yamlString === undefined || !yamlDocument || !lineCounter) {
        setStableValidationResults([]);
        setIsLoading(false);
        setError(yamlDocument ? null : new Error('Error validating: Yaml document is not loaded'));
        return;
      }

      if (validationContext.connectorTypes.status === 'loading') {
        // Connector types gate connector-id validation, so stale results would
        // outlive the run that produced them. Change-history clears the same way.
        if (decorationsCollection.current) {
          decorationsCollection.current.clear();
        }
        monaco.editor.setModelMarkers(model, BATCHED_CUSTOM_MARKER_OWNER, []);
        setStableValidationResults([]);
        setIsLoading(true);
        setError(null);
        return;
      }

      setIsLoading(true);
      setError(null);
      const validationContextError = getWorkflowYamlValidationContextError(validationContext);

      try {
        const results = await collectFullWorkflowYamlValidationResults({
          yamlString,
          model,
          yamlDocument,
          lineCounter,
          workflowLookup: workflowLookup ?? undefined,
          workflowGraph: workflowGraph ?? undefined,
          workflowDefinition: workflowDefinition ?? undefined,
          graphBuildError,
          context: {
            ...validationContext,
            signal: esqlAbortController.signal,
          },
        });

        if (esqlAbortController.signal.aborted) {
          return;
        }

        const { markers, decorations } = createMarkersAndDecorations(results);

        if (decorationsCollection.current) {
          decorationsCollection.current.clear();
        }
        decorationsCollection.current = editor.createDecorationsCollection(decorations);

        setStableValidationResults(results);
        setIsLoading(false);
        monaco.editor.setModelMarkers(model, BATCHED_CUSTOM_MARKER_OWNER, markers);
        setError(validationContextError);
      } catch (validationError) {
        if (esqlAbortController.signal.aborted) {
          return;
        }

        if (decorationsCollection.current) {
          decorationsCollection.current.clear();
        }
        monaco.editor.setModelMarkers(model, BATCHED_CUSTOM_MARKER_OWNER, []);
        setStableValidationResults([]);
        setIsLoading(false);
        setError(
          validationError instanceof Error ? validationError : new Error(String(validationError))
        );
      }
    }

    validateYaml();

    return () => {
      esqlAbortController.abort();
    };
  }, [
    editor,
    lineCounter,
    yamlString,
    workflowDefinition,
    workflowGraph,
    graphBuildError,
    yamlDocument,
    isWorkflowTab,
    isModelCurrent,
    workflowLookup,
    validationContext,
    setStableValidationResults,
  ]);

  return {
    error,
    isLoading,
    validationResults,
  };
}
