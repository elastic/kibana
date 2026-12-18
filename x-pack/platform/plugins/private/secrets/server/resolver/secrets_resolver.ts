/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pMap from 'p-map';
import { isValidSecretName, SecretUndecryptableError } from '@kbn/secrets';
import type { SecretsStorage } from '../client/storage';
import type { ResolvedSecrets, SecretsResolver, UnreadableSecret } from './types';

/** Each name is its own read of Elasticsearch, so a long list must not send them all at once. */
export const READ_CONCURRENCY = 10;

export interface CreateSecretsResolverParams {
  /** The secrets of one space. */
  readonly storage: Pick<SecretsStorage, 'get'>;
}

type Read =
  | { readonly kind: 'found'; readonly name: string; readonly value: string }
  | { readonly kind: 'missing'; readonly name: string }
  | { readonly kind: 'invalid'; readonly name: string }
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
    if (!isValidSecretName(name)) {
      return { kind: 'invalid', name };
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
      const reads = await pMap(new Set(names), read, { concurrency: READ_CONCURRENCY });
      const values = new Map<string, string>();
      const missing: string[] = [];
      const unreadable: UnreadableSecret[] = [];
      const invalid: string[] = [];
      for (const result of reads) {
        switch (result.kind) {
          case 'found':
            values.set(result.name, result.value);
            break;
          case 'missing':
            missing.push(result.name);
            break;
          case 'unreadable':
            unreadable.push({ name: result.name, message: result.message });
            break;
          case 'invalid':
            invalid.push(result.name);
            break;
          default: {
            const unhandled: never = result;
            throw new Error(`Unhandled secret read: ${unhandled}`);
          }
        }
      }
      return { values, missing, unreadable, invalid };
    },
  };
};
