/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiButtonIcon,
  EuiComboBox,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiPanel,
  EuiSelect,
  EuiSpacer,
  EuiSwitch,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import React, { useState } from 'react';
import { i18n } from '@kbn/i18n';
import {
  answerTypeOf,
  applyAnswerType,
  FORM_ANSWER_TYPES,
  isFormAnswerType,
  NESTED_FORM_ANSWER_TYPES,
  showsRadioChoices,
  uniqueNameFromLabel,
  withRadioChoices,
} from './form_definition_model';
import { firstUnusedName, validateSchemaPropertyName } from './schema_property_model';
import { schemaPropertyNameErrorMessage } from './schema_property_name_error_message';
import type { FormAnswerType, SchemaPropertyField } from './types';
import type { useNameDraft } from './use_name_draft';

/** The name a new question gets before it has a label: `question_1`, or `field_1` in a group. */
const PLACEHOLDER_NAME_RE = /^(question|field)_\d+$/;

export const answerTypeLabel = (answer: FormAnswerType): string => {
  switch (answer) {
    case 'short_text':
      return i18n.translate('workflows.formBuilder.answer.shortText', {
        defaultMessage: 'Short text',
      });
    case 'long_text':
      return i18n.translate('workflows.formBuilder.answer.longText', {
        defaultMessage: 'Long text',
      });
    case 'number':
      return i18n.translate('workflows.formBuilder.answer.number', { defaultMessage: 'Number' });
    case 'yes_no':
      return i18n.translate('workflows.formBuilder.answer.yesNo', { defaultMessage: 'Yes / No' });
    case 'single_choice':
      return i18n.translate('workflows.formBuilder.answer.singleChoice', {
        defaultMessage: 'Single choice',
      });
    case 'multiple_choice':
      return i18n.translate('workflows.formBuilder.answer.multipleChoice', {
        defaultMessage: 'Multiple choice',
      });
    case 'date':
      return i18n.translate('workflows.formBuilder.answer.date', { defaultMessage: 'Date' });
    case 'group':
      return i18n.translate('workflows.formBuilder.answer.group', {
        defaultMessage: 'Group of fields',
      });
    case 'list':
      return i18n.translate('workflows.formBuilder.answer.list', {
        defaultMessage: 'List of records',
      });
  }
};

interface QuestionPartProps {
  readonly field: SchemaPropertyField;
  readonly dataTestSubjPrefix: string;
  readonly onUpdate: (next: SchemaPropertyField) => void;
}

/** The choices of a single or multiple choice, typed in as chips. */
const QuestionChoices = ({ field, dataTestSubjPrefix, onUpdate }: QuestionPartProps) => {
  const setChoices = (allowedValues: string[]) => {
    // A default that is no longer a choice goes with it.
    const keepsDefault = !field.hasDefault || allowedValues.includes(field.defaultValue);
    onUpdate({
      ...field,
      allowedValues,
      ...(keepsDefault ? {} : { hasDefault: false, defaultValue: '' }),
    });
  };

  return (
    <EuiFormRow
      label={i18n.translate('workflows.formBuilder.choices', { defaultMessage: 'Choices' })}
      helpText={i18n.translate('workflows.formBuilder.choicesHelp', {
        defaultMessage: 'Type a choice and press Enter.',
      })}
      fullWidth
    >
      <EuiComboBox
        compressed
        fullWidth
        noSuggestions
        delimiter=","
        selectedOptions={field.allowedValues.map((label) => ({ label }))}
        onCreateOption={(value) => {
          const choice = value.trim();
          if (choice && !field.allowedValues.includes(choice)) {
            setChoices([...field.allowedValues, choice]);
          }
        }}
        onChange={(options) => setChoices(options.map(({ label }) => label))}
        data-test-subj={`${dataTestSubjPrefix}-choices-${field.id}`}
      />
    </EuiFormRow>
  );
};

/** Whether a single choice is drawn as a dropdown or as radio buttons. */
const QuestionShowAs = ({ field, dataTestSubjPrefix, onUpdate }: QuestionPartProps) => {
  const showAsId = useGeneratedHtmlId({ prefix: `${dataTestSubjPrefix}-showAs` });
  const label = i18n.translate('workflows.formBuilder.showAs', { defaultMessage: 'Show as' });

  return (
    <EuiFormRow label={label} fullWidth>
      <EuiButtonGroup
        isFullWidth
        buttonSize="compressed"
        legend={label}
        options={[
          {
            id: `${showAsId}-dropdown`,
            label: i18n.translate('workflows.formBuilder.showAsDropdown', {
              defaultMessage: 'Dropdown',
            }),
          },
          {
            id: `${showAsId}-radio`,
            label: i18n.translate('workflows.formBuilder.showAsRadio', {
              defaultMessage: 'Radio',
            }),
          },
        ]}
        idSelected={showsRadioChoices(field) ? `${showAsId}-radio` : `${showAsId}-dropdown`}
        onChange={(id) => onUpdate(withRadioChoices(field, id === `${showAsId}-radio`))}
        data-test-subj={`${dataTestSubjPrefix}-showAs-${field.id}`}
      />
    </EuiFormRow>
  );
};

