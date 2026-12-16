/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React, { useEffect } from 'react';
import { action } from '@storybook/addon-actions';
import type { Control } from 'react-hook-form';
import { FormProvider, useForm } from 'react-hook-form';

import type {
  CreateDatasetFormValues,
  CreateDatasetSettingsFormValues,
  FieldFormValues,
} from '../create_dataset_form_state';
import { emptyDatasetFormValues } from '../dataset_form_initial_values';
import { DatasetFieldsService } from '../options_step/dataset_fields_service';

const allFieldDefinitions = new DatasetFieldsService().getAllFieldDefinitions();

interface DatasetFormStoryProviderProps {
  settings?: Partial<Omit<CreateDatasetSettingsFormValues, 'fieldValues'>>;
  /** Values of fields configured by field definitions, keyed by field id. */
  fieldValues?: FieldFormValues;
  children: (control: Control<CreateDatasetFormValues>) => ReactNode;
}

const logSettingsChange = action('settings');

const toFormValues = ({
  settings,
  fieldValues,
}: Pick<DatasetFormStoryProviderProps, 'settings' | 'fieldValues'>): CreateDatasetFormValues => {
  const emptyValues = emptyDatasetFormValues(allFieldDefinitions);
  return {
    ...emptyValues,
    settings: {
      ...emptyValues.settings,
      ...settings,
      fieldValues: { ...emptyValues.settings.fieldValues, ...fieldValues },
    },
  };
};

const DatasetFormStoryForm = ({
  settings,
  fieldValues,
  children,
}: DatasetFormStoryProviderProps) => {
  const methods = useForm<CreateDatasetFormValues>({
    defaultValues: toFormValues({ settings, fieldValues }),
  });
  const { watch } = methods;

  useEffect(() => {
    const subscription = watch((values) => logSettingsChange(values.settings));
    return () => subscription.unsubscribe();
  }, [watch]);

  return <FormProvider {...methods}>{children(methods.control)}</FormProvider>;
};

/**
 * Hosts a dataset wizard field in a real form seeded with `settings` and `fieldValues`. The form
 * remounts whenever they change so edits made through Storybook controls take effect.
 */
export const DatasetFormStoryProvider = ({
  settings,
  fieldValues,
  children,
}: DatasetFormStoryProviderProps) => (
  <DatasetFormStoryForm
    key={JSON.stringify({ settings, fieldValues })}
    settings={settings}
    fieldValues={fieldValues}
  >
    {children}
  </DatasetFormStoryForm>
);
