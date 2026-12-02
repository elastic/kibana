/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { CoreSetup, KibanaRequest, Logger } from '@kbn/core/server';
import {
  MAX_FILE_UPLOAD_SIZE_BYTES,
  MAX_TIKA_FILE_SIZE_BYTES,
  OCR_MAX_IMAGE_BASE64_LENGTH,
} from '@kbn/file-upload-common/src/constants';
import { omit } from 'lodash';
import type { IngestPipelineWrapper } from '@kbn/file-upload-common';
import { wrapError } from './error_wrapper';
import { importDataProvider } from './import_data';
import { getTimeFieldRange } from './get_time_field_range';
import { analyzeFile } from './analyze_file';

import { updateTelemetry } from './telemetry';
import {
  importFileBodySchema,
  analyzeFileQuerySchema,
  runtimeMappingsSchema,
  initializeImportFileBodySchema,
} from './schemas';
import type { StartDeps } from './types';
import { checkFileUploadPrivileges } from './check_privileges';
import { previewIndexTimeRange } from './preview_index_time_range';
import { previewTikaContents } from './preview_tika_contents';
import { getOcrModels, ocrPageImage } from './ocr_page';

function getRequestAbortedSignal(request: KibanaRequest): AbortSignal {
  const controller = new AbortController();
  request.events.aborted$.subscribe(() => {
    controller.abort();
  });
  return controller.signal;
}

/**
 * Routes for the file upload.
 */
