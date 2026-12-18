/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { DEFAULT_EXTERNAL_SOURCE_FORM_STATE, hasSourceType } from './form_utils';
import type { ExternalSourceFormState, ExternalSourceFormValues } from './types';

interface UseExternalSourceFormParams {
  onSubmit: (values: ExternalSourceFormValues) => void | Promise<void>;
}

/**
 * Each field validates itself through its `Controller` rules in `ExternalSourceForm`. The type
 * rule rejects `null`, so a valid submit always has a type.
 */
export const useExternalSourceForm = ({ onSubmit }: UseExternalSourceFormParams) => {
  const methods = useForm<ExternalSourceFormState>({
    mode: 'onBlur',
    defaultValues: DEFAULT_EXTERNAL_SOURCE_FORM_STATE,
  });
  const handleSubmit = useMemo(
    () =>
      methods.handleSubmit(async (values) => {
        if (hasSourceType(values)) {
          await onSubmit(values);
        }
      }),
    [methods, onSubmit]
  );

  return { methods, handleSubmit, canSubmit: methods.formState.isValid };
};
