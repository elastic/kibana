/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isValidSecretName, SecretUndecryptableError } from '@kbn/secrets';
import type { SecretsStorage } from '../client/storage';
import type { ResolvedSecrets, SecretsResolver, UnreadableSecret } from './types';

export interface CreateSecretsResolverParams {
  /** The secrets of one space. */
  readonly storage: SecretsStorage;
}

type Read =
  | { readonly kind: 'found'; readonly name: string; readonly value: string }
  | { readonly kind: 'missing'; readonly name: string }
  | {
      readonly kind: 'unreadable';
      readonly name: string;
      readonly message: string;
    };

/** Creates the resolver of the secrets of one space. */
export const createSecretsResolver = ({
  storage,
}: CreateSecretsResolverParams): SecretsResolver => {
  const read = async (name: string): Promise<Read> => {
    // A name that cannot be a secret's does not reach storage.
    if (!isValidSecretName(name)) {
      return { kind: 'missing', name };
    }
    try {
      const stored = await storage.get({ name });
      return stored
        ? { kind: 'found', name, value: stored.entry.value }
        : { kind: 'missing', name };
    } catch (error) {
      if (error instanceof SecretUndecryptableError) {
        return { kind: 'unreadable', name, message: error.message };
      }
      throw error;
    }
  };

  return {
    resolve: async ({ names }): Promise<ResolvedSecrets> => {
      const reads = await Promise.all([...new Set(names)].map(read));
      const values = new Map<string, string>();
      const missing: string[] = [];
      const unreadable: UnreadableSecret[] = [];
      for (const result of reads) {
        if (result.kind === 'found') {
          values.set(result.name, result.value);
        } else if (result.kind === 'missing') {
          missing.push(result.name);
        } else {
          unreadable.push({ name: result.name, message: result.message });
        }
      }
      return { values, missing, unreadable };
    },
  };
};
