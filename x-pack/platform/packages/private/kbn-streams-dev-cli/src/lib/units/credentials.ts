/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFailError } from '@kbn/dev-cli-errors';
import type { StreamsUnit } from '@kbn/streams-schema';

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

/**
 * Produces the plaintext for the credentials a publish request has to carry, the way a
 * user would:
 *
 * - The key of a local Elasticsearch destination is not sent. Kibana mints it when it saves
 *   the unit, scoped to exactly the indices that destination writes to, keeps it while the
 *   destination's targets stay the same, and revokes it when the destination goes.
 * - Anything else (S3 keys, a remote cluster's API key) is something only the developer
 *   has, so it comes from the environment.
 */
export const resolveCredentials = (
  unit: StreamsUnit.Configuration,
  env: NodeJS.ProcessEnv = process.env
): StreamsUnit.Secrets => {
  const secrets: StreamsUnit.Secrets = {};
  const missingEnv: string[] = [];

  for (const reference of findCredentialReferences(unit)) {
    // Two components may share one credential by referencing the same name.
    if (reference.name in secrets || isLocalElasticsearchKey(reference)) {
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
