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

const asText = (value: unknown): string => (typeof value === 'string' ? value : '');

export interface PageTriggerFieldsProps {
  /** The page trigger as the YAML has it. */
  readonly value: Record<string, unknown> | undefined;
  readonly readOnly?: boolean;
  readonly onTitleChange: (title: string) => void;
  readonly onDescriptionChange: (description: string) => void;
  readonly onEditForm: () => void;
}

/** What a page trigger asks of its author: a title, a description, and the questions of the form. */
export const PageTriggerFields = ({
  value,
  readOnly = false,
  onTitleChange,
  onDescriptionChange,
  onEditForm,
}: PageTriggerFieldsProps) => {
  const title = asText(value?.title);
  return (
    <div
      data-test-subj="workflowTriggerConfigPanelPage"
      css={{ display: 'flex', flexDirection: 'column', gap: 16 }}
    >
      <EuiFormRow
        label={i18n.translate('workflows.pageTriggerFields.titleLabel', {
          defaultMessage: 'Title',
        })}
        helpText={i18n.translate('workflows.pageTriggerFields.titleHelp', {
          defaultMessage: 'The heading of the page.',
        })}
        isInvalid={title.trim() === ''}
        error={i18n.translate('workflows.pageTriggerFields.titleRequired', {
          defaultMessage: 'A page needs a title.',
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
        label={i18n.translate('workflows.pageTriggerFields.descriptionLabel', {
          defaultMessage: 'Description',
        })}
        labelAppend={
          <EuiText size="xs" color="subdued">
            {i18n.translate('workflows.pageTriggerFields.optional', { defaultMessage: 'Optional' })}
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
        label={i18n.translate('workflows.pageTriggerFields.formLabel', {
          defaultMessage: 'Form',
        })}
        description={i18n.translate('workflows.pageTriggerFields.formHelp', {
          defaultMessage: 'The questions a visitor answers. Steps read the answers as {reference}.',
          values: { reference: 'page.inputs.<name>' },
        })}
        schema={value?.inputs}
        ui={value?.ui}
        onEdit={onEditForm}
        data-test-subj="workflowTriggerConfigPageForm"
      />
    </div>
  );
};

/** The page heading as a visitor sees it, above the questions. */
export const PagePreviewHeader = ({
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
          <h2 data-test-subj="workflowFormEditorPageTitle">{heading}</h2>
        </EuiTitle>
      ) : null}
      {text ? (
        <EuiText size="s" color="subdued" data-test-subj="workflowFormEditorPageDescription">
          <p css={{ whiteSpace: 'pre-wrap' }}>{text}</p>
        </EuiText>
      ) : null}
      <EuiSpacer size="m" />
    </>
  );
};

/** What a page always shows under the form, whatever the author wrote. */
export const PagePreviewFooter = () => (
  <EuiText
    size="xs"
    color="subdued"
    textAlign="center"
    data-test-subj="workflowFormEditorPageNotice"
  >
    <p>
      {i18n.translate('workflows.pagePreview.noticeAuthor', {
        defaultMessage: 'A user of this Elastic deployment made this form, not Elastic.',
      })}
      <br />
      {i18n.translate('workflows.pagePreview.noticeWarning', {
        defaultMessage: 'Do not use it to send passwords or sensitive personal information.',
      })}
    </p>
    <p>
      {i18n.translate('workflows.pagePreview.poweredBy', { defaultMessage: 'Powered by Elastic' })}
    </p>
  </EuiText>
);
