/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import type { StreamsUnit } from '@kbn/streams-schema';
import { credentialReferenceName } from '../unit_config/remote_destinations_to_probe';

type UnitConfiguration = StreamsUnit.Configuration;
type UnitComponent =
  | UnitConfiguration['sources'][number]
  | NonNullable<UnitConfiguration['processors']>[number]
  | UnitConfiguration['destinations'][number];

/** A `{ credential: <name> }` reference of a unit whose secret only the user can supply. */
export interface DraftCredential {
  component_id: string;
  component_type: string;
  field: string;
  credential: string;
}

const LOCAL_ELASTICSEARCH_TYPE = 'elasticsearch';
const API_KEY_ENTRY = 'api_key';
const ENDPOINT_ENTRY = 'endpoint';

/** Shaped like an encoded API key, so a draft compiles before the user has entered the real one. */
const DRAFT_SECRET_PLACEHOLDER = 'c3RyZWFtcy1kcmFmdC1jaGVjazpwbGFjZWhvbGRlcg==';

const componentsOf = (unit: UnitConfiguration): UnitComponent[] => [
  ...unit.sources,
  ...(unit.processors ?? []),
  ...unit.destinations,
];

const entryValue = (component: UnitComponent, name: string): unknown =>
  component.config?.find((entry) => entry.name === name)?.value;

/** Whether `baseline` already holds this reference, bound to the same cluster for a remote key. */
const isReferenceInBaseline = ({
  component,
  entryName,
  credential,
  baseline,
}: {
  component: UnitComponent;
  entryName: string;
  credential: string;
  baseline: UnitComponent | undefined;
}): boolean =>
  baseline !== undefined &&
  baseline.type === component.type &&
  credentialReferenceName(entryValue(baseline, entryName)) === credential &&
  isEqual(entryValue(baseline, ENDPOINT_ENTRY), entryValue(component, ENDPOINT_ENTRY));

/**
 * The `{ credential: <name> }` references of `unit` that `baseline` does not already hold, so
 * their secret has to come from the user. The key of a local Elasticsearch destination is left
 * out when only that destination uses it: Kibana creates that key on save.
 */
export const findCredentialsNeedingSecret = ({
  unit,
  baseline,
}: {
  unit: UnitConfiguration;
  baseline: UnitConfiguration;
}): DraftCredential[] => {
  const baselineById = new Map(
    componentsOf(baseline).map((component) => [component.id, component])
  );
  const references = componentsOf(unit).flatMap((component) =>
    (component.config ?? []).flatMap((entry) => {
      const credential = credentialReferenceName(entry.value);
      return credential === undefined ? [] : [{ component, entryName: entry.name, credential }];
    })
  );
  const useCount = new Map<string, number>();
  for (const { credential } of references) {
    useCount.set(credential, (useCount.get(credential) ?? 0) + 1);
  }

  return references.flatMap(({ component, entryName, credential }) => {
    const isMintedByKibana =
      component.type === LOCAL_ELASTICSEARCH_TYPE &&
      entryName === API_KEY_ENTRY &&
      useCount.get(credential) === 1;
    if (
      isMintedByKibana ||
      isReferenceInBaseline({
        component,
        entryName,
        credential,
        baseline: baselineById.get(component.id),
      })
    ) {
      return [];
    }
    return [
      {
        component_id: component.id,
        component_type: component.type,
        field: entryName,
        credential,
      },
    ];
  });
};

/** A placeholder for each of `credentials`, so a dry run can compile the unit without the real secrets. */
export const placeholderSecretsFor = (credentials: DraftCredential[]): StreamsUnit.Secrets =>
  Object.fromEntries(credentials.map(({ credential }) => [credential, DRAFT_SECRET_PLACEHOLDER]));
