/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ES_FIELD_TYPES } from '@kbn/data-plugin/public';
import { FILE_FORMATS } from '@kbn/file-upload-common';
import type {
  AnalysisResult,
  FindFileStructureResponse,
  PreviewTikaResponse,
} from '@kbn/file-upload-common';
import type { FileUploadPluginStartApi } from '@kbn/file-upload-plugin/public/api';

/** The field that holds a document's OCR text. */
export const OCR_CONTENT_FIELD = 'content';

/** Returns the analysis results for a document whose text comes from OCR: a single text field. */
export const toOcrResults = (results: FindFileStructureResponse): FindFileStructureResponse => ({
  ...results,
  field_stats: { [OCR_CONTENT_FIELD]: { count: 1, cardinality: 1, top_hits: [] } },
  mappings: { properties: { [OCR_CONTENT_FIELD]: { type: ES_FIELD_TYPES.TEXT } } },
});

/** The ingest processor that extracts text from the base64 file in the `data` field. */
export const createAttachmentProcessor = () => ({
  attachment: {
    field: 'data',
    remove_binary: true,
    // unlimited character count
    indexed_chars: -1,
  },
});

export async function analyzeTikaFile(
  data: ArrayBuffer,
  fileUpload: FileUploadPluginStartApi,
  signal?: AbortSignal
): Promise<{ standardResults: AnalysisResult; tikaResults: PreviewTikaResponse }> {
  const resp = await fileUpload.previewTikaFile(data, signal);
  const numLinesAnalyzed = (resp.content.match(/\n/g) || '').length + 1;

  return {
    tikaResults: resp,
    standardResults: {
      results: {
        format: FILE_FORMATS.TIKA,
        document_type: resp.content_type,
        charset: 'utf-8',
        has_header_row: false,
        has_byte_order_marker: false,
        sample_start: '',
        quote: '',
        delimiter: '',
        need_client_timezone: false,
        num_lines_analyzed: numLinesAnalyzed,
        num_messages_analyzed: 0,
        explanation: [],
        field_stats: {
          // @ts-expect-error semantic_text not supported
          'attachment.content': {},
          // @ts-expect-error semantic_text not supported
          'attachment.content_length': {},
          // @ts-expect-error semantic_text not supported
          'attachment.content_type': {},
          // @ts-expect-error semantic_text not supported
          'attachment.format': {},
          // @ts-expect-error semantic_text not supported
          'attachment.language': {},
        },
        mappings: {
          properties: {
            attachment: {
              // @ts-expect-error semantic_text not supported
              properties: {
                content: {
                  type: 'text',
                  fields: {
                    keyword: {
                      type: 'keyword',
                      ignore_above: 256,
                    },
                  },
                },
                content_length: {
                  type: 'long',
                },
                content_type: {
                  type: 'text',
                  fields: {
                    keyword: {
                      type: 'keyword',
                      ignore_above: 256,
                    },
                  },
                },
                format: {
                  type: 'text',
                  fields: {
                    keyword: {
                      type: 'keyword',
                      ignore_above: 256,
                    },
                  },
                },
                language: {
                  type: 'text',
                  fields: {
                    keyword: {
                      type: 'keyword',
                      ignore_above: 256,
                    },
                  },
                },
              },
            },
          },
        },
        ingest_pipeline: {
          description: 'Ingest pipeline created by file data visualizer',
          processors: [createAttachmentProcessor()],
        },
      },
    },
  };
}
