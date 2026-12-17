/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import {
  isValidSecretName,
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_NAME_MAX_LENGTH,
  SECRET_VALUE_MAX_LENGTH,
  SECRET_VALUE_MIN_LENGTH,
} from '@kbn/secrets';
import type { CreateSecretParams, SecretMetadata, UpdateSecretParams } from '@kbn/secrets';

export interface SecretFormValues {
  name: string;
  description: string;
  /** Never filled from a stored secret, because its value never reaches the browser. */
  value: string;
}

/**
 * The fields report a value that is too long instead of limiting their input, because a field
 * that drops the extra characters of a pasted value would store a different secret without
 * saying so.
 */
const getTooLongError = ({ value, max }: { value: string; max: number }): string | undefined =>
  value.length > max
    ? i18n.translate('xpack.secretsUi.form.tooLongErrorMessage', {
        defaultMessage: 'Use at most {max} characters.',
        values: { max },
      })
    : undefined;

export const getInitialSecretFormValues = (secret?: SecretMetadata): SecretFormValues => ({
  name: secret?.name ?? '',
  description: secret?.description ?? '',
  value: '',
});

/**
 * What is wrong with a name, if anything. The server checks the same rules, so this only reports
 * them before the request. The name of an existing secret is not checked, because it cannot
 * change.
 */
export const getSecretNameError = ({
  name,
  isEditing,
  existingNames,
}: {
  name: string;
  isEditing: boolean;
  existingNames: readonly string[];
}): string | undefined => {
  if (isEditing) {
    return undefined;
  }
  const tooLong = getTooLongError({ value: name, max: SECRET_NAME_MAX_LENGTH });
  if (tooLong) {
    return tooLong;
  }
  if (!isValidSecretName(name)) {
    return i18n.translate('xpack.secretsUi.form.invalidNameErrorMessage', {
      defaultMessage:
        'Use lowercase letters, numbers and underscores, and start with a letter or an underscore.',
    });
  }
  if (existingNames.includes(name)) {
    return i18n.translate('xpack.secretsUi.form.takenNameErrorMessage', {
      defaultMessage: 'A secret named "{name}" already exists.',
      values: { name },
    });
  }
  return undefined;
};

/** What is wrong with a description, if anything. */
export const getSecretDescriptionError = (description: string): string | undefined =>
  getTooLongError({ value: description, max: SECRET_DESCRIPTION_MAX_LENGTH });

/** What is wrong with a value, if anything. Editing keeps the current value when this one is empty. */
export const getSecretValueError = ({
  value,
  isEditing,
}: {
  value: string;
  isEditing: boolean;
}): string | undefined => {
  if (isEditing && value === '') {
    return undefined;
  }
  const tooLong = getTooLongError({ value, max: SECRET_VALUE_MAX_LENGTH });
  if (tooLong) {
    return tooLong;
  }
  if (value.length < SECRET_VALUE_MIN_LENGTH) {
    return i18n.translate('xpack.secretsUi.form.shortValueErrorMessage', {
      defaultMessage: 'The value must have at least {min} characters.',
      values: { min: SECRET_VALUE_MIN_LENGTH },
    });
  }
  return undefined;
};

/** What is wrong with a pasted or dropped value, if anything; the single-line input would silently drop its line breaks. */
export const getInsertedValueError = (inserted: string): string | undefined =>
  /[\r\n]/.test(inserted)
    ? i18n.translate('xpack.secretsUi.form.multilineValueErrorMessage', {
        defaultMessage: 'Line breaks are not supported.',
      })
    : undefined;

export const buildCreateSecretParams = ({
  name,
  description,
  value,
}: SecretFormValues): CreateSecretParams => ({
  name,
  value,
  description: description === '' ? undefined : description,
});

/** Sends only what changed: an empty description clears the current one. */
export const buildUpdateSecretParams = ({
  values,
  secret,
}: {
  values: SecretFormValues;
  secret: SecretMetadata;
}): UpdateSecretParams => ({
  name: secret.name,
  value: values.value === '' ? undefined : values.value,
  description: values.description === (secret.description ?? '') ? undefined : values.description,
});
