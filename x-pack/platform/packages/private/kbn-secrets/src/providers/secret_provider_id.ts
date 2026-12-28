/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  generateHumanReadableId,
  HUMAN_READABLE_ID_MAX_LENGTH,
  HUMAN_READABLE_ID_MIN_LENGTH,
  isValidId,
  resolveCollisionId,
} from '@kbn/human-readable-id';

/** The id of a secret provider follows the rule that Kibana's other readable ids follow. */
export const SECRET_PROVIDER_ID_MIN_LENGTH = HUMAN_READABLE_ID_MIN_LENGTH;
export const SECRET_PROVIDER_ID_MAX_LENGTH = HUMAN_READABLE_ID_MAX_LENGTH;

const FALLBACK_ID_PREFIX = 'secret-provider';

/**
 * Returns whether an id can be the id of a secret provider: lowercase letters, digits and hyphens,
 * starting and ending with a letter or a digit.
 */
export const isValidSecretProviderId = (id: string): boolean => isValidId(id);

/**
 * Derives the id of a secret provider from its name, such as `aws-production` from
 * "AWS Production". Adds a numeric suffix when the id is taken, and returns a random id when the
 * name has nothing an id can keep.
 */
export const generateSecretProviderId = ({
  name,
  takenIds,
}: {
  name: string;
  takenIds: ReadonlySet<string>;
}): string =>
  resolveCollisionId(
    generateHumanReadableId(name, { fallbackPrefix: FALLBACK_ID_PREFIX }),
    takenIds,
    generateHumanReadableId(undefined, { fallbackPrefix: FALLBACK_ID_PREFIX })
  );
