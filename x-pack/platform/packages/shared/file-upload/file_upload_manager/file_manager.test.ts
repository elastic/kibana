/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FileUploadManager, type Dependencies } from './file_manager';
import { DocCountService } from './doc_count_service';

const calls: string[] = [];
const mockFileUsesOcr = { value: false };

Object.defineProperty(global.crypto, 'randomUUID', {
  value: jest.fn(() => 'test-uuid-1234567890'),
});

jest.mock('./doc_count_service', () => ({
  DocCountService: jest.fn().mockImplementation(() => ({
    startIndexSearchableCheck: jest.fn(() => calls.push('startIndexSearchableCheck')),
    startAllDocsSearchableCheck: jest.fn(() => calls.push('startAllDocsSearchableCheck')),
    loadInitialIndexCount: jest.fn(),
    resetInitialDocCount: jest.fn(),
    destroy: jest.fn(),
  })),
}));

jest.mock('./file_wrapper', () => {
  const { BehaviorSubject } = jest.requireActual<typeof import('rxjs')>('rxjs');
  return {
    FileWrapper: jest.fn().mockImplementation(() => {
      const status = {
        loaded: true,
        fileName: 'scan.pdf',
        fileTooLarge: false,
        importProgress: 0,
        docCount: 1,
        failures: [],
        supportedFormat: true,
        results: { format: 'tika', mappings: { properties: {} } },
      };
      return {
        fileStatus$: new BehaviorSubject(status),
        pipelineObvs$: new BehaviorSubject(undefined),
        getStatus: () => status,
        getMappings: () => status.results.mappings,
        getFormat: () => status.results.format,
        getPipeline: () => ({ processors: [] }),
        getFileName: () => status.fileName,
        getSizeInBytes: () => 4,
        isPipelineValid: () => true,
        usesOcr: () => mockFileUsesOcr.value,
        analyzeFile: jest.fn(),
        import: jest.fn(async () => {
          calls.push('fileImport');
        }),
        destroy: jest.fn(),
      };
    }),
  };
});

const createFileManager = () => {
  const importer = {
    initializeImport: jest.fn().mockResolvedValue({ index: 'my-index', pipelineIds: ['p1'] }),
    getTimeField: jest.fn(),
    deletePipelines: jest.fn(),
  };
  const dependencies = {
    analytics: { reportEvent: jest.fn() },
    data: {},
    fileUpload: { importerFactory: jest.fn().mockResolvedValue(importer) },
    http: {},
    notifications: {},
    capabilities: { indexPatterns: { save: true } },
  } as unknown as Dependencies;

  // no data view and no pipeline removal, to keep the import to the steps under test
  return new FileUploadManager(dependencies, null, false, false);
};

describe('FileUploadManager.import', () => {
  beforeEach(() => {
    calls.length = 0;
    jest.mocked(DocCountService).mockClear();
  });

  it('starts polling for index searchability before the files are imported', async () => {
    mockFileUsesOcr.value = false;
    const fileManager = createFileManager();
    await fileManager.addFile(new File(['data'], 'data.csv'));

    await fileManager.import('my-index');

    expect(calls).toEqual([
      'startIndexSearchableCheck',
      'fileImport',
      'startAllDocsSearchableCheck',
    ]);
    fileManager.destroy();
  });

  it('waits until the files are imported before polling when a file uses OCR', async () => {
    mockFileUsesOcr.value = true;
    const fileManager = createFileManager();
    await fileManager.addFile(new File(['%PDF'], 'scan.pdf'));

    await fileManager.import('my-index');

    expect(calls).toEqual([
      'fileImport',
      'startIndexSearchableCheck',
      'startAllDocsSearchableCheck',
    ]);
    fileManager.destroy();
  });
});
