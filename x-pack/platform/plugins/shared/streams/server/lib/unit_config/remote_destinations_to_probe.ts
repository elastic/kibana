/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';

const REMOTE_ELASTICSEARCH_TYPE = 'remote_elasticsearch';

export interface RemoteDestinationToProbe {
  id: string;
  endpoint: string;
  apiKey: string | undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The PUT route does not schema-validate the unit, so every level is checked before it is read.
const destinationsOf = (unit: StreamsUnit.Configuration | undefined): unknown[] =>
  Array.isArray(unit?.destinations) ? unit.destinations : [];

const configValue = (config: unknown, name: string): unknown =>
  Array.isArray(config)
    ? config.find((entry) => isRecord(entry) && entry.name === name)?.value
    : undefined;

/** The secret name of a `{ credential: <name> }` config value, or undefined for any other value. */
export const credentialReferenceName = (value: unknown): string | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const keys = Object.keys(value);
  const { credential } = value as { credential?: unknown };
  return keys.length === 1 && keys[0] === 'credential' && typeof credential === 'string'
    ? credential
    : undefined;
};

const resolveApiKey = (value: unknown, secrets: StreamsUnit.Secrets): string | undefined => {
  const name = credentialReferenceName(value);
  return name !== undefined && Object.hasOwn(secrets, name) ? secrets[name] : undefined;
};

const toRemoteDestination = (
  destination: unknown,
  secrets: StreamsUnit.Secrets
): RemoteDestinationToProbe | undefined => {
  if (
    !isRecord(destination) ||
    destination.type !== REMOTE_ELASTICSEARCH_TYPE ||
    typeof destination.id !== 'string'
  ) {
    return undefined;
  }
  const endpoint = configValue(destination.config, 'endpoint');
  if (typeof endpoint !== 'string') {
    return undefined;
  }
  return {
    id: destination.id,
    endpoint,
    apiKey: resolveApiKey(configValue(destination.config, 'api_key'), secrets),
  };
};

// The probe and the collector use the path too, so a proxy could route by it.
const clusterOf = (endpoint: string): string => {
  try {
    const { origin, pathname } = new URL(endpoint);
    return `${origin}${pathname.replace(/\/+$/, '')}`;
  } catch {
    return endpoint;
  }
};

interface RemoteKeyBinding {
  id: string;
  cluster: string;
  credentialName: string | undefined;
}

const toKeyBinding = (destination: unknown): RemoteKeyBinding | undefined => {
  if (
    !isRecord(destination) ||
    destination.type !== REMOTE_ELASTICSEARCH_TYPE ||
    typeof destination.id !== 'string'
  ) {
    return undefined;
  }
  const endpoint = configValue(destination.config, 'endpoint');
  return typeof endpoint === 'string'
    ? {
        id: destination.id,
        cluster: clusterOf(endpoint),
        credentialName: credentialReferenceName(configValue(destination.config, 'api_key')),
      }
    : undefined;
};

/**
 * Remote destinations that would send a stored key to another cluster or destination than the one
 * it was entered for. Each needs its key in the request.
 */
export const findRemoteDestinationsReusingStoredKey = ({
  unit,
  suppliedSecrets,
  previousUnit,
}: {
  unit: StreamsUnit.Configuration;
  suppliedSecrets: StreamsUnit.Secrets;
  previousUnit: StreamsUnit.Configuration | undefined;
}): string[] => {
  const previousById = new Map(
    destinationsOf(previousUnit).flatMap((destination) => {
      const binding = toKeyBinding(destination);
      return binding ? [[binding.id, binding] as const] : [];
    })
  );
  return destinationsOf(unit).flatMap((destination) => {
    const binding = toKeyBinding(destination);
    if (!binding?.credentialName || Object.hasOwn(suppliedSecrets, binding.credentialName)) {
      return [];
    }
    const previous = previousById.get(binding.id);
    const isSameBinding =
      previous?.credentialName === binding.credentialName && previous.cluster === binding.cluster;
    return isSameBinding ? [] : [binding.id];
  });
};

interface CredentialReference {
  component: unknown;
  entryName: unknown;
}

export interface SharedRemoteKey {
  credentialName: string;
  /** The remote destinations that use the credential, or the one its stored key was entered for. */
  destinationIds: string[];
  components: unknown[];
  /** Whether only the stored unit binds the credential to a remote destination. */
  isStoredKey: boolean;
}

/**
 * Credentials that the `api_key` of a remote destination uses and something else references. A
 * stored remote key that no remote destination uses any more counts too, unless the request sends it.
 */
export const findComponentsSharingRemoteKey = ({
  unit,
  references,
  suppliedSecrets,
  previousUnit,
}: {
  unit: StreamsUnit.Configuration;
  references: ReadonlyMap<string, readonly CredentialReference[]>;
  suppliedSecrets: StreamsUnit.Secrets;
  previousUnit: StreamsUnit.Configuration | undefined;
}): SharedRemoteKey[] => {
  const remoteIdByDestination = new Map(
    destinationsOf(unit).flatMap((destination) => {
      const binding = toKeyBinding(destination);
      return binding ? [[destination, binding.id] as const] : [];
    })
  );
  const storedOwnerByCredential = new Map<string, string>();
  for (const destination of destinationsOf(previousUnit)) {
    const binding = toKeyBinding(destination);
    if (
      binding?.credentialName !== undefined &&
      !storedOwnerByCredential.has(binding.credentialName)
    ) {
      storedOwnerByCredential.set(binding.credentialName, binding.id);
    }
  }
  return [...references].flatMap(([credentialName, credentialReferences]): SharedRemoteKey[] => {
    const destinationIds: string[] = [];
    const components: unknown[] = [];
    for (const { component, entryName } of credentialReferences) {
      const remoteId = entryName === 'api_key' ? remoteIdByDestination.get(component) : undefined;
      if (remoteId === undefined) {
        components.push(component);
      } else {
        destinationIds.push(remoteId);
      }
    }
    if (components.length === 0) {
      return [];
    }
    const shared = { credentialName, components: [...new Set(components)] };
    if (destinationIds.length > 0) {
      return [{ ...shared, destinationIds: [...new Set(destinationIds)], isStoredKey: false }];
    }
    const storedOwner = storedOwnerByCredential.get(credentialName);
    return storedOwner !== undefined && !Object.hasOwn(suppliedSecrets, credentialName)
      ? [{ ...shared, destinationIds: [storedOwner], isStoredKey: true }]
      : [];
  });
};

/** Remote destinations that are new on the unit or whose endpoint or key changed since the stored unit. */
export const selectRemoteDestinationsToProbe = ({
  unit,
  secrets,
  previousUnit,
  previousSecrets,
}: {
  unit: StreamsUnit.Configuration;
  secrets: StreamsUnit.Secrets;
  previousUnit: StreamsUnit.Configuration | undefined;
  previousSecrets: StreamsUnit.Secrets;
}): RemoteDestinationToProbe[] => {
  const previousById = new Map(
    destinationsOf(previousUnit).flatMap((destination) => {
      const remote = toRemoteDestination(destination, previousSecrets);
      return remote ? [[remote.id, remote] as const] : [];
    })
  );

  return destinationsOf(unit).flatMap((destination) => {
    const remote = toRemoteDestination(destination, secrets);
    if (!remote) {
      return [];
    }
    const previous = previousById.get(remote.id);
    const changed =
      !previous || previous.endpoint !== remote.endpoint || previous.apiKey !== remote.apiKey;
    return changed ? [remote] : [];
  });
};
