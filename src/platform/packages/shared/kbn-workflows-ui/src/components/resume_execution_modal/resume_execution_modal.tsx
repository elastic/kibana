/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  EuiButton,
  EuiButtonGroup,
  EuiFlexGroup,
  EuiFlexItem,
  euiFontSize,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/react';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { CodeEditor, jsonDefaults, type monaco } from '@kbn/code-editor';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { StepContext } from '@kbn/workflows';
import type { JsonModelSchemaType } from '@kbn/workflows/spec/schema/common/json_model_schema';
import type { FormUi } from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';
import { z } from '@kbn/zod/v4';
import { workflowsEditorChromeOverrides } from '../../lib/workflow_monaco_layout_options';
import { WorkflowForm } from '../workflow_form';

export interface ContextOverrideData {
  stepContext: Partial<StepContext>;
  schema: z.ZodType;
  /** Original JSON Schema (avoids lossy Zod → JSON Schema round-trip for Monaco validation) */
  rawJsonSchema?: JsonModelSchemaType;
}

const DEFAULT_SCHEMA = z.object({}).catchall(z.unknown());
const SCHEMA_URI = 'inmemory://schemas/resume-execution-json-editor-schema';
// The fields get 576px, the field width of the standalone form page, after the body padding.
const RESUME_MODAL_WIDTH = 624;
const RESUME_BODY_HEIGHT = 500;

/**
 * JSON Schema `required` means each listed property must exist on the instance.
 * Monaco's JSON dialect enforces that even when a property also declares `default`.
 * Zod's `.default(...)` fills missing keys during `safeParse`, so we check `required`
 * explicitly to keep the Resume button aligned with editor diagnostics.
 */
