/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CASE_CONFIGURE_SAVED_OBJECT, SECURITY_SOLUTION_OWNER } from '../../../common/constants';
import { DEFAULT_OBSERVABLE_TYPES } from '../../../common/observables/default_observable_types';
import type { ConfigurationPersistedAttributes } from '../../common/types/configure';
import type { CasesTelemetry, CollectTelemetryDataParams, DisabledDefaultFieldRow } from '../types';

const PER_PAGE = 1000;
/** Configurations are one per owner per space, so 10 pages leave ample headroom. */
const MAX_PAGES = 10;
const MAX_DISABLED_DEFAULT_FIELDS = 20;

type ConfigurationFields = Pick<
  ConfigurationPersistedAttributes,
  'owner' | 'observableTypes' | 'observableTypeSettings'
>;

/**
 * Collects how the security solution configurations customize observable extraction. The
 * settings are not indexed, so the documents are read and counted here. Only built-in type keys
 * and their default paths are reported as strings.
 */
export const getObservableTypeSettingsTelemetryData = async ({
  savedObjectsClient,
}: CollectTelemetryDataParams): Promise<CasesTelemetry['observableTypeSettings']> => {
  let configurationsWithSettings = 0;
  let customFieldsAdded = 0;
  const disabledCounts = new Map<string, DisabledDefaultFieldRow>();

  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await savedObjectsClient.find<ConfigurationFields>({
      page,
      perPage: PER_PAGE,
      type: CASE_CONFIGURE_SAVED_OBJECT,
      namespaces: ['*'],
      fields: ['owner', 'observableTypes', 'observableTypeSettings'],
    });

    for (const { attributes } of res.saved_objects) {
      const { owner, observableTypes = [], observableTypeSettings = [] } = attributes;

      if (owner === SECURITY_SOLUTION_OWNER && observableTypeSettings.length > 0) {
        configurationsWithSettings++;
        const customTypeKeys = new Set(observableTypes.map(({ key }) => key));

        for (const { key, paths = [] } of observableTypeSettings) {
          // Keys of custom types are free text, so a key such as `constructor` must not read the prototype.
          if (Object.hasOwn(DEFAULT_OBSERVABLE_TYPES, key)) {
            const defaultPaths = new Set(DEFAULT_OBSERVABLE_TYPES[key].paths.map((p) => p.path));

            for (const { path, enabled } of paths) {
              if (!defaultPaths.has(path)) {
                customFieldsAdded++;
              } else if (!enabled) {
                const id = `${key}\n${path}`;
                const row = disabledCounts.get(id) ?? { typeKey: key, path, count: 0 };
                disabledCounts.set(id, { ...row, count: row.count + 1 });
              }
            }
          } else if (customTypeKeys.has(key)) {
            customFieldsAdded += paths.length;
          }
        }
      }
    }

    if (res.saved_objects.length < PER_PAGE) {
      break;
    }
  }

  const disabledDefaultFields = [...disabledCounts.values()]
    .sort(
      (a, b) =>
        b.count - a.count || a.typeKey.localeCompare(b.typeKey) || a.path.localeCompare(b.path)
    )
    .slice(0, MAX_DISABLED_DEFAULT_FIELDS);

  return { configurationsWithSettings, customFieldsAdded, disabledDefaultFields };
};
