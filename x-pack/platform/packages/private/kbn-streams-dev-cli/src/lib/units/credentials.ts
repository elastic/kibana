/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFailError } from '@kbn/dev-cli-errors';
import { getUnitDestinationWritePatterns } from '@kbn/streams-schema';
import type { StreamsUnit } from '@kbn/streams-schema';
import type { KibanaDevClient } from '../clients/kibana_client';

type Component = StreamsUnit.Configuration['destinations'][number];
type ComponentKind = 'source' | 'processor' | 'destination';

/** One `{ credential: <name> }` reference in a unit, and where it sits. */
export interface CredentialReference {
  /** The credential's name: the key under `secrets` in the publish request. */
  name: string;
  kind: ComponentKind;
  component: Component;
  /** Name of the config entry holding the reference, such as `api_key`. */
  field: string;
}

/**
 * Well-known environment variables for credentials only the developer can supply, by
 * component type and config field. Anything else is read from
 * `STREAMS_CREDENTIAL_<NAME>` (see `getGenericCredentialEnvName`).
 */
const WELL_KNOWN_ENV: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  s3: {
    access_key_id: 'AWS_ACCESS_KEY_ID',
    secret_access_key: 'AWS_SECRET_ACCESS_KEY',
  },
  remote_elasticsearch: {
    api_key: 'STREAMS_REMOTE_ES_API_KEY',
  },
};

/** `s3-archive-secret-access-key` is read from `STREAMS_CREDENTIAL_S3_ARCHIVE_SECRET_ACCESS_KEY`. */
export const getGenericCredentialEnvName = (credentialName: string): string =>
  `STREAMS_CREDENTIAL_${credentialName.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}`;

const isCredentialValue = (value: unknown): value is { credential: string } =>
  typeof value === 'object' &&
  value !== null &&
  Object.keys(value).length === 1 &&
  typeof (value as { credential?: unknown }).credential === 'string';

/**
 * Finds every credential a unit references. Like Kibana, it only looks at top-level config
 * entries whose value is exactly `{ credential: <name> }`.
 */
export const findCredentialReferences = (
  unit: StreamsUnit.Configuration
): CredentialReference[] => {
  const components: Array<[ComponentKind, Component[]]> = [
    ['source', unit.sources],
    ['processor', unit.processors ?? []],
    ['destination', unit.destinations],
  ];

  return components.flatMap(([kind, list]) =>
    list.flatMap((component) =>
      (component.config ?? [])
        .filter(({ value }) => isCredentialValue(value))
        .map(({ name: field, value }) => ({
          name: (value as { credential: string }).credential,
          kind,
          component,
          field,
        }))
    )
  );
};

/** Whether a reference is the API key of a destination writing to this project's Elasticsearch. */
const isLocalElasticsearchKey = ({ kind, component, field }: CredentialReference): boolean =>
  kind === 'destination' && component.type === 'elasticsearch' && field === 'api_key';

export interface CredentialResolverDeps {
  kibana: KibanaDevClient;
  env?: NodeJS.ProcessEnv;
}

/**
 * Produces the plaintext for the credentials a publish request has to carry, the way a
 * user would:
 *
 * - The key of a local Elasticsearch destination is minted by Kibana, scoped to exactly the
 *   indices that destination writes to. This is the request the destination form makes.
 * - Anything else (S3 keys, a remote cluster's API key) is something only the developer
 *   has, so it comes from the environment.
 *
 * Like the map, it sends no key for a destination that is already published with the same
 * targets: Kibana keeps the secret it stored. Kibana revokes the key of a destination a
 * publish removes, so the stored unit is the only safe record of which keys still work.
 */
export const resolveCredentials = async (
  unit: StreamsUnit.Configuration,
  { kibana, env = process.env }: CredentialResolverDeps
): Promise<StreamsUnit.Secrets> => {
  const secrets: StreamsUnit.Secrets = {};
  const missingEnv: string[] = [];
  const published = (await kibana.getUnit())?.unit;
  const storedKeys = published ? findCredentialReferences(published) : [];

  for (const reference of findCredentialReferences(unit)) {
    if (reference.name in secrets) {
      // Two components may share one credential by referencing the same name.
      continue;
    }

    if (isLocalElasticsearchKey(reference)) {
      if (storedKeys.some((stored) => isSameDestinationKey(stored, reference))) {
        continue;
      }
      const { encodedApiKey } = await kibana.createDestinationApiKey(
        reference.component.id,
        getUnitDestinationWritePatterns(reference.component)
      );
      secrets[reference.name] = encodedApiKey;
      continue;
    }

    const wellKnown = WELL_KNOWN_ENV[reference.component.type]?.[reference.field];
    const generic = getGenericCredentialEnvName(reference.name);
    const value = (wellKnown && env[wellKnown]) || env[generic];
    if (value) {
      secrets[reference.name] = value;
    } else {
      missingEnv.push(
        `  ${reference.component.id}.${reference.field}: set ${
          wellKnown ? `${wellKnown} or ` : ''
        }${generic}`
      );
    }
  }

  if (missingEnv.length > 0) {
    throw createFailError(
      `The unit references credentials the environment does not provide:\n${missingEnv.join('\n')}`
    );
  }
  return secrets;
};

/** Whether a published key belongs to the same destination and covers the same targets. */
const isSameDestinationKey = (stored: CredentialReference, wanted: CredentialReference): boolean =>
  isLocalElasticsearchKey(stored) &&
  stored.name === wanted.name &&
  stored.component.id === wanted.component.id &&
  isSameList(
    getUnitDestinationWritePatterns(stored.component),
    getUnitDestinationWritePatterns(wanted.component)
  );

const isSameList = (a: string[], b: string[]): boolean =>
  a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');
