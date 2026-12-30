/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IUiSettingsClient, Logger } from '@kbn/core/server';
import type { DataViewsService } from '@kbn/data-views-plugin/common';
import type { SerializedFieldFormat } from '@kbn/field-formats-plugin/common';
import { FIELD_FORMAT_IDS } from '@kbn/field-formats-plugin/common';
import { DEFAULT_FIELD_FORMATS_VERSION_KEY } from '../../../../../common/constants';

export interface DefaultFieldFormat {
  readonly field: string;
  readonly format: SerializedFieldFormat;
  /** Version that introduced this default. Bump it when adding new defaults, never edit existing ones. */
  readonly version: number;
}

const BYTES_FORMAT: SerializedFieldFormat = { id: FIELD_FORMAT_IDS.BYTES };
const URL_FORMAT: SerializedFieldFormat = { id: FIELD_FORMAT_IDS.URL };

export const DEFAULT_FIELD_FORMATS: readonly DefaultFieldFormat[] = [
  { field: 'event.url', format: URL_FORMAT, version: 1 },
  { field: 'event.reference', format: URL_FORMAT, version: 1 },
  { field: 'source.bytes', format: BYTES_FORMAT, version: 1 },
  { field: 'destination.bytes', format: BYTES_FORMAT, version: 1 },
  { field: 'network.bytes', format: BYTES_FORMAT, version: 1 },
  {
    field: 'event.duration',
    format: {
      id: FIELD_FORMAT_IDS.DURATION,
      params: { inputFormat: 'nanoseconds', outputFormat: 'humanizePrecise', outputPrecision: 2 },
    },
    version: 1,
  },
];

const getLatestVersion = (defaults: readonly DefaultFieldFormat[]): number =>
  Math.max(0, ...defaults.map(({ version }) => version));

/**
 * Adds default field formats newer than the seeded version to fields without a formatter,
 * so formatters an admin later changes or removes are preserved.
 */
export const seedDefaultFieldFormats = async ({
  dataViewsService,
  uiSettingsClient,
  dataViewId,
  logger,
  defaultFieldFormats = DEFAULT_FIELD_FORMATS,
}: {
  dataViewsService: DataViewsService;
  uiSettingsClient: IUiSettingsClient;
  dataViewId: string;
  logger: Logger;
  defaultFieldFormats?: readonly DefaultFieldFormat[];
}): Promise<void> => {
  try {
    const latestVersion = getLatestVersion(defaultFieldFormats);
    const seededVersion = await uiSettingsClient.get<number>(DEFAULT_FIELD_FORMATS_VERSION_KEY);
    if (seededVersion >= latestVersion) return;

    const dataView = await dataViewsService.get(dataViewId);
    const formatsToAdd = defaultFieldFormats.filter(
      ({ field, version }) => version > seededVersion && !dataView.fieldFormatMap[field]
    );

    if (formatsToAdd.length > 0) {
      formatsToAdd.forEach(({ field, format }) => dataView.setFieldFormat(field, format));
      await dataViewsService.updateSavedObject(dataView);
    }

    await uiSettingsClient.set(DEFAULT_FIELD_FORMATS_VERSION_KEY, latestVersion);
  } catch (error) {
    logger.warn(
      `Unable to add default field formats to data view '${dataViewId}': ${error.message}`
    );
  }
};
