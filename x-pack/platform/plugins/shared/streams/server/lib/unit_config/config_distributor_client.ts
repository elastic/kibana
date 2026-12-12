/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import YAML from 'yaml';
import type { Logger } from '@kbn/logging';
import type { ComponentCatalogue, ComponentValidationResult } from '@kbn/streams-schema';
import { StatusError } from '../streams/errors/status_error';
import { createTargetIdResolver, type ResolveTargetId } from './distributor_target_id';
import {
  createServiceTransport,
  type ServiceFetch,
  type ServiceSslConfig,
} from './service_transport';
import type {
  FetchComponentCatalogue,
  UnitConfigHooks,
  UnitCredential,
  UnitValidationResult,
  ValidateComponent,
} from './types';
import { serializeUnitYaml } from './unit_yaml';
import { parseValidationVerdict, unitValidationError } from './validation_verdict';

export interface ConfigDistributorClientConfig {
  url?: string;
  ssl: ServiceSslConfig;
}

export type ConfigDistributorClient = Required<Pick<UnitConfigHooks, 'publish' | 'validate'>> & {
  /** The `target_id` the distributor derives from this client's certificate. */
  resolveTargetId: ResolveTargetId;
  /** `GET /v1/components`, revalidated with the ETag of the copy the caller holds. */
  fetchComponentCatalogue: FetchComponentCatalogue;
  /** `POST /v1/components/validate` for one component, before any unit holds it. */
  validateComponent: ValidateComponent;
};

const SERVICE_NAME = 'streams-config-distributor';

const VALIDATE_PATH = '/v1/units/validate';
// Distributors before streams-config-distributor#441 serve validate here. Drop once every target runs #441.
const LEGACY_VALIDATE_PATH = '/v1/validate';
const COMPONENTS_PATH = '/v1/components';
const COMPONENTS_VALIDATE_PATH = '/v1/components/validate';

// The streams-config-distributor docs recipe. Unchanged secrets keep their stored blob, so the hash is stable.
const hashUnitPublishPayload = (unitYaml: string, credentials: UnitCredential[]): string => {
  const hash = createHash('sha256').update(unitYaml, 'utf8');

  if (credentials.length > 0) {
    const pairs = [...credentials]
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .map(({ name, ciphertext }) => [name, ciphertext]);
    hash.update(`\n${JSON.stringify(pairs)}`, 'utf8');
  }

  return hash.digest('hex');
};

