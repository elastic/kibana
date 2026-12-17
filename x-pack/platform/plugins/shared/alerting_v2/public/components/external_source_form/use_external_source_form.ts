/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useForm } from 'react-hook-form';
import {
  DEFAULT_EXTERNAL_SOURCE_FORM_STATE,
  externalSourceFormResolver,
  validateExternalSourceForm,
} from './form_utils';
import type { ExternalSourceFormState, ExternalSourceFormValues } from './types';

interface UseExternalSourceFormParams {
  onSubmit: (values: ExternalSourceFormValues) => void | Promise<void>;
}

/**
 * Validation is one resolver for the whole form (see `externalSourceFormResolver`), which only
 * succeeds once a type is chosen, so `onSubmit` receives `ExternalSourceFormValues`.
 */
export const useExternalSourceForm = ({ onSubmit }: UseExternalSourceFormParams) => {
  const methods = useForm<ExternalSourceFormState, unknown, ExternalSourceFormValues>({
    mode: 'onBlur',
    defaultValues: DEFAULT_EXTERNAL_SOURCE_FORM_STATE,
    resolver: externalSourceFormResolver,
  });
  const handleSubmit = useMemo(() => methods.handleSubmit(onSubmit), [methods, onSubmit]);
  const canSubmit = Object.keys(validateExternalSourceForm(methods.watch())).length === 0;

  return { methods, handleSubmit, canSubmit };
};
