/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * `@kbn/sandbox-plugin` — server-side public API.
 *
 * The sandbox plugin exposes gVisor sandbox pods to other Kibana plugins via a
 * simple session abstraction. Declare `sandbox` as an optional plugin in your
 * `kibana.jsonc` and consume {@link SandboxPluginStart} from your `start` deps.
 *
 * **Configuration** (`kibana.yml` / `kibana.dev.yml`):
 * ```yaml
 * xpack.sandbox:
 *   enabled: true
 *   host: <sandbox-api-host>
 *   port: 9090          # gRPC port (default)
 *   api_key: <key>
 *   ssl:                               # PEM file paths
 *     certificate_authorities: <path>  # optional CA for server cert verification
 *     certificate: <path>              # optional client cert (mTLS), requires key
 *     key: <path>                      # optional client key  (mTLS), requires certificate
 * ```
 *
 * `certificate` and `key` must be set together. Without them, Kibana connects
 * without a client certificate and relies on `api_key` alone.
 * Prefer ECDSA P-384 (`secp384r1`) certificates; Ed25519/Ed448 credentials log
 * a startup warning.
 * When `enabled` is `true`, Kibana fails to start if a configured file cannot
 * be read.
 *
 * When `enabled` is `false` (the default), or when `api_key` is absent,
 * `SandboxPluginStart.getSession` throws a descriptive error for every call.
 */

import type { PluginInitializerContext } from '@kbn/core/server';

export { config } from './config';
export type { SandboxPluginConfig } from './config';

export async function plugin(initializerContext: PluginInitializerContext) {
  const { SandboxPlugin } = await import('./plugin');
  return new SandboxPlugin(initializerContext);
}

export type { SandboxSession } from './sandbox_session';
export type { SandboxRpcInfo, SandboxRpcResult } from './rpc';
// Light on purpose: rpc.ts does not load gRPC, which the plugin entry point defers.
export { SandboxRpcError, sandboxRpcLogMeta } from './rpc';
export type { SandboxPluginSetup, SandboxPluginStart } from './plugin';
export type {
  RunCommandParams,
  RunCommandResult,
  SecretEnvKey,
  FileMetadata,
  ReadFileResult,
  WriteFileResult,
  FinishSessionResult,
} from './grpc_client';
