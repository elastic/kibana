/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { z, lazySchema } from '@kbn/zod/v4';
import {
  EndpointIdSchema,
  Sha256Schema,
  epochMs,
  filterEndpointIds,
  maxResults,
  searchFrom,
} from './input_fields';

// ---------------------------------------------------------------------------
// Endpoints
// ---------------------------------------------------------------------------

export const GetEndpointsInputSchema = lazySchema(() =>
  z.object({
    endpointIds: filterEndpointIds(),
    hostnames: z
      .array(z.string().trim().min(1).max(255))
      .max(100)
      .optional()
      .describe('Only endpoints with these hostnames (exact match), up to 100'),
    ipList: z
      .array(z.string().trim().min(1).max(64))
      .max(100)
      .optional()
      .describe('Only endpoints with these IP addresses, up to 100. Example: ["10.0.0.5"]'),
    platform: z
      .enum(['windows', 'linux', 'macos', 'android'])
      .optional()
      .describe('Only endpoints on this operating system platform'),
    isolate: z
      .enum(['isolated', 'unisolated'])
      .optional()
      .describe('Only endpoints in this network isolation state'),
    endpointStatus: z
      .array(z.enum(['connected', 'disconnected', 'lost', 'uninstalled']))
      .min(1)
      .max(4)
      .optional()
      .describe('Only endpoints with these connection statuses'),
    scanStatus: z
      .array(
        z.enum([
          'none',
          'pending',
          'in_progress',
          'canceled',
          'aborted',
          'pending_cancellation',
          'success',
          'error',
        ])
      )
      .min(1)
      .max(8)
      .optional()
      .describe('Only endpoints whose malware scan is in one of these states'),
    sortField: z
      .enum(['endpoint_id', 'first_seen', 'last_seen'])
      .optional()
      .describe('Sort field (Cortex XDR default: first_seen)'),
    sortOrder: z.enum(['ASC', 'DESC']).optional().describe('Sort order (Cortex XDR default: DESC)'),
    searchFrom: searchFrom(),
    maxResults: maxResults(),
  })
);
export type GetEndpointsInput = z.infer<typeof GetEndpointsInputSchema>;

export const GetPolicyInputSchema = lazySchema(() => z.object({ endpointId: EndpointIdSchema }));
export type GetPolicyInput = z.infer<typeof GetPolicyInputSchema>;

export const GetDeviceControlViolationsInputSchema = lazySchema(() =>
  z.object({
    endpointIds: filterEndpointIds(),
    hostnames: z
      .array(z.string().trim().min(1).max(255))
      .max(100)
      .optional()
      .describe('Only violations on these hostnames, up to 100'),
    types: z
      .array(z.string().trim().min(1).max(32))
      .max(10)
      .optional()
      .describe('Only these violation types, for example ["cd-rom", "disk drive"]'),
    timestampFrom: epochMs('Only violations at or after this time'),
    timestampTo: epochMs('Only violations at or before this time'),
    searchFrom: searchFrom(),
    maxResults: maxResults(),
  })
);
export type GetDeviceControlViolationsInput = z.infer<typeof GetDeviceControlViolationsInputSchema>;

// ---------------------------------------------------------------------------
// Quarantine status
// ---------------------------------------------------------------------------

const QuarantineStatusFileSchema = lazySchema(() =>
  z.object({
    endpointId: EndpointIdSchema,
    fileHash: Sha256Schema,
    filePath: z.string().min(1).max(4096).describe('Full path of the file on the endpoint'),
  })
);

export const GetQuarantineStatusInputSchema = lazySchema(() =>
  z
    .object({
      endpointId: EndpointIdSchema.optional().describe('Endpoint id (single-file form)'),
      fileHash: Sha256Schema.optional().describe('SHA256 of the file (single-file form)'),
      filePath: z
        .string()
        .min(1)
        .max(4096)
        .optional()
        .describe('Full path of the file on the endpoint (single-file form)'),
      files: z
        .array(QuarantineStatusFileSchema)
        .min(1)
        .max(100)
        .optional()
        .describe('Several files at once (1-100), each with endpointId, fileHash and filePath'),
    })
    .refine(
      ({ endpointId, fileHash, filePath, files }) => {
        const single = endpointId !== undefined || fileHash !== undefined || filePath !== undefined;
        if (files !== undefined) return !single;
        return endpointId !== undefined && fileHash !== undefined && filePath !== undefined;
      },
      { message: 'Give either endpointId, fileHash and filePath, or files[]' }
    )
);
export type GetQuarantineStatusInput = z.infer<typeof GetQuarantineStatusInputSchema>;

// ---------------------------------------------------------------------------
// Scripts
// ---------------------------------------------------------------------------

export const GetScriptsInputSchema = lazySchema(() =>
  z.object({
    names: z
      .array(z.string().min(1).max(255))
      .min(1)
      .max(50)
      .optional()
      .describe('Only scripts with these exact names, up to 50'),
    windowsSupported: z
      .boolean()
      .optional()
      .describe('Only scripts that support Windows (true) or not (false)'),
    linuxSupported: z
      .boolean()
      .optional()
      .describe('Only scripts that support Linux (true) or not (false)'),
    macosSupported: z
      .boolean()
      .optional()
      .describe('Only scripts that support macOS (true) or not (false)'),
    isHighRisk: z
      .boolean()
      .optional()
      .describe('Only high-risk (true) or not high-risk (false) scripts'),
  })
);
export type GetScriptsInput = z.infer<typeof GetScriptsInputSchema>;

export * from './types_cases';
