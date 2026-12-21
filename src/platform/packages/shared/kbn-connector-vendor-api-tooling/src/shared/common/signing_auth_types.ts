/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Auth types that sign each request with a secret the emulator never checks, so any credential
 * works: AWS Signature V4, Azure Storage shared keys, Duo's HMAC and Cortex XDR's advanced keys.
 * `signing_auth_emulation.test.ts` sends a request signed by each through the emulator.
 *
 * The emulator routes a signed request by its host, or, for a host that comes from the connector's
 * config (a tenant's, an account's), by the `emulate-<id>` credential the signature carries: the
 * access key ID, integration key or API key ID, or, for Azure shared keys, the account name.
 */
export const SIGNING_AUTH_TYPES: ReadonlySet<string> = new Set([
  'aws_credentials',
  'azure_shared_key',
  'duo_hmac',
  'cortex_xdr_advanced_key',
]);
