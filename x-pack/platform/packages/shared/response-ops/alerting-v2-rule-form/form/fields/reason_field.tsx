/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef } from 'react';
import { i18n } from '@kbn/i18n';
import { css } from '@emotion/react';
import { EuiFormRow, transparentize, useEuiTheme } from '@elastic/eui';
import { CodeEditor, monaco } from '@kbn/code-editor';
import { Controller, useFormContext, useWatch } from 'react-hook-form';
import { useDebounceFn } from '@kbn/react-hooks';
import { MAX_REASON_TEMPLATE_LENGTH } from '@kbn/alerting-v2-schemas';
import type { FormValues } from '../types';
import { useRuleFormServices } from '../contexts';
import { useQueryColumns } from '../hooks/use_query_columns';
import { getBreachQuery } from '../utils/query_helpers';
import { OPTIONAL_LABEL } from '../optional_field_label';
import { createReasonCompletionProvider } from './reason_completion_provider';
import type { UnknownVariable } from './find_unknown_variables';
import { findUnknownVariables } from './find_unknown_variables';
import { formatReasonTemplateError, parseReasonTemplate } from './parse_reason_template';
import type { ReasonTemplateVariable } from './reason_template_variables';
import { buildReasonTemplateVariables } from './reason_template_variables';

const REASON_ROW_ID = 'ruleV2FormReasonField';
const LIQUID_LANGUAGE_ID = 'liquid';
const EDITOR_HEIGHT = 84;

const EDITOR_OPTIONS = {
  lineNumbers: 'off',
  glyphMargin: false,
  folding: false,
  lineDecorationsWidth: 8,
  lineNumbersMinChars: 0,
  minimap: { enabled: false },
  wordWrap: 'on',
  scrollBeyondLastLine: false,
  overviewRulerLanes: 0,
  automaticLayout: true,
  renderLineHighlight: 'none',
  tabSize: 2,
  // The suggestion list renders outside the editor, so the frame can clip the editor's corners.
  fixedOverflowWidgets: true,
} as const;

export const validateReasonTemplate = (value: string | undefined): string | true => {
  if (!value) return true;
  if (!value.trim()) {
    return i18n.translate('xpack.alertingV2.ruleForm.reasonBlankError', {
      defaultMessage: 'Reason cannot be blank.',
    });
  }
  if (value.length > MAX_REASON_TEMPLATE_LENGTH) {
    return i18n.translate('xpack.alertingV2.ruleForm.reasonTooLongError', {
      defaultMessage: 'Reason cannot exceed {maxLength} characters.',
      values: { maxLength: MAX_REASON_TEMPLATE_LENGTH },
    });
  }
  const parsed = parseReasonTemplate(value);
  if (!parsed.valid) {
    return formatReasonTemplateError(parsed.message);
  }
  return true;
};

const MARKERS_OWNER = 'alertingV2ReasonTemplate';
const UNKNOWN_VARIABLE_CLASS_NAME = 'alertingV2ReasonUnknownVariable';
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

export const ReasonField = () => {
  const { control } = useFormContext<FormValues>();
  const { data } = useRuleFormServices();
  const { euiTheme } = useEuiTheme();
  const query = useWatch<FormValues, 'query'>({ name: 'query' });
  const { data: columns } = useQueryColumns({
    query: getBreachQuery(query),
    search: data.search.search,
    dropNullColumns: false,
  });

  // The markers are computed from the model and the columns of the query as they are now, so they
  // are refreshed when either changes. The editor callbacks read the columns through this ref.
  const columnNames = columns.map(({ name }) => name);
  const columnNamesRef = useRef<string[]>([]);
  columnNamesRef.current = columnNames;
  const modelRef = useRef<monaco.editor.ITextModel | null>(null);
  const decorationsRef = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);

  // The completion provider is registered once per editor and reads this ref on every request, so
  // it always offers the columns of the query as it is now.
  const variablesRef = useRef<ReasonTemplateVariable[]>([]);
  variablesRef.current = buildReasonTemplateVariables(columns);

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

  const handleEditorDidMount = (editor: monaco.editor.IStandaloneCodeEditor) => {
    // `liquid` is shared by every editor of that language, so the provider is scoped to this
    // editor's model and removed with it.
    const provider = monaco.languages.registerCompletionItemProvider(
      LIQUID_LANGUAGE_ID,
      createReasonCompletionProvider({
        getVariables: () => variablesRef.current,
        getModel: () => editor.getModel(),
      })
    );
    // Syntax errors and unknown variables are underlined while the user types. The markers are
    // computed from the model, so they also follow changes made from outside the editor, like
    // loading a rule.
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

    editor.onDidDispose(() => {
      provider.dispose();
      contentListener?.dispose();
      cancelMarkers();
      decorations.clear();
      modelRef.current = null;
      decorationsRef.current = null;
    });
  };

  // The editor is transparent, so the frame gives it the look of the other form controls. It clips
  // the editor to the rounded corners, which is safe because `fixedOverflowWidgets` renders the
  // suggestion list outside the frame.
  const frameCss = css`
    background-color: ${euiTheme.components.forms.background};
    border: ${euiTheme.border.width.thin} solid ${euiTheme.components.forms.border};
    border-radius: ${euiTheme.border.radius.medium};
    overflow: hidden;
    padding-top: ${euiTheme.size.s};

    &:focus-within {
      border-color: ${euiTheme.colors.primary};
    }

    .${UNKNOWN_VARIABLE_CLASS_NAME} {
      background-color: ${transparentize(euiTheme.colors.warning, 0.24)};
      border-radius: 2px;
    }
  `;

  return (
    <Controller
      name="reason.template"
      control={control}
      rules={{ validate: validateReasonTemplate }}
      render={({ field: { value, onChange, onBlur }, fieldState: { error } }) => (
        <EuiFormRow
          id={REASON_ROW_ID}
          label={i18n.translate('xpack.alertingV2.ruleForm.reasonLabel', {
            defaultMessage: 'Reason',
          })}
          labelAppend={OPTIONAL_LABEL}
          helpText={i18n.translate('xpack.alertingV2.ruleForm.reasonHelpText', {
            defaultMessage:
              'Explains why the alert fired. Type {trigger} to insert query columns ({dataExample}) or rule fields ({ruleExample}).',
            values: {
              trigger: '{{',
              dataExample: 'data.<column>',
              ruleExample: 'rule.name',
            },
          })}
          fullWidth
          isInvalid={!!error}
          error={error?.message}
        >
          <div
            css={[
              frameCss,
              error &&
                css`
                  border-color: ${euiTheme.colors.danger};
                `,
            ]}
          >
            <CodeEditor
              languageId={LIQUID_LANGUAGE_ID}
              value={value ?? ''}
              onChange={onChange}
              onBlur={onBlur}
              editorDidMount={handleEditorDidMount}
              height={EDITOR_HEIGHT}
              width="100%"
              placeholder={i18n.translate('xpack.alertingV2.ruleForm.reasonPlaceholder', {
                defaultMessage: 'Example: CPU on {host} was {cpu}%',
                values: { host: '{{ data.host.name }}', cpu: '{{ data.cpu_pct }}' },
              })}
              options={EDITOR_OPTIONS}
              dataTestSubj="ruleReasonInput"
              aria-label={i18n.translate('xpack.alertingV2.ruleForm.reasonAriaLabel', {
                defaultMessage: 'Reason template',
              })}
            />
          </div>
        </EuiFormRow>
      )}
    />
  );
};
