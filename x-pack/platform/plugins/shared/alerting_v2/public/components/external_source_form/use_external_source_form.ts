/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useForm } from 'react-hook-form';
import type { ExternalSourceListItem } from '../../hooks/use_fetch_external_sources';
import { DEFAULT_EXTERNAL_SOURCE_FORM_STATE, hasSourceType, toFormState } from './form_utils';
import type { ExternalSourceFormState, ExternalSourceFormValues } from './types';

interface UseExternalSourceFormParams {
  /** The external source being edited; omitted when connecting a new one. */
  initialValues?: ExternalSourceListItem;
  onSubmit: (values: ExternalSourceFormValues) => void | Promise<void>;
}

/**
 * Each field validates itself through its `Controller` rules in `ExternalSourceForm`. The type
 * rule rejects `null`, so a valid submit always has a type. An edit can be submitted only once a
 * value changed, so saving never writes an unchanged source.
 */
export const useExternalSourceForm = ({ initialValues, onSubmit }: UseExternalSourceFormParams) => {
  const isEditMode = initialValues !== undefined;
  const defaultValues = useMemo(
    () => (initialValues ? toFormState(initialValues) : DEFAULT_EXTERNAL_SOURCE_FORM_STATE),
    [initialValues]
  );
  const methods = useForm<ExternalSourceFormState>({ mode: 'onBlur', defaultValues });
  const handleSubmit = useMemo(
    () =>
      methods.handleSubmit(async (values) => {
        if (hasSourceType(values)) {
          await onSubmit(values);
        }
      }),
    [methods, onSubmit]
  );
  const { isValid, isDirty } = methods.formState;

  return { methods, handleSubmit, isDirty, canSubmit: isEditMode ? isValid && isDirty : isValid };
};