/** The answer types that can have a default. */
const hasDefaultControl = (answer: FormAnswerType): boolean =>
  answer !== 'multiple_choice' && answer !== 'date' && answer !== 'group' && answer !== 'list';

/** What is filled in before the person answers: a pick for a choice or Yes / No, text for the rest. */
const QuestionDefault = ({ field, dataTestSubjPrefix, onUpdate }: QuestionPartProps) => {
  const answer = answerTypeOf(field);
  const setDefault = (defaultValue: string) =>
    onUpdate({ ...field, hasDefault: defaultValue !== '', defaultValue });
  const noDefault = i18n.translate('workflows.formBuilder.noDefault', {
    defaultMessage: 'No default',
  });
  const value = field.hasDefault ? field.defaultValue : '';
  const testId = `${dataTestSubjPrefix}-default-${field.id}`;

  const picks =
    answer === 'single_choice'
      ? field.allowedValues.map((choice) => ({ value: choice, text: choice }))
      : answer === 'yes_no'
        ? [
            {
              value: 'true',
              text: i18n.translate('workflows.formBuilder.yes', { defaultMessage: 'Yes' }),
            },
            {
              value: 'false',
              text: i18n.translate('workflows.formBuilder.no', { defaultMessage: 'No' }),
            },
          ]
        : undefined;

  return (
    <EuiFormRow
      label={i18n.translate('workflows.formBuilder.default', { defaultMessage: 'Default' })}
      fullWidth
    >
      {picks ? (
        <EuiSelect
          compressed
          fullWidth
          options={[{ value: '', text: noDefault }, ...picks]}
          value={value}
          onChange={(e) => setDefault(e.target.value)}
          data-test-subj={testId}
        />
      ) : (
        <EuiFieldText
          compressed
          fullWidth
          placeholder={noDefault}
          value={value}
          onChange={(e) => setDefault(e.target.value)}
          data-test-subj={testId}
        />
      )}
    </EuiFormRow>
  );
};

interface QuestionNameProps {
  readonly field: SchemaPropertyField;
  readonly siblings: readonly SchemaPropertyField[];
  readonly dataTestSubjPrefix: string;
  readonly nameInput: ReturnType<typeof useNameDraft>;
}

/** The name later steps read the answer by; it follows the label until it is edited by hand. */
const QuestionName = ({ field, siblings, dataTestSubjPrefix, nameInput }: QuestionNameProps) => {
  const nameError = validateSchemaPropertyName(field.name, siblings, field.id);
  const isInvalid = nameError != null && field.name.length > 0;

  return (
    <EuiFormRow
      label={i18n.translate('workflows.formBuilder.answerNameLabel', {
        defaultMessage: 'Answer name',
      })}
      helpText={i18n.translate('workflows.formBuilder.answerNameHelp', {
        defaultMessage: 'How later steps refer to this answer. It follows the label until edited.',
      })}
      isInvalid={isInvalid}
      error={schemaPropertyNameErrorMessage(nameError)}
      fullWidth
    >
      <EuiFieldText
        compressed
        fullWidth
        {...nameInput}
        isInvalid={isInvalid}
        data-test-subj={`${dataTestSubjPrefix}-name-${field.id}`}
      />
    </EuiFormRow>
  );
};

interface FormQuestionFieldsProps extends QuestionPartProps {
  readonly siblings: readonly SchemaPropertyField[];
  readonly depth: number;
  readonly nameInput: ReturnType<typeof useNameDraft>;
  /** Whether renaming the answer named so would break steps that read it. */
  readonly renameNeedsConfirm?: (name: string) => boolean;
  /** The list of columns of a group or a list of records. */
  readonly renderColumns: (field: SchemaPropertyField) => React.ReactNode;
}

