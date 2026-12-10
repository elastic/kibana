/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SecretsUnavailableError } from '@kbn/secrets';
import type { SecretsResolver } from './types';

/** The resolver for a Kibana that cannot store secrets: every operation says why. */
export const createUnavailableSecretsResolver = ({
  reason,
}: {
  reason: string;
}): SecretsResolver => {
  const unavailable = async (): Promise<never> => {
    throw new SecretsUnavailableError(reason);
  };
  return { resolve: unavailable };
};
