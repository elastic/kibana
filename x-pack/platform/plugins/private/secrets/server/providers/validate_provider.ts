/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  isValidSecretProviderId,
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_PROVIDER_ID_MAX_LENGTH,
  SECRET_PROVIDER_ID_MIN_LENGTH,
  SECRET_PROVIDER_NAME_MAX_LENGTH,
  SecretValidationError,
} from '@kbn/secrets';

/** Throws `SecretValidationError` when the id of a secret provider breaks a rule. */
export const validateSecretProviderId = (id: string): void => {
  if (!isValidSecretProviderId(id)) {
    throw new SecretValidationError(
      `A secret provider id has between ${SECRET_PROVIDER_ID_MIN_LENGTH} and ${SECRET_PROVIDER_ID_MAX_LENGTH} characters, contains only lowercase letters, digits and hyphens, and starts and ends with a letter or a digit`
    );
  }
};

/** Throws `SecretValidationError` when the name or the description of a secret provider breaks a rule; an omitted one is not checked. */
export const validateSecretProviderLabels = ({
  name,
  description,
}: {
  name?: string;
  description?: string;
}): void => {
  if (name !== undefined && (name.trim() === '' || name.length > SECRET_PROVIDER_NAME_MAX_LENGTH)) {
    throw new SecretValidationError(
      `A secret provider name is not blank and has at most ${SECRET_PROVIDER_NAME_MAX_LENGTH} characters`
    );
  }
  if (description !== undefined && description.length > SECRET_DESCRIPTION_MAX_LENGTH) {
    throw new SecretValidationError(
      `A secret provider description has at most ${SECRET_DESCRIPTION_MAX_LENGTH} characters`
    );
  }
};
