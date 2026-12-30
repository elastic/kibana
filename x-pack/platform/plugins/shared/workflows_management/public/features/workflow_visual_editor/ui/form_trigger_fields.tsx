/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFieldText, EuiFormRow, EuiSpacer, EuiText, EuiTextArea, EuiTitle } from '@elastic/eui';
import React from 'react';
import { i18n } from '@kbn/i18n';
import { FormQuestionsField } from './form_questions_field';
import type { FormDefinition } from '../../../shared/ui/schema_property_builder';

const asText = (value: unknown): string => (typeof value === 'string' ? value : '');

export interface FormTriggerFieldsProps {
  /** The form trigger as the YAML has it. */
  readonly value: Record<string, unknown> | undefined;
  readonly readOnly?: boolean;
  readonly onTitleChange: (title: string) => void;
  readonly onDescriptionChange: (description: string) => void;
  readonly onFormChange: (definition: FormDefinition) => void;
  /** The steps that read the answer named so, to ask before a removal or a rename breaks them. */
  readonly findAnswerReferences?: (name: string) => string[];
  /** Opens the form as YAML, when the question editor cannot take it as it is. */
  readonly onEditJson: () => void;
}

/** What a form trigger asks of its author: a title, a description, and the questions of the form. */
export const FormTriggerFields = ({
  value,
  readOnly = false,
  onTitleChange,
  onDescriptionChange,
  onFormChange,
  findAnswerReferences,
  onEditJson,
}: FormTriggerFieldsProps) => {
  const title = asText(value?.title);
  return (
    <div
      data-test-subj="workflowTriggerConfigPanelPage"
      css={{ display: 'flex', flexDirection: 'column', gap: 16 }}
    >
      <EuiFormRow
        label={i18n.translate('workflows.formTriggerFields.titleLabel', {
          defaultMessage: 'Title',
        })}
        helpText={i18n.translate('workflows.formTriggerFields.titleHelp', {
          defaultMessage: 'The heading of the form.',
        })}
        isInvalid={title.trim() === ''}
        error={i18n.translate('workflows.formTriggerFields.titleRequired', {
          defaultMessage: 'A form needs a title.',
        })}
        fullWidth
      >
        <EuiFieldText
          compressed
          fullWidth
          value={title}
          isInvalid={title.trim() === ''}
          readOnly={readOnly}
          onChange={(e) => onTitleChange(e.target.value)}
          data-test-subj="workflowTriggerConfigPageTitle"
        />
      </EuiFormRow>
      <EuiFormRow
        label={i18n.translate('workflows.formTriggerFields.descriptionLabel', {
          defaultMessage: 'Description',
        })}
        labelAppend={
          <EuiText size="xs" color="subdued">
            {i18n.translate('workflows.formTriggerFields.optional', { defaultMessage: 'Optional' })}
          </EuiText>
        }
        fullWidth
      >
        <EuiTextArea
          compressed
          fullWidth
          rows={3}
          value={asText(value?.description)}
          readOnly={readOnly}
          onChange={(e) => onDescriptionChange(e.target.value)}
          data-test-subj="workflowTriggerConfigPageDescription"
        />
      </EuiFormRow>
      <FormQuestionsField
        label={i18n.translate('workflows.formTriggerFields.formLabel', {
          defaultMessage: 'Form',
        })}
        description={i18n.translate('workflows.formTriggerFields.formHelp', {
          defaultMessage: 'The questions a visitor answers. Steps read the answers as {reference}.',
          values: { reference: 'form.inputs.<name>' },
        })}
        schema={value?.inputs}
        ui={value?.ui}
        readOnly={readOnly}
        onChange={onFormChange}
        findReferencingSteps={findAnswerReferences}
        onEditJson={onEditJson}
        data-test-subj="workflowTriggerConfigForm"
      />
    </div>
  );
};

/** The form heading as a visitor sees it, above the questions. */
export const FormPreviewHeader = ({
  title,
  description,
}: {
  readonly title: unknown;
  readonly description: unknown;
}) => {
  const heading = asText(title).trim();
  const text = asText(description).trim();
  if (!heading && !text) return null;
  return (
    <>
      {heading ? (
        <EuiTitle size="m">
          <h2 data-test-subj="workflowFormPreviewTitle">{heading}</h2>
        </EuiTitle>
      ) : null}
      {text ? (
        <EuiText size="s" color="subdued" data-test-subj="workflowFormPreviewDescription">
          <p css={{ whiteSpace: 'pre-wrap' }}>{text}</p>
        </EuiText>
      ) : null}
      <EuiSpacer size="m" />
    </>
  );
};

/** What a form always shows under its questions, whatever the author wrote. */
export const FormPreviewFooter = () => (
  <EuiText size="xs" color="subdued" textAlign="center" data-test-subj="workflowFormPreviewNotice">
    <p>
      {i18n.translate('workflows.formPreview.noticeAuthor', {
        defaultMessage: 'A user of this Elastic deployment made this form, not Elastic.',
      })}
      <br />
      {i18n.translate('workflows.formPreview.noticeWarning', {
        defaultMessage: 'Do not use it to send passwords or sensitive personal information.',
      })}
    </p>
    <p>
      {i18n.translate('workflows.formPreview.poweredBy', { defaultMessage: 'Powered by Elastic' })}
    </p>
  </EuiText>
);