export function fileUploadRoutes(coreSetup: CoreSetup<StartDeps, unknown>, logger: Logger) {
  const router = coreSetup.http.createRouter();

  router.versioned
    .get({
      path: '/internal/file_upload/has_import_permission',
      access: 'internal',
      security: {
        authz: {
          enabled: false,
          reason:
            'This route is opted out from authorization because permissions will be checked by elasticsearch',
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            query: schema.object({
              indexName: schema.maybe(schema.string({ maxLength: 1000 })),
              checkCreateDataView: schema.boolean(),
              checkHasManagePipeline: schema.boolean(),
            }),
          },
        },
      },
      async (context, request, response) => {
        try {
          const [, pluginsStart] = await coreSetup.getStartServices();
          const { indexName, checkCreateDataView, checkHasManagePipeline } = request.query;

          const { hasImportPermission } = await checkFileUploadPrivileges({
            authorization: pluginsStart.security?.authz,
            request,
            indexName,
            checkCreateDataView,
            checkHasManagePipeline,
          });

          return response.ok({ body: { hasImportPermission } });
        } catch (e) {
          logger.warn(`Unable to check import permission, error: ${e.message}`);
          return response.ok({ body: { hasImportPermission: false } });
        }
      }
    );

  /**
   * @apiGroup FileDataVisualizer
   *
   * @api {post} /internal/file_upload/analyze_file Analyze file data
   * @apiName AnalyzeFile
   * @apiDescription Performs analysis of the file data.
   *
   * @apiSchema (query) analyzeFileQuerySchema
   */
  router.versioned
    .post({
      path: '/internal/file_upload/analyze_file',
      access: 'internal',
      security: {
        authz: {
          requiredPrivileges: ['fileUpload:analyzeFile'],
        },
      },
      options: {
        body: {
          accepts: ['text/*', 'application/json'],
          maxBytes: MAX_FILE_UPLOAD_SIZE_BYTES,
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            body: schema.any(),
            query: analyzeFileQuerySchema,
          },
        },
      },
      async (context, request, response) => {
        try {
          const esClient = (await context.core).elasticsearch.client;
          const { includePreview } = request.query;
          const result = await analyzeFile(
            esClient,
            logger,
            request.body,
            omit(request.query, 'includePreview'),
            includePreview === true,
            getRequestAbortedSignal(request)
          );
          return response.ok({ body: result });
        } catch (e) {
          return response.customError(wrapError(e));
        }
      }
    );

  /**
   * @apiGroup FileDataVisualizer
   *
   * @api {post} /internal/file_upload/initialize_import Initialize import file process
   * @apiName InitializeImportFile
   * @apiDescription Creates an index and ingest pipelines for importing file data.
   *
   * @apiSchema (body) initializeImportFileBodySchema
   */
  router.versioned
    .post({
      path: '/internal/file_upload/initialize_import',
      access: 'internal',
      options: {
        body: {
          accepts: ['application/json'],
          maxBytes: MAX_FILE_UPLOAD_SIZE_BYTES,
        },
      },
      security: {
        authz: {
          enabled: false,
          reason:
            'This route is opted out from authorization because permissions will be checked by elasticsearch',
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            body: initializeImportFileBodySchema,
          },
        },
      },
      async (context, request, response) => {
        try {
          const { index, settings, mappings, ingestPipelines, existingIndex } = request.body;
          const esClient = (await context.core).elasticsearch.client;

          await updateTelemetry();

          const { initializeImport } = importDataProvider(esClient);
          const result = await initializeImport(
            index,
            settings,
            mappings,
            ingestPipelines,
            existingIndex
          );

          return response.ok({ body: result });
        } catch (e) {
          return response.customError(wrapError(e));
        }
      }
    );

  /**
   * @apiGroup FileDataVisualizer
   *
   * @api {post} /internal/file_upload/import Import file data
   * @apiName ImportFile
   * @apiDescription Imports file data into elasticsearch index.
   *
   * @apiSchema (body) importFileBodySchema
   */
  router.versioned
    .post({
      path: '/internal/file_upload/import',
      access: 'internal',
      options: {
        body: {
          accepts: ['application/json'],
          maxBytes: MAX_FILE_UPLOAD_SIZE_BYTES,
        },
      },
      security: {
        authz: {
          enabled: false,
          reason:
            'This route is opted out from authorization because permissions will be checked by elasticsearch',
        },
      },
    })
    .addVersion(
      {
        version: '1',

        validate: {
          request: {
            query: schema.object({
              id: schema.maybe(schema.string({ maxLength: 1000 })),
            }),
            body: schema.object({
              index: schema.string({ maxLength: 1000 }),
              data: schema.arrayOf(schema.any(), { maxSize: 50000 }),
              settings: schema.maybe(schema.any()),
              /** Mappings */
              mappings: schema.any(),
              /** Ingest pipeline definition */
              ingestPipeline: schema.maybe(
                schema.object({
                  id: schema.maybe(schema.string({ maxLength: 1000 })),
                  pipeline: schema.maybe(schema.any()),
                })
              ),
              createPipelines: schema.maybe(
                schema.arrayOf(
                  schema.maybe(
                    schema.object({
                      id: schema.maybe(schema.string({ maxLength: 1000 })),
                      pipeline: schema.maybe(schema.any()),
                    })
                  ),
                  { maxSize: 50000 }
                )
              ),
            }),
          },
        },
      },
      async (context, request, response) => {
        try {
          const { id } = request.query;
          const { index, data, settings, mappings, ingestPipeline, createPipelines } = request.body;
          const esClient = (await context.core).elasticsearch.client;

          const { initializeImport, importData } = importDataProvider(esClient);

          if (id === undefined) {
            const pipelines = [
              ...(ingestPipeline ? [ingestPipeline] : []),
              ...(createPipelines ?? []),
            ] as IngestPipelineWrapper[];

            const result = await initializeImport(index, settings, mappings, pipelines);
            // format the response to match v1 response
            const body = {
              id: 'tempId',
              index: result.index,
              pipelineId: result.pipelineIds[0],
              success: result.success,
            };
            return response.ok({ body });
          }

          const result = await importData(
            index,
            ingestPipeline?.id ?? '',
            data,
            getRequestAbortedSignal(request)
          );

          return response.ok({ body: result });
        } catch (e) {
          return response.customError(wrapError(e));
        }
      }
    )
    .addVersion(
      {
        version: '2',
        security: {
          authz: {
            enabled: false,
            reason:
              'This route is opted out from authorization because permissions will be checked by elasticsearch',
          },
        },
        validate: {
          request: {
            body: importFileBodySchema,
          },
        },
      },
      async (context, request, response) => {
        try {
          const { index, data, ingestPipelineId } = request.body;
          const esClient = (await context.core).elasticsearch.client;

          const { importData } = importDataProvider(esClient);
          const result = await importData(
            index,
            ingestPipelineId,
            data,
            getRequestAbortedSignal(request)
          );

          return response.ok({ body: result });
        } catch (e) {
          return response.customError(wrapError(e));
        }
      }
    );

  /**
   * @apiGroup FileDataVisualizer
   *
   * @api {post} /internal/file_upload/index_exists ES indices exists wrapper checks if index exists
   * @apiName IndexExists
   */
  router.versioned
    .post({
      path: '/internal/file_upload/index_exists',
      access: 'internal',
      security: {
        authz: {
          enabled: false,
          reason:
            'This route is opted out from authorization because permissions will be checked by elasticsearch',
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            body: schema.object({ index: schema.string({ maxLength: 1000 }) }),
          },
        },
      },
      async (context, request, response) => {
        try {
          const esClient = (await context.core).elasticsearch.client;
          const indexExists = await esClient.asCurrentUser.indices.exists(request.body);
          return response.ok({ body: { exists: indexExists } });
        } catch (e) {
          return response.customError(wrapError(e));
        }
      }
    );

  /**
   * @apiGroup FileDataVisualizer
   *
   * @api {post} /internal/file_upload/time_field_range Get time field range
   * @apiName GetTimeFieldRange
   * @apiDescription Returns the time range for the given index and query using the specified time range.
   *
   * @apiSchema (body) getTimeFieldRangeSchema
   *
   * @apiSuccess {Object} start start of time range with epoch and string properties.
   * @apiSuccess {Object} end end of time range with epoch and string properties.
   */
  router.versioned
    .post({
      path: '/internal/file_upload/time_field_range',
      access: 'internal',
      security: {
        authz: {
          requiredPrivileges: ['fileUpload:analyzeFile'],
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            body: schema.object({
              /** Index or indexes for which to return the time range. */
              index: schema.oneOf([
                schema.string({ maxLength: 1000 }),
                schema.arrayOf(schema.string({ maxLength: 1000 }), { maxSize: 10000 }),
              ]),
              /** Name of the time field in the index. */
              timeFieldName: schema.string({ maxLength: 1000 }),
              /** Query to match documents in the index(es). */
              query: schema.maybe(schema.any()),
              runtimeMappings: schema.maybe(runtimeMappingsSchema),
              projectRouting: schema.maybe(schema.string({ maxLength: 10000 })),
            }),
          },
        },
      },
      async (context, request, response) => {
        try {
          const { index, timeFieldName, query, runtimeMappings, projectRouting } = request.body;
          const esClient = (await context.core).elasticsearch.client;
          const resp = await getTimeFieldRange(
            esClient,
            index,
            timeFieldName,
            query,
            runtimeMappings,
            projectRouting
          );

          return response.ok({
            body: resp,
          });
        } catch (e) {
          return response.customError(wrapError(e));
        }
      }
    );

  /**
   * @apiGroup FileDataVisualizer
   *
   * @api {post} /internal/file_upload/preview_index_time_range Predict the time range for an index using example documents
   * @apiName PreviewIndexTimeRange
   * @apiDescription Predict the time range for an index using example documents
   */
  router.versioned
    .post({
      path: '/internal/file_upload/preview_index_time_range',
      access: 'internal',
      security: {
        authz: {
          requiredPrivileges: ['fileUpload:analyzeFile'],
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            body: schema.object({
              docs: schema.arrayOf(schema.any(), { maxSize: 10000 }),
              pipeline: schema.any(),
              timeField: schema.string({ maxLength: 1000 }),
            }),
          },
        },
      },
      async (context, request, response) => {
        try {
          const { docs, pipeline, timeField } = request.body;
          const esClient = (await context.core).elasticsearch.client;
          const resp = await previewIndexTimeRange(esClient, timeField, pipeline, docs);

          return response.ok({
            body: resp,
          });
        } catch (e) {
          return response.customError(wrapError(e));
        }
      }
    );

  /**
   * @apiGroup FileDataVisualizer
   *
   * @api {post} /internal/file_upload/preview_tika_contents Returns the contents of a file using the attachment ingest processor
   * @apiName PreviewTikaContents
   * @apiDescription Preview the contents of a file using the attachment ingest processor
   */
  router.versioned
    .post({
      path: '/internal/file_upload/preview_tika_contents',
      access: 'internal',
      security: {
        authz: {
          requiredPrivileges: ['fileUpload:analyzeFile'],
        },
      },
      options: {
        body: {
          accepts: ['application/json'],
          maxBytes: MAX_TIKA_FILE_SIZE_BYTES,
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            body: schema.object({
              base64File: schema.string({ maxLength: MAX_TIKA_FILE_SIZE_BYTES }),
            }),
          },
        },
      },
      async (context, request, response) => {
        try {
          const { base64File } = request.body;
          const esClient = (await context.core).elasticsearch.client;
          const resp = await previewTikaContents(esClient, base64File);

          return response.ok({
            body: resp,
          });
        } catch (e) {
          return response.customError(wrapError(e));
        }
      }
    );

  /**
   * @apiGroup FileDataVisualizer
   *
   * @api {post} /internal/file_upload/ocr_page OCR one page image
   * @apiName OcrPage
   * @apiDescription Transcribes one base64-encoded PNG page image to Markdown using the Jina OCR inference endpoint
   */
  router.versioned
    .post({
      path: '/internal/file_upload/ocr_page',
      access: 'internal',
      security: {
        authz: {
          requiredPrivileges: ['fileUpload:analyzeFile'],
        },
      },
      options: {
        body: {
          accepts: ['application/json'],
          // room for the JSON wrapper around the image
          maxBytes: OCR_MAX_IMAGE_BASE64_LENGTH + 1024,
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            body: schema.object({
              image: schema.string({ minLength: 1, maxLength: OCR_MAX_IMAGE_BASE64_LENGTH }),
              inferenceId: schema.string({ minLength: 1, maxLength: 512 }),
            }),
          },
        },
      },
      async (context, request, response) => {
        try {
          const { image, inferenceId } = request.body;
          const esClient = (await context.core).elasticsearch.client.asCurrentUser;
          const markdown = await ocrPageImage(
            esClient,
            image,
            inferenceId,
            getRequestAbortedSignal(request)
          );

          return response.ok({
            body: { markdown },
          });
        } catch (e) {
          return response.customError(wrapError(e));
        }
      }
    );

  /**
   * @apiGroup FileDataVisualizer
   *
   * @api {get} /internal/file_upload/ocr_models List the available OCR models
   * @apiName OcrModels
   * @apiDescription Returns the inference endpoints the current user can use for OCR, the default model first
   */
  router.versioned
    .get({
      path: '/internal/file_upload/ocr_models',
      access: 'internal',
      security: {
        authz: {
          requiredPrivileges: ['fileUpload:analyzeFile'],
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: false,
      },
      async (context, _request, response) => {
        try {
          const esClient = (await context.core).elasticsearch.client.asCurrentUser;
          const models = await getOcrModels(esClient);

          return response.ok({
            body: { models },
          });
        } catch (e) {
          return response.customError(wrapError(e));
        }
      }
    );

  /**
   * @apiGroup FileDataVisualizer
   *
   * @api {post} /internal/file_upload/remove_pipelines Remove a list of ingest pipelines
   * @apiName RemovePipelines
   * @apiDescription Remove a list of ingest pipelines by id
   */
  router.versioned
    .delete({
      path: '/internal/file_upload/remove_pipelines/{pipelineIds}',
      access: 'internal',
      security: {
        authz: {
          requiredPrivileges: ['fileUpload:analyzeFile'],
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            params: schema.object({ pipelineIds: schema.string({ maxLength: 1000 }) }),
          },
        },
      },
      async (context, request, response) => {
        try {
          const { pipelineIds } = request.params;
          const esClient = (await context.core).elasticsearch.client;

          const resp = await Promise.all(
            pipelineIds.split(',').map((id) => esClient.asCurrentUser.ingest.deletePipeline({ id }))
          );

          return response.ok({
            body: resp,
          });
        } catch (e) {
          return response.customError(wrapError(e));
        }
      }
    );

  /**
   * @apiGroup FileDataVisualizer
   *
   * @api {post} /internal/file_upload/index_searchable Check if an index is searchable
   * @apiName CheckIndexSearchable
   * @apiDescription Check if an index is searchable
   */
  router.versioned
    .post({
      path: '/internal/file_upload/index_searchable',
      access: 'internal',
      security: {
        authz: {
          requiredPrivileges: ['fileUpload:analyzeFile'],
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            body: schema.object({
              index: schema.string({ maxLength: 1000 }),
              expectedCount: schema.number(),
            }),
          },
        },
      },
      async (context, request, response) => {
        try {
          const { index, expectedCount } = request.body;
          const esClient = (await context.core).elasticsearch.client;

          const { count } = await esClient.asCurrentUser.count({ index });
          const isSearchable = count >= expectedCount;

          return response.ok({
            body: { isSearchable, count },
          });
        } catch (e) {
          return response.customError(wrapError(e));
        }
      }
    );
}