export const createConfigDistributorClient = ({
  config,
  logger,
  fallbackTargetId,
  fetchImpl,
}: {
  config: ConfigDistributorClientConfig;
  logger: Logger;
  /** Used as `target_id` only when no client certificate is configured (local fake distributor). */
  fallbackTargetId?: string;
  fetchImpl?: ServiceFetch;
}): ConfigDistributorClient => {
  const baseUrl = config.url?.replace(/\/$/, '');

  if (!baseUrl) {
    const distributorNotConfigured = (operation: string): never => {
      const message = `streams-config-distributor URL is not configured; skipping ${operation}.`;
      logger.debug(message);
      throw new StatusError(message, 503);
    };

    return {
      publish: async (): Promise<void> => distributorNotConfigured('unit publish'),
      validate: async (): Promise<UnitValidationResult> =>
        distributorNotConfigured('unit validation'),
      resolveTargetId: () => distributorNotConfigured('target id resolution'),
      fetchComponentCatalogue: async () => distributorNotConfigured('the component catalogue'),
      validateComponent: async (): Promise<ComponentValidationResult> =>
        distributorNotConfigured('component validation'),
    };
  }

  const { request, certificate } = createServiceTransport({
    serviceName: SERVICE_NAME,
    baseUrl,
    ssl: config.ssl ?? {},
    logger,
    fetchImpl,
  });
  const resolveTargetId = createTargetIdResolver({ certificate, fallbackTargetId, logger });

  return {
    publish: async ({ unitId, unit, credentials, signal }) => {
      const unitYaml = serializeUnitYaml(unit);
      const configHash = hashUnitPublishPayload(unitYaml, credentials);

      logger.debug(`Publishing Streams unit [${unitId}] to config distributor`);

      const response = await request({
        path: `/v1/units/${encodeURIComponent(unitId)}`,
        method: 'PUT',
        body: JSON.stringify({
          unit_yaml: unitYaml,
          config_hash: configHash,
          ...credentialsField(credentials),
        }),
        signal,
      });

      if (!response.ok) {
        throw statusErrorFromDistributorResponse(
          `Failed to publish Streams unit [${unitId}] to config distributor`,
          response
        );
      }
    },
    validate: async ({ unit, credentials, signal }) => {
      const unitYaml = serializeUnitYaml(unit);

      logger.debug('Validating Streams unit with config distributor');

      // The distributor compiles references during validate too, so it needs the same blobs.
      const body = JSON.stringify({ unit_yaml: unitYaml, ...credentialsField(credentials) });
      let response = await request({ path: VALIDATE_PATH, method: 'POST', body, signal });
      // An older distributor answers 405 here, because the path matches its `PUT /v1/units/{unitId}`.
      if (response.status === 405) {
        response = await request({ path: LEGACY_VALIDATE_PATH, method: 'POST', body, signal });
      }

      const parsed = parseValidationVerdict(response.text);

      if (parsed?.valid) {
        return {
          ...compiledConfigResult(parsed.compiled_config),
          ...(parsed.diagnostics.length > 0 ? { diagnostics: parsed.diagnostics } : {}),
        };
      }

      if (parsed) {
        throw unitValidationError(parsed.diagnostics);
      }

      throw statusErrorFromDistributorResponse('Failed to validate Streams unit', response);
    },
    resolveTargetId,
    fetchComponentCatalogue: async ({ etag, signal }) => {
      logger.debug('Fetching the Streams component catalogue from config distributor');

      const response = await request({
        path: COMPONENTS_PATH,
        method: 'GET',
        headers: etag ? { 'if-none-match': etag } : {},
        signal,
      });

      if (response.status === 304) {
        return { notModified: true };
      }

      if (!response.ok) {
        throw statusErrorFromDistributorResponse(
          'Failed to fetch the Streams component catalogue',
          response
        );
      }

      const catalogue = parseComponentCatalogue(response.text);
      if (!catalogue) {
        throw new StatusError(
          'streams-config-distributor returned a component catalogue Kibana cannot read.',
          502
        );
      }

      return { notModified: false, catalogue, etag: response.header('etag') };
    },
    validateComponent: async ({ kind, component, signal }) => {
      logger.debug(`Validating Streams ${kind} [${component.id}] with config distributor`);

      const response = await request({
        path: COMPONENTS_VALIDATE_PATH,
        method: 'POST',
        body: JSON.stringify({ kind, configuration: YAML.stringify(component) }),
        signal,
      });

      // An invalid component is a 400 that still carries the verdict.
      const parsed = parseValidationVerdict(response.text);
      if (parsed && (response.ok || response.status === 400)) {
        return { valid: parsed.valid, diagnostics: parsed.diagnostics };
      }

      // Distributors before streams-config-distributor#429 have no such route. That is version
      // skew on the backend, not a request the caller could fix.
      if (response.status === 404) {
        throw new StatusError(
          'streams-config-distributor does not support component validation (streams-config-distributor#429).',
          502
        );
      }

      throw statusErrorFromDistributorResponse('Failed to validate Streams component', response);
    },
  };
};

const credentialsField = (credentials: UnitCredential[]): { credentials?: UnitCredential[] } =>
  credentials.length > 0 ? { credentials } : {};

// The distributor answers 401/403 when it rejects Kibana's client certificate. Passed through, a 401
// logs the browser session out and a 403 reads as missing Kibana privileges, so both become 502.
const DISTRIBUTOR_CERTIFICATE_STATUSES: ReadonlySet<number> = new Set([401, 403]);

/**
 * Whether a failed publish is one the distributor answered with a 4xx, so it stored nothing. A
 * timeout, a network error, a 5xx and a certificate rejection all reach Kibana as a 502.
 */
export const isPublishRejectedByDistributor = (error: unknown): boolean =>
  error instanceof StatusError && error.statusCode >= 400 && error.statusCode < 500;

const statusErrorFromDistributorResponse = (
  prefix: string,
  response: { status: number; text: string }
): StatusError => {
  const { status, text } = response;
  const isClientError =
    status >= 400 && status < 500 && !DISTRIBUTOR_CERTIFICATE_STATUSES.has(status);
  return new StatusError(`${prefix}: ${status} ${text}`, isClientError ? status : 502);
};

const compiledConfigResult = (compiledConfig: string | undefined): UnitValidationResult => {
  if (typeof compiledConfig !== 'string' || compiledConfig.length === 0) {
    return {};
  }

  return { compiled_config: compiledConfig };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

// Only the envelope is checked. The streams-api-driven-components schema owns the content, and the
// UI renders field types it does not know with a fallback control.
const isComponentCatalogue = (value: unknown): value is ComponentCatalogue =>
  isRecord(value) &&
  typeof value.schema_version === 'string' &&
  typeof value.component_revision === 'string' &&
  Array.isArray(value.components) &&
  isRecord(value.metadata) &&
  Array.isArray(value.definitions);

const parseComponentCatalogue = (text: string): ComponentCatalogue | undefined => {
  try {
    const parsed: unknown = JSON.parse(text);
    return isComponentCatalogue(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};