/** What a question of the form builder edits: its label, answer type, choices, default, and whether it is required. */
export const FormQuestionFields = ({
  field,
  siblings,
  depth,
  dataTestSubjPrefix,
  onUpdate,
  nameInput,
  renameNeedsConfirm,
  renderColumns,
}: FormQuestionFieldsProps) => {
  const answer = answerTypeOf(field);
  const [isAddingHelp, setIsAddingHelp] = useState(false);
  const answerTypes = depth > 0 ? NESTED_FORM_ANSWER_TYPES : FORM_ANSWER_TYPES;
  const hasChoices = answer === 'single_choice' || answer === 'multiple_choice';
  const showsShowAs = answer === 'single_choice' && depth === 0;
  const showsDefault = hasDefaultControl(answer);
  const showHelp = isAddingHelp || field.description.trim() !== '';
  const part = { field, dataTestSubjPrefix, onUpdate };

  const helpLabel = i18n.translate('workflows.formBuilder.help', {
    defaultMessage: 'Help text',
  });
  const removeHelpLabel = i18n.translate('workflows.formBuilder.removeHelp', {
    defaultMessage: 'Remove help text',
  });

  const handleLabelChange = (title: string) => {
    // The name follows the label until the name is edited by hand, or steps start reading the
    // answer by it: fixing a typo in the label must not break them.
    const taken = siblings.filter((sibling) => sibling.id !== field.id).map((s) => s.name);
    const followsLabel =
      !field.name.trim() ||
      ((PLACEHOLDER_NAME_RE.test(field.name) ||
        field.name === uniqueNameFromLabel(field.title ?? '', taken)) &&
        !renameNeedsConfirm?.(field.name));
    if (!followsLabel) {
      onUpdate({ ...field, title });
      return;
    }
    // A label with no Latin letters or digits ("日本語") has no name of its own, and a question
    // without a name is left out of the form: a placeholder keeps it in.
    const derived = uniqueNameFromLabel(title, taken);
    const name =
      derived || (title.trim() ? firstUnusedName(depth === 0 ? 'question_' : 'field_', taken) : '');
    onUpdate({ ...field, title, name });
  };

  return (
    <>
      <EuiFlexGroup gutterSize="m" responsive={false} alignItems="flexStart">
        <EuiFlexItem grow={3}>
          <EuiFormRow
            label={i18n.translate('workflows.formBuilder.label', { defaultMessage: 'Label' })}
            fullWidth
          >
            <EuiFieldText
              compressed
              fullWidth
              value={field.title ?? ''}
              onChange={(e) => handleLabelChange(e.target.value)}
              data-test-subj={`${dataTestSubjPrefix}-label-${field.id}`}
            />
          </EuiFormRow>
        </EuiFlexItem>
        <EuiFlexItem grow={2}>
          <EuiFormRow
            label={i18n.translate('workflows.formBuilder.answerType', {
              defaultMessage: 'Answer type',
            })}
            fullWidth
          >
            <EuiSelect
              compressed
              fullWidth
              options={answerTypes.map((value) => ({ value, text: answerTypeLabel(value) }))}
              value={answer}
              onChange={(e) => {
                const next = e.target.value;
                if (isFormAnswerType(next)) onUpdate(applyAnswerType(field, next));
              }}
              data-test-subj={`${dataTestSubjPrefix}-answer-${field.id}`}
            />
          </EuiFormRow>
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiSpacer size="s" />
      <QuestionName
        field={field}
        siblings={siblings}
        dataTestSubjPrefix={dataTestSubjPrefix}
        nameInput={nameInput}
      />

      {hasChoices ? (
        <>
          <EuiSpacer size="s" />
          <QuestionChoices {...part} />
        </>
      ) : null}

      {showsShowAs || showsDefault ? (
        <>
          <EuiSpacer size="s" />
          <EuiFlexGroup gutterSize="m" responsive={false} alignItems="flexStart">
            {showsShowAs ? (
              <EuiFlexItem grow={3}>
                <QuestionShowAs {...part} />
              </EuiFlexItem>
            ) : null}
            {showsDefault ? (
              <EuiFlexItem grow={2}>
                <QuestionDefault {...part} />
              </EuiFlexItem>
            ) : null}
          </EuiFlexGroup>
        </>
      ) : null}

      {showHelp ? (
        <>
          <EuiSpacer size="s" />
          <EuiFormRow label={helpLabel} hasChildLabel={false} fullWidth>
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              <EuiFlexItem>
                <EuiFieldText
                  aria-label={helpLabel}
                  compressed
                  fullWidth
                  value={field.description}
                  onChange={(e) => onUpdate({ ...field, description: e.target.value })}
                  data-test-subj={`${dataTestSubjPrefix}-description-${field.id}`}
                />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiToolTip content={removeHelpLabel} disableScreenReaderOutput>
                  <EuiButtonIcon
                    iconType="trash"
                    color="danger"
                    aria-label={removeHelpLabel}
                    onClick={() => {
                      setIsAddingHelp(false);
                      onUpdate({ ...field, description: '' });
                    }}
                    data-test-subj={`${dataTestSubjPrefix}-removeDescription-${field.id}`}
                  />
                </EuiToolTip>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFormRow>
        </>
      ) : null}

      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="m" responsive={false} alignItems="center" wrap>
        <EuiFlexItem grow={false}>
          <EuiSwitch
            compressed
            label={i18n.translate('workflows.formBuilder.required', {
              defaultMessage: 'Required',
            })}
            checked={field.required}
            onChange={(e) => onUpdate({ ...field, required: e.target.checked })}
            data-test-subj={`${dataTestSubjPrefix}-required-${field.id}`}
          />
        </EuiFlexItem>
        {showHelp ? null : (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              iconType="plusCircle"
              onClick={() => setIsAddingHelp(true)}
              data-test-subj={`${dataTestSubjPrefix}-addDescription-${field.id}`}
            >
              {i18n.translate('workflows.formBuilder.addHelp', { defaultMessage: 'Add help text' })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>

      {answer === 'group' || answer === 'list' ? (
        <>
          <EuiSpacer size="m" />
          <EuiPanel color="subdued" paddingSize="m" hasBorder={false}>
            {renderColumns(field)}
          </EuiPanel>
        </>
      ) : null}
    </>
  );
};
