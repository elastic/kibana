/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { FileUploadPluginStartApi } from '@kbn/file-upload-plugin/public/api';
import type { MappingTypeMapping } from '@elastic/elasticsearch/lib/api/types';
import type { IngestPipeline } from '@kbn/file-upload-common';
import { FileUploadTelemetryService } from '@kbn/file-upload-common';
import { FileUploadManager } from './file_manager';
import { FileWrapper } from './file_wrapper';

jest.mock('./doc_count_service');
jest.mock('./file_size_check');
jest.mock('../src/utils', () => ({
  ...jest.requireActual('../src/utils'),
  readFile: jest.fn(() => new Promise(() => {})),
}));

jest.spyOn(FileUploadTelemetryService, 'generateId').mockReturnValue('test-session-id');

const data = {} as DataPublicPluginStart;
const fileUpload = {} as FileUploadPluginStartApi;

const createManager = (autoCreateDataView?: boolean, existingIndexName: string | null = null) => {
  const { analytics, http, notifications, application } = coreMock.createStart();
  return new FileUploadManager(
    {
      analytics,
      http,
      notifications,
      capabilities: { ...application.capabilities, indexPatterns: { save: true } },
      data,
      fileUpload,
    },
    null,
    autoCreateDataView,
    true,
    existingIndexName
  );
};

const createFile = () =>
  new FileWrapper(
    new File(['test content'], 'test.csv', { type: 'text/csv' }),
    fileUpload,
    data,
    new FileUploadTelemetryService(coreMock.createStart().analytics, 'test'),
    'test-session-id'
  );

const mappings: MappingTypeMapping = { properties: { vector: { type: 'double' } } };
const changedMappings: MappingTypeMapping = { properties: { vector: { type: 'keyword' } } };

describe('FileUploadManager', () => {
  let manager: FileUploadManager;

  beforeEach(() => {
    manager = createManager();
    manager.updateMappings(mappings);
  });

  afterEach(() => {
    manager.destroy();
  });

  describe('updateMappings', () => {
    it('updates the mappings from a valid JSON string', () => {
      manager.updateMappings(JSON.stringify(changedMappings));

      expect(manager.getMappings().json).toEqual(changedMappings);
      expect(manager.getUploadStatus().mappingsJsonValid).toBe(true);
    });

    it('marks the mappings invalid and keeps the last valid mappings when given invalid JSON', () => {
      manager.updateMappings('{ "properties": ');

      expect(manager.getUploadStatus().mappingsJsonValid).toBe(false);
      expect(manager.getMappings().json).toEqual(mappings);
    });

    it('marks the mappings valid again once the JSON is fixed back to the current mappings', () => {
      manager.updateMappings('{ "properties": ');
      manager.updateMappings(JSON.stringify(mappings));

      expect(manager.getUploadStatus().mappingsJsonValid).toBe(true);
    });

    it('does not emit new mappings when the JSON is unchanged', () => {
      const emitted: MappingTypeMapping[] = [];
      const subscription = manager.mappings$.subscribe(({ json }) => emitted.push(json));

      manager.updateMappings(JSON.stringify(mappings, null, 2));

      expect(emitted).toEqual([mappings]);
      subscription.unsubscribe();
    });
  });

  describe('getAutoCreateDataView', () => {
    it('creates a data view for a new index by default', () => {
      expect(manager.getAutoCreateDataView()).toBe(true);
    });

    it('keeps data view creation off for a new index when the caller turns it off', () => {
      const dataViewOffManager = createManager(false);
      expect(dataViewOffManager.getAutoCreateDataView()).toBe(false);
      dataViewOffManager.destroy();
    });

    it('never creates a data view for an existing index', () => {
      const existingIndexManager = createManager(true, 'parks');
      expect(existingIndexManager.getAutoCreateDataView()).toBe(false);
      existingIndexManager.destroy();
    });

    it('goes back to the caller setting when switching from an existing index to a new one', () => {
      const switchingManager = createManager(false, 'parks');
      switchingManager.setExistingIndexName(null);
      expect(switchingManager.getAutoCreateDataView()).toBe(false);
      switchingManager.destroy();
    });
  });

  describe('pipeline validity', () => {
    const pipeline: IngestPipeline = { description: 'test', processors: [] };
    let file: FileWrapper;

    beforeEach(() => {
      file = createFile();
      file.setPipeline(pipeline);
      jest.spyOn(manager, 'getFiles').mockReturnValue([file]);
    });

    it('marks the pipelines invalid and names the file when a pipeline is not valid JSON', () => {
      manager.updatePipeline(0)('{ "processors": ');

      const { pipelinesJsonValid, invalidPipelineFileNames } = manager.getUploadStatus();
      expect(pipelinesJsonValid).toBe(false);
      expect(invalidPipelineFileNames).toEqual(['test.csv']);
    });

    it('marks the pipelines valid again once the JSON is fixed', () => {
      manager.updatePipeline(0)('{ "processors": ');
      manager.updatePipeline(0)(JSON.stringify(pipeline));

      const { pipelinesJsonValid, invalidPipelineFileNames } = manager.getUploadStatus();
      expect(pipelinesJsonValid).toBe(true);
      expect(invalidPipelineFileNames).toEqual([]);
    });

    it('clears an invalid pipeline when the pipelines are replaced', () => {
      manager.updatePipeline(0)('{ "processors": ');
      manager.updatePipelines([{ ...pipeline, processors: [{ set: { field: 'a', value: 1 } }] }]);

      const { pipelinesJsonValid, invalidPipelineFileNames } = manager.getUploadStatus();
      expect(pipelinesJsonValid).toBe(true);
      expect(invalidPipelineFileNames).toEqual([]);
    });

    it('clears an invalid pipeline when the file is analyzed again', () => {
      manager.updatePipeline(0)('{ "processors": ');

      file.analyzeFile();

      expect(file.isPipelineValid()).toBe(true);
    });
  });
});
