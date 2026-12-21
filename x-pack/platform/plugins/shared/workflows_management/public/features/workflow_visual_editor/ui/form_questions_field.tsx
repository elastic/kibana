/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonEmpty, EuiFormRow, EuiPanel, EuiText } from '@elastic/eui';
import { isEqual } from 'lodash';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { i18n } from '@kbn/i18n';
import {
  definitionToForm,
  type FormDefinition,
  formToDefinition,
  isFormEditable,
  type SchemaPropertyField,
  SchemaPropertyList,
} from '../../../shared/ui/schema_property_builder';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const toFields = (schema: unknown, ui: unknown): SchemaPropertyField[] => {
  const fields = definitionToForm(schema, ui);
  return fields === 'unsupported' ? [] : fields;
};

// What the step holds, as the YAML gives it back: no `undefined` entries, which a write leaves out.
const normalized = (schema: unknown, ui: unknown): unknown =>
  JSON.parse(JSON.stringify({ schema: schema ?? null, ui: ui ?? null }));

export interface FormQuestionsFieldProps {
  readonly label: string;
  readonly description?: string;
  /** The `schema` / `inputs` and the layout hints (`ui`) of the form, as they stand in the step. */
  readonly schema: unknown;
  readonly ui: unknown;
  readonly readOnly?: boolean;
  /** Every edit, as the two documents to write. */
  readonly onChange: (definition: FormDefinition) => void;
  /** The steps that read the answer named so, to ask before a removal or a rename breaks them. */
  readonly findReferencingSteps?: (name: string) => string[];
  /** Opens the questions as JSON, when the question editor cannot take them as they are. */
  readonly onEditJson: () => void;
  readonly 'data-test-subj': string;
}

/**
 * The questions of a form, edited where they are: one card per question, and a button to add one.
 * Edits are written straight to the step, like any other field.
 */
export const FormQuestionsField = ({
  label,
  description,
  schema,
  ui,
  readOnly = false,
  onChange,
  findReferencingSteps,
  onEditJson,
  'data-test-subj': dataTestSubj,
}: FormQuestionsFieldProps) => {
  const editable = useMemo(() => isFormEditable(schema, ui), [schema, ui]);
  const [fields, setFields] = useState<SchemaPropertyField[]>(() => toFields(schema, ui));
  // The step's `ui` as it is now: what a write keeps of it (an order, the submit text).
  const uiRef = useRef(ui);
  uiRef.current = ui;
  // What the questions were last drawn from or written as. The step changing to anything else (a
  // reset, an undo, an edit in the YAML tab) redraws them; the step answering our own write does not.
  const syncedRef = useRef<unknown>(undefined);
  if (syncedRef.current === undefined) syncedRef.current = normalized(schema, ui);

  useEffect(() => {
    const incoming = normalized(schema, ui);
    if (isEqual(incoming, syncedRef.current)) return;
    syncedRef.current = incoming;
    setFields(toFields(schema, ui));
  }, [schema, ui]);

  const handleFieldsChange = useCallback(
    (next: readonly SchemaPropertyField[]) => {
      setFields([...next]);
      const definition = formToDefinition(
        next,
        isRecord(uiRef.current) ? uiRef.current : undefined
      );
      syncedRef.current = normalized(definition.schema, definition.ui);
      onChange(definition);
    },
    [onChange]
  );

  const questions = (
    <SchemaPropertyList
      mode="form"
      properties={fields}
      onChange={handleFieldsChange}
      findReferencingSteps={findReferencingSteps}
      readOnly={readOnly}
      dataTestSubjPrefix="workflowFormQuestion"
      emptyTitle={i18n.translate('workflows.formQuestionsField.emptyTitle', {
        defaultMessage: 'No questions yet',
      })}
      emptyBody={i18n.translate('workflows.formQuestionsField.emptyBody', {
        defaultMessage:
          'Add the questions the person answers. Without any, they only see the message and a button.',
      })}
      addButtonLabel={i18n.translate('workflows.formQuestionsField.addQuestion', {
        defaultMessage: 'Add question',
      })}
    />
  );

  return (
    <EuiFormRow label={label} helpText={description} fullWidth data-test-subj={dataTestSubj}>
      <EuiPanel hasBorder hasShadow={false} paddingSize="s">
        {editable ? (
          questions
        ) : (
          <>
            <EuiText size="xs" color="subdued" data-test-subj={`${dataTestSubj}-jsonHint`}>
              {isRecord(schema) || schema == null
                ? i18n.translate('workflows.formQuestionsField.jsonHint', {
                    defaultMessage:
                      'It uses options the question editor does not cover, so it opens as JSON.',
                  })
                : i18n.translate('workflows.formQuestionsField.notAMapping', {
                    defaultMessage: 'Defined as text or a reference. Edit it as JSON.',
                  })}
            </EuiText>
            <EuiButtonEmpty
              size="s"
              iconType="code"
              // A disabled step form makes native buttons inert, and looking at the questions is
              // not editing them; a link is not one of them.
              {...(readOnly
                ? {
                    href: '#',
                    onClick: (event: React.MouseEvent) => {
                      event.preventDefault();
                      onEditJson();
                    },
                  }
                : { onClick: onEditJson })}
              data-test-subj={`${dataTestSubj}-editJson`}
            >
              {readOnly
                ? i18n.translate('workflows.formQuestionsField.viewJson', {
                    defaultMessage: 'View as JSON',
                  })
                : i18n.translate('workflows.formQuestionsField.editJson', {
                    defaultMessage: 'Edit as JSON',
                  })}
            </EuiButtonEmpty>
          </>
        )}
      </EuiPanel>
    </EuiFormRow>
  );
};