const parsedObjectHasRequiredJsonSchemaKeys = (
  parsed: unknown,
  rawJsonSchema: JsonModelSchemaType | undefined
): boolean => {
  const required = rawJsonSchema?.required;
  if (!Array.isArray(required) || required.length === 0) {
    return true;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return false;
  }
  const record = parsed as Record<string, unknown>;
  return required.every(
    (key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(record, key)
  );
};

/** Answer the schema as a form, with the JSON editor one click away. Without it the modal is the JSON editor. */
export interface ResumeExecutionForm {
  /** Layout hints for the form. */
  readonly ui?: FormUi;
}

type ResumeView = 'form' | 'json';

const isResumeView = (id: string): id is ResumeView => id === 'form' || id === 'json';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export interface ResumeExecutionModalProps {
  resumeMessage?: string;
  /** Opts in to the form; the manual run modal shares this component and stays JSON. */
  form?: ResumeExecutionForm;
  initialcontextOverride?: ContextOverrideData;
  onSubmit?: (params: { stepInputs: Record<string, unknown> }) => void;
  onClose: () => void;
  /** When true, renders the submit button as a "Run" button (success color, play icon) instead of "Resume" */
  useRunButton?: boolean;
  title?: string;
  submitLabel?: string;
}

export const ResumeExecutionModal: React.FC<ResumeExecutionModalProps> = ({
  resumeMessage,
  initialcontextOverride,
  form,
  onSubmit,
  onClose,
  useRunButton = false,
  title,
  submitLabel,
}) => {
  const { euiTheme, colorMode, modifications, highContrastMode } = useEuiTheme();
  const modalTitleId = useGeneratedHtmlId();

  const descriptionStyle = useMemo(
    () =>
      css({
        ...euiFontSize({ euiTheme, colorMode, modifications, highContrastMode }, 's'),
        fontWeight: 'normal',
      }),
    [euiTheme, colorMode, modifications, highContrastMode]
  );

  const [inputsJson, setInputsJson] = useState<string>(
    initialcontextOverride?.stepContext != null
      ? JSON.stringify(initialcontextOverride.stepContext, null, 2)
      : '{}'
  );
  const isResumePayloadValid = useMemo(() => {
    try {
      const parsed: unknown = JSON.parse(inputsJson);
      if (!parsedObjectHasRequiredJsonSchemaKeys(parsed, initialcontextOverride?.rawJsonSchema)) {
        return false;
      }
      const schema = initialcontextOverride?.schema;
      if (schema) {
        return schema.safeParse(parsed).success;
      }
      return true;
    } catch {
      return false;
    }
  }, [inputsJson, initialcontextOverride?.schema, initialcontextOverride?.rawJsonSchema]);

  const jsonSchema = useMemo(() => {
    if (initialcontextOverride?.rawJsonSchema) {
      return initialcontextOverride.rawJsonSchema;
    }
    const schema = initialcontextOverride?.schema ?? DEFAULT_SCHEMA;
    return z.toJSONSchema(schema, { target: 'draft-7' });
  }, [initialcontextOverride?.rawJsonSchema, initialcontextOverride?.schema]);

  // Runs on every mount: the form view unmounts the editor, and the next one gets a new model
  // whose URI the schema has to match.
  const handleMount = useCallback(
    (editor: monaco.editor.IStandaloneCodeEditor) => {
      try {
        const currentModel = editor.getModel();
        jsonDefaults.setDiagnosticsOptions({
          validate: true,
          allowComments: false,
          enableSchemaRequest: false,
          schemas: [
            {
              uri: SCHEMA_URI,
              fileMatch: [currentModel?.uri.toString() ?? ''],
              schema: jsonSchema as Record<string, unknown>,
            },
          ],
        });
      } catch {
        // Monaco setup failed - fall back to basic JSON editing
      }
    },
    [jsonSchema]
  );

  // Which view holds an answer the other has not seen yet; an untouched view never overwrites one.
  const unsyncedView = useRef<ResumeView | undefined>(undefined);

  const handleInputChange = useCallback((value: string) => {
    unsyncedView.current = 'json';
    setInputsJson(value);
  }, []);

  const handleSubmit = useCallback(() => {
    if (onSubmit) {
      onSubmit({ stepInputs: JSON.parse(inputsJson) });
    }
  }, [onSubmit, inputsJson]);

  const formSchema = initialcontextOverride?.rawJsonSchema;
  const hasForm = form !== undefined && formSchema !== undefined;
  const [view, setView] = useState<ResumeView>('form');
  const [formData, setFormData] = useState<Record<string, unknown>>({});
  const formId = useGeneratedHtmlId({ prefix: 'workflowResumeForm' });
  const showForm = hasForm && view === 'form';

  // The form sits on the plain background, the JSON editor on the subdued one.
  const modalBodyStyle = useMemo(
    () =>
      css({
        backgroundColor: showForm
          ? euiTheme.colors.backgroundBasePlain
          : euiTheme.colors.backgroundBaseSubdued,
        borderTop: `1px solid ${euiTheme.colors.borderBasePlain}`,
        borderBottom: `1px solid ${euiTheme.colors.borderBasePlain}`,
      }),
    [euiTheme, showForm]
  );

  const jsonAsObject = useMemo((): Record<string, unknown> | undefined => {
    try {
      const parsed: unknown = JSON.parse(inputsJson);
      return isRecord(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }, [inputsJson]);

  const handleFormChange = useCallback((values: Record<string, unknown>) => {
    unsyncedView.current = 'form';
    setFormData(values);
  }, []);

  // The two views hold one answer: what was typed in one is what the other opens with. A view
  // nobody typed in keeps what it had, so the JSON sample survives a look at the form.
  const handleViewChange = useCallback(
    (next: ResumeView) => {
      if (next === 'json' && unsyncedView.current === 'form') {
        setInputsJson(JSON.stringify(formData, null, 2));
        unsyncedView.current = undefined;
      } else if (next === 'form' && unsyncedView.current === 'json' && jsonAsObject) {
        setFormData(jsonAsObject);
        unsyncedView.current = undefined;
      }
      setView(next);
    },
    [formData, jsonAsObject]
  );

  const handleFormSubmit = useCallback(
    (values: Record<string, unknown>) => onSubmit?.({ stepInputs: values }),
    [onSubmit]
  );

  return (
    <EuiModal
      aria-labelledby={modalTitleId}
      maxWidth={false}
      // One size for both views, so the Form/JSON switch does not move under the cursor.
      css={{ width: RESUME_MODAL_WIDTH }}
      onClose={onClose}
      data-test-subj="workflowResumeExecutionModal"
    >
      <EuiModalHeader data-test-subj="workflowResumeHeader">
        <EuiModalHeaderTitle id={modalTitleId}>
          <EuiFlexGroup direction="column" gutterSize="xs">
            <EuiFlexItem>
              {title ?? (
                <FormattedMessage
                  id="workflowsUi.resumeExecutionModal.title"
                  defaultMessage="Provide action"
                />
              )}
            </EuiFlexItem>
            <EuiFlexItem css={descriptionStyle}>
              {resumeMessage ?? (
                <FormattedMessage
                  id="workflowsUi.resumeExecutionModal.description"
                  defaultMessage="Provide input to resume the workflow."
                />
              )}
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiModalHeaderTitle>
        {hasForm ? (
          <EuiButtonGroup
            legend={i18n.translate('workflowsUi.resumeExecutionModal.viewLegend', {
              defaultMessage: 'How to answer',
            })}
            buttonSize="compressed"
            idSelected={view}
            onChange={(id) => {
              if (isResumeView(id)) handleViewChange(id);
            }}
            options={[
              {
                id: 'form',
                label: i18n.translate('workflowsUi.resumeExecutionModal.formView', {
                  defaultMessage: 'Form',
                }),
                'data-test-subj': 'workflowResumeViewForm',
                // A JSON answer that is not an object has no form to open in.
                isDisabled: view === 'json' && jsonAsObject === undefined,
              },
              {
                id: 'json',
                label: i18n.translate('workflowsUi.resumeExecutionModal.jsonView', {
                  defaultMessage: 'JSON',
                }),
                'data-test-subj': 'workflowResumeViewJson',
              },
            ]}
            data-test-subj="workflowResumeViewToggle"
          />
        ) : null}
      </EuiModalHeader>
      <EuiModalBody css={modalBodyStyle} data-test-subj="workflowResumeBody">
        {showForm ? (
          <div
            css={{
              height: RESUME_BODY_HEIGHT,
              overflowY: 'auto',
              paddingTop: euiTheme.size.l,
              paddingBottom: euiTheme.size.l,
            }}
            data-test-subj="workflowResumeForm"
          >
            <WorkflowForm
              schema={formSchema}
              ui={form?.ui}
              formData={formData}
              onChange={handleFormChange}
              onSubmit={handleFormSubmit}
              formId={formId}
              hideSubmit
              unsupportedPattern="native"
            />
          </div>
        ) : (
          <CodeEditor
            languageId="json"
            value={inputsJson}
            width="100%"
            height={RESUME_BODY_HEIGHT}
            editorDidMount={handleMount}
            onChange={handleInputChange}
            dataTestSubj="workflow-resume-json-editor"
            overflowWidgetsContainerZIndexOverride={6001}
            chromeOverrides={workflowsEditorChromeOverrides}
            options={{
              language: 'json',
              fixedOverflowWidgets: true,
              lineNumbersMinChars: 2,
              automaticLayout: true,
              fontSize: 12,
              minimap: {
                enabled: false,
              },
              overviewRulerBorder: false,
              scrollbar: {
                alwaysConsumeMouseWheel: false,
              },
              scrollBeyondLastLine: false,
              wordWrap: 'on',
              wrappingIndent: 'indent',
              hover: {
                enabled: 'on',
              },
            }}
          />
        )}
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButton
          {...(showForm ? { type: 'submit', form: formId } : { onClick: handleSubmit })}
          disabled={!showForm && !isResumePayloadValid}
          color={useRunButton ? 'success' : 'primary'}
          fill={!useRunButton}
          iconType={useRunButton ? 'play' : 'check'}
          size="s"
          data-test-subj="workflowSubmitResume"
        >
          {submitLabel ??
            (useRunButton ? (
              <FormattedMessage id="workflowsUi.resumeExecutionModal.runBtn" defaultMessage="Run" />
            ) : (
              <FormattedMessage
                id="workflowsUi.resumeExecutionModal.resumeBtn"
                defaultMessage="Resume"
              />
            ))}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
};
