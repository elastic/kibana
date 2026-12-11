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

type ObservableTypeSettings = NonNullable<ConfigurationFields['observableTypeSettings']>;

interface TypeSummary {
  customFieldsAdded: number;
  disabledPaths: string[];
}

interface ConfigurationSummary {
  customFieldsAdded: number;
  disabledDefaultFields: Array<{ typeKey: string; path: string }>;
}

const summarizeBuiltInType = ({ key, paths = [] }: ObservableTypeSettings[number]): TypeSummary => {
  const defaultPaths = new Set(DEFAULT_OBSERVABLE_TYPES[key].paths.map(({ path }) => path));

  return {
    customFieldsAdded: paths.filter(({ path }) => !defaultPaths.has(path)).length,
    disabledPaths: paths
      .filter(({ path, enabled }) => defaultPaths.has(path) && !enabled)
      .map(({ path }) => path),
  };
};

/** Returns nothing when the configuration is not counted: another owner, or no settings. */
const summarizeConfiguration = ({
  owner,
  observableTypes = [],
  observableTypeSettings = [],
}: ConfigurationFields): ConfigurationSummary | undefined => {
  if (owner !== SECURITY_SOLUTION_OWNER || observableTypeSettings.length === 0) {
    return undefined;
  }

  const customTypeKeys = new Set(observableTypes.map(({ key }) => key));
  const summary: ConfigurationSummary = { customFieldsAdded: 0, disabledDefaultFields: [] };

  observableTypeSettings.forEach((typeSettings) => {
    const { key, paths = [] } = typeSettings;

    // Keys of custom types are free text, so a key such as `constructor` must not read the prototype.
    if (Object.hasOwn(DEFAULT_OBSERVABLE_TYPES, key)) {
      const { customFieldsAdded, disabledPaths } = summarizeBuiltInType(typeSettings);
      summary.customFieldsAdded += customFieldsAdded;
      disabledPaths.forEach((path) => summary.disabledDefaultFields.push({ typeKey: key, path }));
    } else if (customTypeKeys.has(key)) {
      summary.customFieldsAdded += paths.length;
    }
  });

  return summary;
};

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

  // A point in time keeps the page order stable, so no document repeats or is skipped.
  const finder = savedObjectsClient.createPointInTimeFinder<ConfigurationFields>({
    type: CASE_CONFIGURE_SAVED_OBJECT,
    perPage: PER_PAGE,
    namespaces: ['*'],
    fields: ['owner', 'observableTypes', 'observableTypeSettings'],
  });

  try {
    let page = 0;

    for await (const { saved_objects: savedObjects } of finder.find()) {
      savedObjects.forEach(({ attributes }) => {
        const summary = summarizeConfiguration(attributes);
        if (summary === undefined) {
          return;
        }

        configurationsWithSettings++;
        customFieldsAdded += summary.customFieldsAdded;
        summary.disabledDefaultFields.forEach(({ typeKey, path }) => {
          const id = `${typeKey}\n${path}`;
          const row = disabledCounts.get(id) ?? { typeKey, path, count: 0 };
          disabledCounts.set(id, { ...row, count: row.count + 1 });
        });
      });

      page++;
      if (page >= MAX_PAGES) {
        break;
      }
    }
  } finally {
    await finder.close();
  }

  const disabledDefaultFields = [...disabledCounts.values()]
    .sort(
      (a, b) =>
        b.count - a.count || a.typeKey.localeCompare(b.typeKey) || a.path.localeCompare(b.path)
    )
    .slice(0, MAX_DISABLED_DEFAULT_FIELDS);

  return { configurationsWithSettings, customFieldsAdded, disabledDefaultFields };
};
