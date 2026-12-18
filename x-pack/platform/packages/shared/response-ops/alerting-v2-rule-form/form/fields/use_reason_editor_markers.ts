/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import { i18n } from '@kbn/i18n';
import { monaco } from '@kbn/code-editor';
import { useDebounceFn } from '@kbn/react-hooks';
import type { UnknownVariable } from './find_unknown_variables';
import { findUnknownVariables } from './find_unknown_variables';
import { parseReasonTemplate } from './parse_reason_template';

const MARKERS_OWNER = 'alertingV2ReasonTemplate';
export const UNKNOWN_VARIABLE_CLASS_NAME = 'alertingV2ReasonUnknownVariable';
// Module-level so the object identity is stable across renders: `useDebounceFn` re-creates the
// debounced function whenever its options reference changes.
const MARKERS_DEBOUNCE_OPTIONS = { wait: 300 };

const getUnknownVariableMessage = ({ name, kind }: UnknownVariable): string => {
  switch (kind) {
    case 'column':
      return i18n.translate('xpack.alertingV2.ruleForm.reasonUnknownColumnWarning', {
        defaultMessage: 'The query does not return a column for {name}, so it will be empty.',
        values: { name },
      });
    case 'ruleField':
      return i18n.translate('xpack.alertingV2.ruleForm.reasonUnknownRuleFieldWarning', {
        defaultMessage: '{name} is not a rule field, so it will be empty.',
        values: { name },
      });
    case 'namespace':
      return i18n.translate('xpack.alertingV2.ruleForm.reasonUnknownNamespaceWarning', {
        defaultMessage:
          '{name} will be empty. Read query columns as {dataExample} and rule fields as {ruleExample}.',
        values: { name, dataExample: 'data.<column>', ruleExample: 'rule.name' },
      });
  }
};

/**
 * Marks in the editor what is wrong with the template: the part the engine fails to parse, as an
 * error, or else the variables that will render empty, as warnings that do not block saving. A
 * warning is underlined, with the message in the marker, and the variable is also highlighted so
 * that it stands out.
 */
const setMarkers = (
  model: monaco.editor.ITextModel,
  decorations: monaco.editor.IEditorDecorationsCollection,
  columnNames: readonly string[]
): void => {
  const template = model.getValue();
  const parsed = template.trim() === '' ? undefined : parseReasonTemplate(template);
  if (!parsed || !parsed.valid) {
    decorations.clear();
  }
  if (!parsed) {
    monaco.editor.setModelMarkers(model, MARKERS_OWNER, []);
    return;
  }

  if (parsed.valid) {
    const unknownVariables = findUnknownVariables(template, columnNames);
    monaco.editor.setModelMarkers(
      model,
      MARKERS_OWNER,
      unknownVariables.map((variable) => ({
        severity: monaco.MarkerSeverity.Warning,
        message: getUnknownVariableMessage(variable),
        ...variable.range,
      }))
    );

    decorations.set(
      unknownVariables.map(({ range }) => ({
        range,
        options: {
          inlineClassName: UNKNOWN_VARIABLE_CLASS_NAME,
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      }))
    );
    return;
  }

  // Without a range from the engine, the whole template is marked.
  const { begin, end } = parsed.range ?? { begin: 0, end: template.length };
  const start = model.getPositionAt(begin);
  const finish = model.getPositionAt(end);
  monaco.editor.setModelMarkers(model, MARKERS_OWNER, [
    {
      severity: monaco.MarkerSeverity.Error,
      message: parsed.message,
      startLineNumber: start.lineNumber,
      startColumn: start.column,
      endLineNumber: finish.lineNumber,
      endColumn: finish.column,
    },
  ]);
};

/**
 * Keeps the markers and the highlights of a reason editor up to date. Returns a function that
 * attaches them to an editor and gives back the one that detaches them.
 *
 * They are computed from the model and the columns of the query as they are now, so they are
 * refreshed when the user types and when the columns change. The model is read on every update, so
 * they also follow changes made from outside the editor, like loading a rule.
 */
export const useReasonEditorMarkers = (
  columnNames: readonly string[]
): ((editor: monaco.editor.IStandaloneCodeEditor) => () => void) => {

  const columnNamesRef = useRef<readonly string[]>([]);
  columnNamesRef.current = columnNames;
  const modelRef = useRef<monaco.editor.ITextModel | null>(null);
  const decorationsRef = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);

  const { run: updateMarkers, cancel: cancelMarkers } = useDebounceFn(
    (model: monaco.editor.ITextModel, decorations: monaco.editor.IEditorDecorationsCollection) =>
      setMarkers(model, decorations, columnNamesRef.current),
    MARKERS_DEBOUNCE_OPTIONS
  );

  const columnsKey = columnNames.join('\n');
  useEffect(() => {
    if (modelRef.current && decorationsRef.current) {
      setMarkers(modelRef.current, decorationsRef.current, columnNamesRef.current);
    }
  }, [columnsKey]);

  return (editor) => {
    const model = editor.getModel();
    const decorations = editor.createDecorationsCollection([]);
    modelRef.current = model;
    decorationsRef.current = decorations;
    const contentListener = model
      ? editor.onDidChangeModelContent(() => updateMarkers(model, decorations))
      : undefined;
    if (model) {
      setMarkers(model, decorations, columnNamesRef.current);
    }

    return () => {
      contentListener?.dispose();
      cancelMarkers();
      decorations.clear();
      modelRef.current = null;
      decorationsRef.current = null;
    };
  };
};
