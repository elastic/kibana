/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { uiSettingsServiceMock } from '@kbn/core/server/mocks';
import type { DataView, DataViewsService } from '@kbn/data-views-plugin/common';
import type { SerializedFieldFormat } from '@kbn/field-formats-plugin/common';
import { DEFAULT_FIELD_FORMATS_VERSION_KEY } from '../../../../../common/constants';
import type { DefaultFieldFormat } from './seed_default_field_formats';
import { DEFAULT_FIELD_FORMATS, seedDefaultFieldFormats } from './seed_default_field_formats';

const DATA_VIEW_ID = 'security-solution-default';
const LATEST_VERSION = Math.max(...DEFAULT_FIELD_FORMATS.map(({ version }) => version));

const createDataView = (fieldFormatMap: Record<string, SerializedFieldFormat>) =>
  ({
    id: DATA_VIEW_ID,
    fieldFormatMap,
    setFieldFormat: jest.fn((field: string, format: SerializedFieldFormat) => {
      fieldFormatMap[field] = format;
    }),
  }) as unknown as DataView;

const setup = ({
  seededVersion = 0,
  fieldFormatMap = {},
  defaultFieldFormats,
}: {
  seededVersion?: number;
  fieldFormatMap?: Record<string, SerializedFieldFormat>;
  defaultFieldFormats?: readonly DefaultFieldFormat[];
} = {}) => {
  const dataView = createDataView(fieldFormatMap);
  const dataViewsService = {
    get: jest.fn().mockResolvedValue(dataView),
    updateSavedObject: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<DataViewsService>;
  const uiSettingsClient = uiSettingsServiceMock.createClient();
  uiSettingsClient.get.mockResolvedValue(seededVersion);
  const logger = loggerMock.create();

  const run = () =>
    seedDefaultFieldFormats({
      dataViewsService,
      uiSettingsClient,
      dataViewId: DATA_VIEW_ID,
      logger,
      defaultFieldFormats,
    });

  return { dataView, dataViewsService, uiSettingsClient, logger, run };
};

describe('seedDefaultFieldFormats', () => {
  it('adds all defaults and stores the latest version on first run', async () => {
    const { dataView, dataViewsService, uiSettingsClient, run } = setup();

    await run();

    DEFAULT_FIELD_FORMATS.forEach(({ field, format }) => {
      expect(dataView.fieldFormatMap[field]).toEqual(format);
    });
    expect(dataViewsService.updateSavedObject).toHaveBeenCalledWith(dataView);
    expect(uiSettingsClient.set).toHaveBeenCalledWith(
      DEFAULT_FIELD_FORMATS_VERSION_KEY,
      LATEST_VERSION
    );
  });

  it('does not add back defaults once the latest version is seeded', async () => {
    const { dataViewsService, uiSettingsClient, run } = setup({ seededVersion: LATEST_VERSION });

    await run();

    expect(dataViewsService.get).not.toHaveBeenCalled();
    expect(uiSettingsClient.set).not.toHaveBeenCalled();
  });

  it('keeps formatters already set on the data view', async () => {
    const customFormat: SerializedFieldFormat = { id: 'string', params: { transform: 'upper' } };
    const { dataView, run } = setup({ fieldFormatMap: { 'event.url': customFormat } });

    await run();

    expect(dataView.fieldFormatMap['event.url']).toBe(customFormat);
    expect(dataView.setFieldFormat).not.toHaveBeenCalledWith('event.url', expect.anything());
  });

  it('adds only defaults newer than the seeded version', async () => {
    const defaultFieldFormats: DefaultFieldFormat[] = [
      { field: 'event.url', format: { id: 'url' }, version: 1 },
      { field: 'source.bytes', format: { id: 'bytes' }, version: 2 },
    ];
    const { dataView, uiSettingsClient, run } = setup({ seededVersion: 1, defaultFieldFormats });

    await run();

    expect(dataView.fieldFormatMap).toEqual({ 'source.bytes': { id: 'bytes' } });
    expect(uiSettingsClient.set).toHaveBeenCalledWith(DEFAULT_FIELD_FORMATS_VERSION_KEY, 2);
  });

  it('stores the version without saving when every default field already has a formatter', async () => {
    const fieldFormatMap = Object.fromEntries(
      DEFAULT_FIELD_FORMATS.map(({ field }) => [field, { id: 'string' }])
    );
    const { dataViewsService, uiSettingsClient, run } = setup({ fieldFormatMap });

    await run();

    expect(dataViewsService.updateSavedObject).not.toHaveBeenCalled();
    expect(uiSettingsClient.set).toHaveBeenCalledWith(
      DEFAULT_FIELD_FORMATS_VERSION_KEY,
      LATEST_VERSION
    );
  });

  it('logs a warning and does not store the version when saving fails', async () => {
    const { dataViewsService, uiSettingsClient, logger, run } = setup();
    dataViewsService.updateSavedObject.mockRejectedValue(new Error('conflict'));

    await expect(run()).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('conflict'));
    expect(uiSettingsClient.set).not.toHaveBeenCalled();
  });
});
