/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
  type CreateExternalSourceData,
} from '@kbn/alerting-v2-schemas';
import { i18n } from '@kbn/i18n';
import type { FieldErrors, Resolver } from 'react-hook-form';
import type { ExternalSourceFormState, ExternalSourceFormValues } from './types';

export const DEFAULT_EXTERNAL_SOURCE_FORM_STATE: ExternalSourceFormState = {
  type: null,
  kind: 'alert',
  name: '',
  description: '',
};

/** Narrows the form state to the values a create request needs, which requires a chosen type. */
export const hasSourceType = (
  values: ExternalSourceFormState
): values is ExternalSourceFormValues => values.type !== null;

/** Checks the lengths on the trimmed values, which is what `toCreatePayload` sends. */
export const validateExternalSourceForm = ({
  type,
  name,
  description,
}: ExternalSourceFormState): FieldErrors<ExternalSourceFormState> => {
  const errors: FieldErrors<ExternalSourceFormState> = {};

  if (type === null) {
    errors.type = {
      type: 'required',
      message: i18n.translate('xpack.alertingV2.externalSources.form.type.required', {
        defaultMessage: 'Source type is required.',
      }),
    };
  }

  const nameLength = name.trim().length;
  if (nameLength === 0) {
    errors.name = {
      type: 'required',
      message: i18n.translate('xpack.alertingV2.externalSources.form.name.required', {
        defaultMessage: 'Name is required.',
      }),
    };
  } else if (nameLength > MAX_NAME_LENGTH) {
    errors.name = {
      type: 'maxLength',
      message: i18n.translate('xpack.alertingV2.externalSources.form.name.tooLong', {
        defaultMessage: 'Name must be {max} characters or fewer.',
        values: { max: MAX_NAME_LENGTH },
      }),
    };
  }

  if (description.trim().length > MAX_DESCRIPTION_LENGTH) {
    errors.description = {
      type: 'maxLength',
      message: i18n.translate('xpack.alertingV2.externalSources.form.description.tooLong', {
        defaultMessage: 'Description must be {max} characters or fewer.',
        values: { max: MAX_DESCRIPTION_LENGTH },
      }),
    };
  }

  return errors;
};

/**
 * Validates the whole form at once. It only succeeds with `ExternalSourceFormValues`, so a valid
 * submit always has a type.
 */
export const externalSourceFormResolver: Resolver<ExternalSourceFormState> = (values) => {
  const errors = validateExternalSourceForm(values);

  if (Object.keys(errors).length === 0 && hasSourceType(values)) {
    return { values, errors: {} };
  }
  return { values: {}, errors };
};

/**
 * Builds the create request body. A blank description is omitted because the API rejects an empty
 * string. The `id` is left out so the server generates one.
 */
export const toCreatePayload = ({
  type,
  kind,
  name,
  description,
}: ExternalSourceFormValues): CreateExternalSourceData => {
  const trimmedDescription = description.trim();

  return {
    type,
    kind,
    metadata: {
      name: name.trim(),
      ...(trimmedDescription.length > 0 ? { description: trimmedDescription } : {}),
    },
  };
};
