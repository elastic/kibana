/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fromByteArray } from 'base64-js';
import type {
  HasImportPermission,
  PreviewTikaResponse,
  AnalysisResult,
  ImportFactoryOptions,
  OcrModel,
} from '@kbn/file-upload-common';
import { lazyLoadModules } from '../lazy_load_bundle';
import type { IImporter } from '../importer';
import type {
  getMaxBytes,
  getMaxBytesFormatted,
  getMaxTikaBytes,
  getMaxTikaBytesFormatted,
} from '../importer/get_max_bytes';
import { GeoUploadWizardAsyncWrapper } from './geo_upload_wizard_async_wrapper';
import { IndexNameFormAsyncWrapper } from './index_name_form_async_wrapper';

export interface FileUploadPluginStartApi {
  FileUploadComponent: typeof GeoUploadWizardAsyncWrapper;
  IndexNameFormComponent: typeof IndexNameFormAsyncWrapper;
  importerFactory: typeof importerFactory;
  getMaxBytes: typeof getMaxBytes;
  getMaxBytesFormatted: typeof getMaxBytesFormatted;
  getMaxTikaBytes: typeof getMaxTikaBytes;
  getMaxTikaBytesFormatted: typeof getMaxTikaBytesFormatted;
  hasImportPermission: typeof hasImportPermission;
  checkIndexExists: typeof checkIndexExists;
  getTimeFieldRange: typeof getTimeFieldRange;
  analyzeFile: typeof analyzeFile;
  previewTikaFile: typeof previewTikaFile;
  isIndexSearchable: typeof isIndexSearchable;
  getOcrModels: typeof getOcrModels;
}

export interface GetTimeFieldRangeResponse {
  success: boolean;
  start: { epoch: number; string: string };
  end: { epoch: number; string: string };
}

export interface IsIndexSearchableResponse {
  isSearchable: boolean;
  count: number;
}

export const FileUploadComponent = GeoUploadWizardAsyncWrapper;
export const IndexNameFormComponent = IndexNameFormAsyncWrapper;

export async function importerFactory(
  format: string,
  options: ImportFactoryOptions
): Promise<IImporter> {
  const fileUploadModules = await lazyLoadModules();
  return fileUploadModules.importerFactory(format, options);
}

interface HasImportPermissionParams {
  checkCreateDataView: boolean;
  checkHasManagePipeline: boolean;
  indexName?: string;
}

export async function analyzeFile(
  file: string,
  params: Record<string, string> = {},
  includePreview: boolean,
  signal?: AbortSignal
): Promise<AnalysisResult> {
  const query = includePreview ? { ...params, includePreview: 'true' } : params;
  const { getHttp } = await lazyLoadModules();
  const body = JSON.stringify(file);
  return await getHttp().fetch<AnalysisResult>({
    path: `/internal/file_upload/analyze_file`,
    method: 'POST',
    version: '1',
    body,
    query,
    signal,
  });
}

export async function previewTikaFile(
  data: ArrayBuffer,
  signal?: AbortSignal
): Promise<PreviewTikaResponse> {
  const { getHttp } = await lazyLoadModules();
  const base64File = fromByteArray(new Uint8Array(data));
  const body = JSON.stringify({
    base64File,
  });
  return await getHttp().fetch<PreviewTikaResponse>({
    path: `/internal/file_upload/preview_tika_contents`,
    method: 'POST',
    version: '1',
    body,
    signal,
  });
}

/** Returns the OCR models the current user can use, the default model first; none if they cannot be listed. */
export async function getOcrModels(): Promise<OcrModel[]> {
  const { getHttp } = await lazyLoadModules();
  try {
    const { models } = await getHttp().fetch<{ models: OcrModel[] }>({
      path: `/internal/file_upload/ocr_models`,
      method: 'GET',
      version: '1',
    });
    return models;
  } catch (error) {
    return [];
  }
}

export async function hasImportPermission(params: HasImportPermissionParams): Promise<boolean> {
  const fileUploadModules = await lazyLoadModules();
  try {
    const resp = await fileUploadModules.getHttp().fetch<HasImportPermission>({
      path: `/internal/file_upload/has_import_permission`,
      method: 'GET',
      version: '1',
      query: { ...params },
    });
    return resp.hasImportPermission;
  } catch (error) {
    return false;
  }
}

export async function checkIndexExists(
  index: string,
  params: Record<string, string> = {}
): Promise<boolean> {
  const body = JSON.stringify({ index });
  const fileUploadModules = await lazyLoadModules();
  try {
    const { exists } = await fileUploadModules.getHttp().fetch<{ exists: boolean }>({
      path: `/internal/file_upload/index_exists`,
      method: 'POST',
      version: '1',
      body,
      query: params,
    });
    return exists;
  } catch (error) {
    return false;
  }
}

export async function getTimeFieldRange(index: string, query: unknown, timeFieldName?: string) {
  const body = JSON.stringify({ index, timeFieldName, query });

  const fileUploadModules = await lazyLoadModules();
  return await fileUploadModules.getHttp().fetch<GetTimeFieldRangeResponse>({
    path: `/internal/file_upload/time_field_range`,
    method: 'POST',
    version: '1',
    body,
  });
}

export async function isIndexSearchable(
  index: string,
  expectedCount: number
): Promise<IsIndexSearchableResponse> {
  const { getHttp } = await lazyLoadModules();
  const body = JSON.stringify({
    index,
    expectedCount,
  });
  return await getHttp().fetch<IsIndexSearchableResponse>({
    path: `/internal/file_upload/index_searchable`,
    method: 'POST',
    version: '1',
    body,
  });
}
