/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A secret that exists but whose value cannot be read, because it no longer decrypts. */
export interface UnreadableSecret {
  readonly name: string;
  /** Names the secret and never contains its value. */
  readonly message: string;
}

export interface ResolvedSecrets {
  /** The value of every secret that was found and could be read, by name. */
  readonly values: ReadonlyMap<string, string>;
  /** The names that no secret of the space has. */
  readonly missing: readonly string[];
  readonly unreadable: readonly UnreadableSecret[];
  /**
   * The names that cannot be a secret's, as given and of any length. They are neither read nor
   * recorded in the audit log.
   */
  readonly invalid: readonly string[];
}

/**
 * Reads the values of the secrets of one space, for the server-side code that uses them. It is
 * separate from `SecretsClient` on purpose: the client is what HTTP routes hold, and nothing
 * reachable from a route can return a value. Every read is recorded in the audit log.
 */
export interface SecretsResolver {
  /**
   * Returns the values of the named secrets. A name that is missing, unreadable or invalid does
   * not throw: it is reported in the result, so that a caller can report every problem at once.
   * Throws `SecretsUnavailableError` when secrets cannot be used in this Kibana, and
   * `SecretValidationError` (before any read) for more than `SECRETS_MAX_PER_RESOLVE` names. Any
   * other failure, such as a storage error or a malformed stored secret, also throws.
   */
  resolve(params: { names: readonly string[] }): Promise<ResolvedSecrets>;
}
