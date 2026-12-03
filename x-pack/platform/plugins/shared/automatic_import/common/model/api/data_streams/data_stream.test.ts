/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expectParseError, expectParseSuccess, stringifyZodError } from '@kbn/zod-helpers/v4';

import {
  StopAutoImportDataStreamRequestParams,
  ApplyDataStreamEditsRequestBody,
  ApplyDataStreamEditsResponse,
  UploadSamplesToDataStreamRequestParams,
  UploadSamplesToDataStreamRequestBody,
  UploadSamplesToDataStreamResponse,
} from './data_stream.gen';
import {
  APPLY_DATA_STREAM_EDITS_MAX_PIPELINE_LENGTH,
  APPLY_DATA_STREAM_EDITS_MAX_REQUEST_BYTES,
  MAX_FIELD_NAME_LENGTH,
  MAX_FIELD_TYPE_LENGTH,
  MAX_FIELD_TYPE_OVERRIDES,
} from '../../../field_type_compatibility';

describe('data stream schemas', () => {
  describe('StopAutoImportDataStreamRequestParams', () => {
    it('requires integration_id', () => {
      const payload = {
        data_stream_id: 'data_stream_123',
      };

      const result = StopAutoImportDataStreamRequestParams.safeParse(payload);
      expectParseError(result);

      expect(stringifyZodError(result.error)).toContain('integration_id: Invalid input');
    });

    it('requires data_stream_id', () => {
      const payload = {
        integration_id: 'integration_123',
      };

      const result = StopAutoImportDataStreamRequestParams.safeParse(payload);
      expectParseError(result);

      expect(stringifyZodError(result.error)).toContain('data_stream_id: Invalid input');
    });

    it('rejects empty integration_id', () => {
      const payload = {
        integration_id: '   ',
        data_stream_id: 'data_stream_123',
      };

      const result = StopAutoImportDataStreamRequestParams.safeParse(payload);
      expectParseError(result);
    });

    it('rejects empty data_stream_id', () => {
      const payload = {
        integration_id: 'integration_123',
        data_stream_id: '   ',
      };

      const result = StopAutoImportDataStreamRequestParams.safeParse(payload);
      expectParseError(result);
    });

    it('accepts valid params', () => {
      const payload = {
        integration_id: 'integration_123',
        data_stream_id: 'data_stream_123',
      };

      const result = StopAutoImportDataStreamRequestParams.safeParse(payload);
      expectParseSuccess(result);

      expect(result.data).toEqual(payload);
    });

    it('strips unknown properties', () => {
      const payload = {
        integration_id: 'integration_123',
        data_stream_id: 'data_stream_123',
        unknown: 'property',
      };

      const result = StopAutoImportDataStreamRequestParams.safeParse(payload);
      expectParseSuccess(result);

      expect(result.data).toEqual({
        integration_id: 'integration_123',
        data_stream_id: 'data_stream_123',
      });
    });

    it('accepts params with various valid IDs', () => {
      const testCases = [
        {
          integration_id: 'integration_001',
          data_stream_id: 'data_stream_001',
        },
        {
          integration_id: 'integration_with_underscores',
          data_stream_id: 'data_stream_with_underscores',
        },
        {
          integration_id: 'integration123',
          data_stream_id: 'datastream123',
        },
        {
          integration_id: 'ABC_123',
          data_stream_id: 'XYZ_456',
        },
      ];

      testCases.forEach((payload) => {
        const result = StopAutoImportDataStreamRequestParams.safeParse(payload);
        expectParseSuccess(result);
        expect(result.data).toEqual(payload);
      });
    });

    it('rejects IDs containing hyphens', () => {
      const payload = {
        integration_id: 'integration-123',
        data_stream_id: 'data-stream-123',
      };

      const result = StopAutoImportDataStreamRequestParams.safeParse(payload);
      expectParseError(result);
    });

    it('rejects both empty integration_id and data_stream_id', () => {
      const payload = {
        integration_id: '   ',
        data_stream_id: '   ',
      };

      const result = StopAutoImportDataStreamRequestParams.safeParse(payload);
      expectParseError(result);
    });
  });

  describe('UploadSamplesToDataStreamRequestParams', () => {
    it('requires integration_id', () => {
      const payload = {
        data_stream_id: 'data_stream_123',
      };

      const result = UploadSamplesToDataStreamRequestParams.safeParse(payload);
      expectParseError(result);

      expect(stringifyZodError(result.error)).toContain('integration_id: Invalid input');
    });

    it('requires data_stream_id', () => {
      const payload = {
        integration_id: 'integration_123',
      };

      const result = UploadSamplesToDataStreamRequestParams.safeParse(payload);
      expectParseError(result);

      expect(stringifyZodError(result.error)).toContain('data_stream_id: Invalid input');
    });

    it('rejects empty integration_id', () => {
      const payload = {
        integration_id: '   ',
        data_stream_id: 'data_stream_123',
      };

      const result = UploadSamplesToDataStreamRequestParams.safeParse(payload);
      expectParseError(result);
    });

    it('rejects empty data_stream_id', () => {
      const payload = {
        integration_id: 'integration_123',
        data_stream_id: '   ',
      };

      const result = UploadSamplesToDataStreamRequestParams.safeParse(payload);
      expectParseError(result);
    });

    it('accepts valid params', () => {
      const payload = {
        integration_id: 'integration_123',
        data_stream_id: 'data_stream_123',
      };

      const result = UploadSamplesToDataStreamRequestParams.safeParse(payload);
      expectParseSuccess(result);

      expect(result.data).toEqual(payload);
    });

    it('strips unknown properties', () => {
      const payload = {
        integration_id: 'integration_123',
        data_stream_id: 'data_stream_123',
        unknown: 'property',
      };

      const result = UploadSamplesToDataStreamRequestParams.safeParse(payload);
      expectParseSuccess(result);

      expect(result.data).toEqual({
        integration_id: 'integration_123',
        data_stream_id: 'data_stream_123',
      });
    });
  });

  describe('UploadSamplesToDataStreamRequestBody', () => {
    const validOriginalSource = {
      sourceType: 'file' as const,
      sourceValue: 'test.log',
    };

    it('accepts payload with sourceIndex and originalSource (index-based upload)', () => {
      const payload = {
        sourceIndex: 'logs-*',
        originalSource: {
          sourceType: 'index' as const,
          sourceValue: 'logs-*',
        },
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseSuccess(result);

      expect(result.data).toEqual(payload);
    });

    it('requires originalSource', () => {
      const payload = {
        samples: ['Sample 1'],
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseError(result);

      expect(stringifyZodError(result.error)).toContain('originalSource');
    });

    it('rejects non-array samples', () => {
      const payload = {
        samples: 'not-an-array',
        originalSource: validOriginalSource,
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseError(result);

      expect(stringifyZodError(result.error)).toContain('samples: Invalid input');
    });

    it('accepts empty samples array', () => {
      const payload = {
        samples: [],
        originalSource: validOriginalSource,
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseSuccess(result);

      expect(result.data).toEqual(payload);
    });

    it('accepts single sample', () => {
      const payload = {
        samples: ['Sample log line 1'],
        originalSource: validOriginalSource,
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseSuccess(result);

      expect(result.data).toEqual(payload);
    });

    it('accepts multiple samples', () => {
      const payload = {
        samples: [
          'Sample log line 1',
          'Sample log line 2',
          'Sample log line 3',
          'Sample log line 4',
        ],
        originalSource: validOriginalSource,
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseSuccess(result);

      expect(result.data).toEqual(payload);
    });

    it('accepts samples with special characters', () => {
      const payload = {
        samples: [
          'Log with "quotes"',
          'Log with \\backslashes\\',
          'Log with \nnewlines',
          'Log with JSON: {"key": "value"}',
        ],
        originalSource: validOriginalSource,
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseSuccess(result);

      expect(result.data).toEqual(payload);
    });

    it('rejects samples with non-string elements', () => {
      const payload = {
        samples: ['Valid string', 123, 'Another string'],
        originalSource: validOriginalSource,
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseError(result);

      expect(stringifyZodError(result.error)).toContain('Invalid input');
    });

    it('accepts large number of samples', () => {
      const payload = {
        samples: Array.from({ length: 1000 }, (_, i) => `Log line ${i}`),
        originalSource: validOriginalSource,
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseSuccess(result);

      expect(result.data.samples).toHaveLength(1000);
    });

    it('rejects more than 1000 samples', () => {
      const payload = {
        samples: Array.from({ length: 1001 }, (_, i) => `Log line ${i}`),
        originalSource: validOriginalSource,
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseError(result);
    });

    it('accepts a sample of 100000 characters', () => {
      const payload = {
        samples: ['x'.repeat(100000)],
        originalSource: validOriginalSource,
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseSuccess(result);
    });

    it('rejects a sample longer than 100000 characters', () => {
      const payload = {
        samples: ['x'.repeat(100001)],
        originalSource: validOriginalSource,
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseError(result);
    });

    it('accepts file source type', () => {
      const payload = {
        samples: ['Sample 1'],
        originalSource: {
          sourceType: 'file' as const,
          sourceValue: 'access.log',
        },
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseSuccess(result);

      expect(result.data).toEqual(payload);
    });

    it('accepts index source type', () => {
      const payload = {
        samples: ['Sample 1'],
        originalSource: {
          sourceType: 'index' as const,
          sourceValue: 'logs-*',
        },
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseSuccess(result);

      expect(result.data).toEqual(payload);
    });

    it('rejects empty sourceIndex when provided', () => {
      const payload = {
        sourceIndex: '',
        originalSource: {
          sourceType: 'index' as const,
          sourceValue: 'logs-*',
        },
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseError(result);
    });

    it('rejects sourceIndex exceeding 100 characters', () => {
      const payload = {
        sourceIndex: 'a'.repeat(101),
        originalSource: {
          sourceType: 'index' as const,
          sourceValue: 'logs-*',
        },
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseError(result);
    });

    it('accepts sourceIndex at exactly 100 characters', () => {
      const payload = {
        sourceIndex: 'a'.repeat(100),
        originalSource: {
          sourceType: 'index' as const,
          sourceValue: 'logs-*',
        },
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseSuccess(result);
    });

    it('rejects invalid source type', () => {
      const payload = {
        samples: ['Sample 1'],
        originalSource: {
          sourceType: 'invalid',
          sourceValue: 'test',
        },
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseError(result);

      expect(stringifyZodError(result.error)).toContain('Invalid option');
    });

    it('rejects unknown top-level properties (strict schema)', () => {
      const payload = {
        samples: ['Sample 1', 'Sample 2'],
        originalSource: validOriginalSource,
        unknown: 'property',
      };

      const result = UploadSamplesToDataStreamRequestBody.safeParse(payload);
      expectParseError(result);

      expect(stringifyZodError(result.error)).toMatch(/unrecognized|Unrecognized/i);
    });
  });

  describe('UploadSamplesToDataStreamResponse', () => {
    it('accepts response without success field', () => {
      const payload = {};

      const result = UploadSamplesToDataStreamResponse.safeParse(payload);
      expectParseSuccess(result);

      expect(result.data).toEqual({});
    });

    it('accepts response with success true', () => {
      const payload = {
        success: true,
      };

      const result = UploadSamplesToDataStreamResponse.safeParse(payload);
      expectParseSuccess(result);

      expect(result.data).toEqual(payload);
    });

    it('accepts response with success false', () => {
      const payload = {
        success: false,
      };

      const result = UploadSamplesToDataStreamResponse.safeParse(payload);
      expectParseSuccess(result);

      expect(result.data).toEqual(payload);
    });

    it('rejects non-boolean success', () => {
      const payload = {
        success: 'true',
      };

      const result = UploadSamplesToDataStreamResponse.safeParse(payload);
      expectParseError(result);

      expect(stringifyZodError(result.error)).toContain('success: Invalid input');
    });

    it('rejects unknown properties due to strict mode', () => {
      const payload = {
        success: true,
        unknown: 'property',
      };

      const result = UploadSamplesToDataStreamResponse.safeParse(payload);
      expectParseError(result);

      expect(stringifyZodError(result.error)).toContain('Unrecognized key');
    });

    it('accepts only success field', () => {
      const payload = {
        success: true,
      };

      const result = UploadSamplesToDataStreamResponse.safeParse(payload);
      expectParseSuccess(result);

      expect(result.data).toEqual({ success: true });
    });
  });

  describe('ApplyDataStreamEditsRequestBody', () => {
    it('fits the largest request it accepts within the route body limit', () => {
      // Valid JSON text can't hold raw control characters, so each UTF-16 code unit takes at most
      // 3 bytes once JSON-encoded as UTF-8: "€" is 3 bytes, and escaped `"` or `\` is 2.
      const longest = (length: number) => '€'.repeat(length);
      const payload = {
        ingest_pipeline: longest(APPLY_DATA_STREAM_EDITS_MAX_PIPELINE_LENGTH),
        changes: Array.from({ length: MAX_FIELD_TYPE_OVERRIDES }, () => ({
          name: longest(MAX_FIELD_NAME_LENGTH),
          type: longest(MAX_FIELD_TYPE_LENGTH),
        })),
        version: longest(1024),
        dry_run: false,
        acknowledge_breaking_changes: false,
      };

      expectParseSuccess(ApplyDataStreamEditsRequestBody.safeParse(payload));
      expectParseError(
        ApplyDataStreamEditsRequestBody.safeParse({
          ...payload,
          ingest_pipeline: longest(APPLY_DATA_STREAM_EDITS_MAX_PIPELINE_LENGTH + 1),
        })
      );
      expect(new TextEncoder().encode(JSON.stringify(payload)).length).toBeLessThanOrEqual(
        APPLY_DATA_STREAM_EDITS_MAX_REQUEST_BYTES
      );
    });

    it('rejects object ingest_pipeline with more than 10000 processors', () => {
      const payload = {
        ingest_pipeline: {
          processors: Array.from({ length: 10001 }, () => ({})),
        },
        version: 'WzEsMV0=',
      };

      const result = ApplyDataStreamEditsRequestBody.safeParse(payload);
      expectParseError(result);

      expect(stringifyZodError(result.error)).toMatch(/processors/);
    });

    it('accepts object ingest_pipeline with exactly 10000 processors', () => {
      const payload = {
        ingest_pipeline: {
          processors: Array.from({ length: 10000 }, () => ({})),
        },
        version: 'WzEsMV0=',
      };

      const result = ApplyDataStreamEditsRequestBody.safeParse(payload);
      expectParseSuccess(result);
    });

    it('rejects unknown top-level properties (strict schema)', () => {
      const payload = {
        ingest_pipeline: '{}',
        version: 'WzEsMV0=',
        extra: true,
      };

      const result = ApplyDataStreamEditsRequestBody.safeParse(payload);
      expectParseError(result);

      expect(stringifyZodError(result.error)).toMatch(/unrecognized|Unrecognized/i);
    });

    it('accepts field type changes and dry_run', () => {
      const result = ApplyDataStreamEditsRequestBody.safeParse({
        ingest_pipeline: '{"processors":[]}',
        changes: [{ name: 'source.bytes', type: 'long' }],
        version: 'WzEsMV0=',
        dry_run: true,
      });
      expectParseSuccess(result);
    });

    it('rejects more than 1000 field type changes', () => {
      const result = ApplyDataStreamEditsRequestBody.safeParse({
        ingest_pipeline: '{"processors":[]}',
        changes: Array.from({ length: 1001 }, (_, index) => ({ name: `f${index}`, type: 'long' })),
        version: 'WzEsMV0=',
      });
      expectParseError(result);
    });

    it('accepts acknowledge_breaking_changes', () => {
      const result = ApplyDataStreamEditsRequestBody.safeParse({
        ingest_pipeline: '{"processors":[]}',
        version: 'WzEsMV0=',
        acknowledge_breaking_changes: true,
      });
      expectParseSuccess(result);
    });

    it('rejects a non-boolean acknowledge_breaking_changes', () => {
      const result = ApplyDataStreamEditsRequestBody.safeParse({
        ingest_pipeline: '{"processors":[]}',
        version: 'WzEsMV0=',
        acknowledge_breaking_changes: 'yes',
      });
      expectParseError(result);
    });
  });

  describe('ApplyDataStreamEditsResponse', () => {
    const failure = { status: 'failure', field_errors: [] };

    it('accepts a failure that lists removed approved fields', () => {
      const result = ApplyDataStreamEditsResponse.safeParse({
        ...failure,
        removed_approved_fields: ['user.name'],
      });
      expectParseSuccess(result);
    });

    it('rejects more than 10000 removed approved fields', () => {
      const result = ApplyDataStreamEditsResponse.safeParse({
        ...failure,
        removed_approved_fields: Array.from({ length: 10001 }, (_, index) => `f${index}`),
      });
      expectParseError(result);
    });
  });
});
