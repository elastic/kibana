/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import { EuiFormErrorText, useGeneratedHtmlId } from '@elastic/eui';
import { WorkflowComboBox } from '@kbn/agent-builder-browser';
import type { WorkflowComboBoxOption } from '@kbn/agent-builder-browser';
import { i18n } from '@kbn/i18n';
import { useController, useFormContext } from 'react-hook-form';
import { useListWorkflows } from '../../../../../hooks/tools/use_list_workflows';

export interface WorkflowPickerProps {
  name: string;
  /** Single workflow (string) vs multiple (string[]). Default true. */
  singleSelection?: boolean;
  isDisabled?: boolean;
}

interface WorkflowPickerVariantProps {
  name: string;
  isDisabled: boolean;
  workflows: WorkflowComboBoxOption[];
  isLoading: boolean;
}

/**
 * EuiComboBox flags text that was typed but never selected as invalid, but only visually.
 * This hook tracks that text so the picker can explain the problem to every user.
 */
const useUnmatchedSearchError = () => {
  const errorId = useGeneratedHtmlId({ prefix: 'workflowPickerError' });
  const [searchValue, setSearchValue] = useState('');
  const [hasFocus, setHasFocus] = useState(false);

  const onFocus = useCallback(() => setHasFocus(true), []);
  const onBlur = useCallback(() => setHasFocus(false), []);
  const clearSearch = useCallback(() => setSearchValue(''), []);

  const errorMessage =
    searchValue && !hasFocus
      ? i18n.translate('xpack.agentBuilder.workflowPicker.unselectedSearchError', {
          defaultMessage:
            '"{searchValue}" is not a selected workflow. Select a workflow from the list.',
          values: { searchValue },
        })
      : undefined;

  return {
    errorId,
    errorMessage,
    comboBoxProps: {
      onFocus,
      onSearchChange: setSearchValue,
      'aria-describedby': errorMessage ? errorId : undefined,
    },
    onBlur,
    clearSearch,
  };
};

const WorkflowPickerError: React.FC<{ id: string; message?: string }> = ({ id, message }) =>
  message ? (
    <EuiFormErrorText id={id} data-test-subj="workflowPickerError">
      {message}
    </EuiFormErrorText>
  ) : null;

const SingleWorkflowPicker: React.FC<WorkflowPickerVariantProps> = ({
  name,
  isDisabled,
  workflows,
  isLoading,
}) => {
  const { control, trigger } = useFormContext<Record<string, string | undefined>>();
  const {
    field: { value, onChange, onBlur },
    fieldState,
  } = useController({
    name,
    control,
  });
  const {
    errorId,
    errorMessage,
    comboBoxProps,
    onBlur: onSearchBlur,
    clearSearch,
  } = useUnmatchedSearchError();
  const handleSelectionChange = async (workflowIds: string[]) => {
    clearSearch();
    onChange(workflowIds[0] ?? '');
    await trigger(name);
  };

  return (
    <>
      <WorkflowComboBox
        {...comboBoxProps}
        workflows={workflows ?? []}
        value={value ? [value] : []}
        onChange={handleSelectionChange}
        onBlur={() => {
          onSearchBlur();
          onBlur();
        }}
        placeholder={i18n.translate('xpack.agentBuilder.tools.workflow.picker.placeholder', {
          defaultMessage: 'Select a workflow',
        })}
        aria-label={i18n.translate('xpack.agentBuilder.tools.workflow.picker.ariaLabel', {
          defaultMessage: 'Workflow selection',
        })}
        singleSelection={true}
        isLoading={isLoading}
        isInvalid={fieldState.invalid || !!errorMessage}
        isClearable={false}
        isDisabled={isDisabled}
      />
      <WorkflowPickerError id={errorId} message={errorMessage} />
    </>
  );
};

const MultiWorkflowPicker: React.FC<WorkflowPickerVariantProps> = ({
  name,
  isDisabled,
  workflows,
  isLoading,
}) => {
  const { control, trigger } = useFormContext<Record<string, string[] | undefined>>();
  const {
    field: { value = [], onChange, onBlur },
    fieldState,
  } = useController({
    name,
    control,
  });
  const {
    errorId,
    errorMessage,
    comboBoxProps,
    onBlur: onSearchBlur,
    clearSearch,
  } = useUnmatchedSearchError();
  const handleSelectionChange = async (workflowIds: string[]) => {
    clearSearch();
    onChange(workflowIds);
    await trigger(name);
  };

  return (
    <>
      <WorkflowComboBox
        {...comboBoxProps}
        workflows={workflows ?? []}
        value={value}
        onChange={handleSelectionChange}
        onBlur={() => {
          onSearchBlur();
          onBlur();
        }}
        placeholder={i18n.translate('xpack.agentBuilder.agents.form.settings.workflowPlaceholder', {
          defaultMessage: 'Select workflows',
        })}
        aria-label={i18n.translate('xpack.agentBuilder.agents.form.settings.workflowAriaLabel', {
          defaultMessage: 'Pre-execution workflows selection',
        })}
        singleSelection={false}
        isLoading={isLoading}
        isInvalid={fieldState.invalid || !!errorMessage}
        isClearable={true}
        isDisabled={isDisabled}
      />
      <WorkflowPickerError id={errorId} message={errorMessage} />
    </>
  );
};

export const WorkflowPicker: React.FC<WorkflowPickerProps> = ({
  name,
  singleSelection = true,
  isDisabled = false,
}) => {
  const { data: workflows, isLoading } = useListWorkflows();
  const workflowOptions = workflows ?? [];

  if (singleSelection) {
    return (
      <SingleWorkflowPicker
        name={name}
        isDisabled={isDisabled}
        workflows={workflowOptions}
        isLoading={isLoading}
      />
    );
  }

  return (
    <MultiWorkflowPicker
      name={name}
      isDisabled={isDisabled}
      workflows={workflowOptions}
      isLoading={isLoading}
    />
  );
};
