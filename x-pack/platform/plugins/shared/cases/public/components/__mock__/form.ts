/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Mock } from 'vitest';
import { useForm } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib/hooks/use_form';
import { useFormData } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib/hooks/use_form_data';

vi.mock('@kbn/es-ui-shared-plugin/static/forms/hook_form_lib/hooks/use_form');
vi.mock('@kbn/es-ui-shared-plugin/static/forms/hook_form_lib/hooks/use_form_data');

export const mockFormHook = {
  isSubmitted: false,
  isSubmitting: false,
  isValid: true,
  submit: vi.fn() as Mock,
  subscribe: vi.fn() as Mock,
  setFieldValue: vi.fn() as Mock,
  setFieldErrors: vi.fn() as Mock,
  getFields: vi.fn() as Mock,
  getFormData: vi.fn() as Mock,
  getFieldDefaultValue: vi.fn() as Mock,
  /* Returns a list of all errors in the form */
  getErrors: vi.fn() as Mock,
  reset: vi.fn() as Mock,
  __options: {},
  __formData$: {},
  __addField: vi.fn() as Mock,
  __removeField: vi.fn() as Mock,
  __validateFields: vi.fn() as Mock,
  __updateFormDataAt: vi.fn() as Mock,
  __readFieldConfigFromSchema: vi.fn() as Mock,
};

export const getFormMock = (sampleData: unknown) => ({
  ...mockFormHook,
  submit: () =>
    Promise.resolve({
      data: sampleData,
      isValid: true,
    }),
  getFormData: () => sampleData,
});

export const useFormMock = useForm as Mock;
export const useFormDataMock = useFormData as Mock;
