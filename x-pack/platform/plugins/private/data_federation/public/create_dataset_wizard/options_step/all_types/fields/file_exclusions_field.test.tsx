/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { fireEvent, render, within } from '@testing-library/react';
import { useForm, useWatch } from 'react-hook-form';
import { I18nProvider } from '@kbn/i18n-react';

import {
  DEFAULT_FILE_EXCLUSIONS,
  type CreateDatasetSettingsFormValues,
} from '../../../create_dataset_form_state';
import { createDatasetWizardStrings } from '../../../create_dataset_wizard_i18n';
import { emptyDatasetFormValues } from '../../../dataset_form_initial_values';
import { FileExclusionsField } from './file_exclusions_field';

const renderField = (settings: Partial<CreateDatasetSettingsFormValues> = {}) => {
  const Wrapper = () => {
    const emptyValues = emptyDatasetFormValues();
    const { control } = useForm({
      defaultValues: { ...emptyValues, settings: { ...emptyValues.settings, ...settings } },
    });
    const mode = useWatch({ control, name: 'settings.file_exclusions_mode' });
    const list = useWatch({ control, name: 'settings.file_exclusions' });
    return (
      <>
        <FileExclusionsField control={control} />
        <div data-test-subj="fileExclusionsValue">{JSON.stringify({ mode, list })}</div>
      </>
    );
  };

  const view = render(
    <I18nProvider>
      <EuiProvider>
        <Wrapper />
      </EuiProvider>
    </I18nProvider>
  );
  const getValue = () => JSON.parse(view.getByTestId('fileExclusionsValue').textContent ?? '{}');
  const selectMode = (label: string) => fireEvent.click(view.getByRole('button', { name: label }));
  return { ...view, getValue, selectMode };
};

describe('FileExclusionsField', () => {
  const getPatternsInput = (getByTestId: ReturnType<typeof render>['getByTestId']) =>
    within(getByTestId('createDatasetSettingsFileExclusions')).getByRole('combobox');

  it('shows the default patterns in an inactive list in default mode', () => {
    const { getByTestId, getByText, queryByText } = renderField();

    expect(getByText(/by default/)).toHaveTextContent(DEFAULT_FILE_EXCLUSIONS[0]);
    expect(getPatternsInput(getByTestId)).toBeDisabled();
    expect(getByTestId('createDatasetSettingsFileExclusions')).toHaveTextContent(
      DEFAULT_FILE_EXCLUSIONS.join('')
    );
    expect(queryByText(createDatasetWizardStrings.settingsFileExclusionsCustomHelpText)).toBeNull();
  });

  it('shows the default patterns rather than the kept custom list in default mode', () => {
    const { getByTestId, getValue } = renderField({ file_exclusions: ['**/tmp/**'] });

    expect(getByTestId('createDatasetSettingsFileExclusions')).not.toHaveTextContent('**/tmp/**');
    expect(getValue()).toEqual({ mode: 'default', list: ['**/tmp/**'] });
  });

  it('starts a custom list from the default patterns', () => {
    const { getByTestId, getValue, selectMode } = renderField();

    selectMode(createDatasetWizardStrings.settingsFileExclusionsCustomModeLabel);

    expect(getPatternsInput(getByTestId)).toBeEnabled();
    expect(getValue()).toEqual({ mode: 'custom', list: [...DEFAULT_FILE_EXCLUSIONS] });
  });

  it('shows an empty custom list as excluding nothing', () => {
    const { getByTestId, getByText, getValue } = renderField({
      file_exclusions_mode: 'custom',
      file_exclusions: [],
    });

    expect(getByTestId('createDatasetSettingsFileExclusions')).toBeInTheDocument();
    expect(
      getByText(createDatasetWizardStrings.settingsFileExclusionsCustomHelpText)
    ).toBeInTheDocument();
    expect(getValue()).toEqual({ mode: 'custom', list: [] });
  });

  it('labels and describes the custom list input with its form row', () => {
    const { getByTestId, getByText } = renderField({ file_exclusions_mode: 'custom' });

    const input = within(getByTestId('createDatasetSettingsFileExclusions')).getByRole('combobox');
    const label = getByText(createDatasetWizardStrings.settingsFileExclusionsPatternsLabel).closest(
      'label'
    );
    expect(input).toHaveAttribute('id', label?.htmlFor);
    expect(input).toHaveAccessibleName(
      createDatasetWizardStrings.settingsFileExclusionsPatternsLabel
    );

    const describedBy = input.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy ?? '')).toHaveTextContent(
      createDatasetWizardStrings.settingsFileExclusionsCustomHelpText
    );
  });

  it('restores the defaults from an empty custom list', () => {
    const { getByTestId, getValue, selectMode } = renderField({
      file_exclusions_mode: 'custom',
      file_exclusions: [],
    });

    selectMode(createDatasetWizardStrings.settingsFileExclusionsDefaultModeLabel);

    expect(getPatternsInput(getByTestId)).toBeDisabled();
    expect(getValue()).toEqual({ mode: 'default', list: [] });
  });

  it('keeps an intentionally empty custom list when switching modes', () => {
    const { getValue, selectMode } = renderField({
      file_exclusions_mode: 'custom',
      file_exclusions: [],
    });

    selectMode(createDatasetWizardStrings.settingsFileExclusionsDefaultModeLabel);
    selectMode(createDatasetWizardStrings.settingsFileExclusionsCustomModeLabel);

    expect(getValue()).toEqual({ mode: 'custom', list: [] });
  });

  it('keeps an entered custom list when switching modes', () => {
    const { getValue, selectMode } = renderField({
      file_exclusions_mode: 'custom',
      file_exclusions: ['**/tmp/**'],
    });

    selectMode(createDatasetWizardStrings.settingsFileExclusionsDefaultModeLabel);
    selectMode(createDatasetWizardStrings.settingsFileExclusionsCustomModeLabel);

    expect(getValue()).toEqual({ mode: 'custom', list: ['**/tmp/**'] });
  });
});
