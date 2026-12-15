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
  MAX_ISOLATE_ENDPOINTS,
  MAX_RESPONSE_ENDPOINTS,
  MAX_RETRIEVE_ENDPOINTS,
  MAX_RETRIEVE_PATHS,
  MAX_SAFE_ACTION_ID,
} from './constants';
import {
  ActionIdSchema,
  CaseIdNumberSchema,
  EndpointIdSchema,
  IncidentIdSchema,
  Sha256Schema,
  epochMs,
  filterEndpointIds,
  maxResults,
  requiredEndpointIds,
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

export const RunScriptInputSchema = lazySchema(() =>
  z.strictObject({
    scriptUid: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .describe('script_uid of a library script, from getScripts'),
    endpointIds: requiredEndpointIds(MAX_RESPONSE_ENDPOINTS),
    parameters: z
      .record(
        z.string().min(1).max(128),
        z.union([
          z.string().max(4096),
          z.number().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
        ])
      )
      .refine((value) => Object.keys(value).length <= 50, { message: 'At most 50 parameters' })
      .optional()
      .describe('Script parameter values by name, as the script defines them (up to 50)'),
    timeout: z
      .number()
      .int()
      .min(1)
      .max(3600)
      .default(600)
      .describe('Seconds the script may run (1-3600, default 600)'),
    caseId: IncidentIdSchema,
  })
);
export type RunScriptInput = z.infer<typeof RunScriptInputSchema>;

export const GetScriptResultsInputSchema = lazySchema(() =>
  z.object({ actionId: ActionIdSchema.describe('Action id returned by runScript') })
);
export type GetScriptResultsInput = z.infer<typeof GetScriptResultsInputSchema>;

// ---------------------------------------------------------------------------
// Endpoint response actions
// ---------------------------------------------------------------------------

export const IsolationInputSchema = lazySchema(() =>
  z.strictObject({
    endpointIds: requiredEndpointIds(MAX_ISOLATE_ENDPOINTS),
    caseId: IncidentIdSchema,
  })
);
export type IsolationInput = z.infer<typeof IsolationInputSchema>;

export const ScanInputSchema = lazySchema(() =>
  z.strictObject({
    endpointIds: requiredEndpointIds(MAX_RESPONSE_ENDPOINTS),
    caseId: IncidentIdSchema,
  })
);
export type ScanInput = z.infer<typeof ScanInputSchema>;

export const EndpointTagInputSchema = lazySchema(() =>
  z.strictObject({
    endpointIds: requiredEndpointIds(MAX_RESPONSE_ENDPOINTS),
    tag: z.string().trim().min(1).max(128).describe('Tag name, up to 128 characters'),
  })
);
export type EndpointTagInput = z.infer<typeof EndpointTagInputSchema>;

/** A digit string compares like a number when the lengths are equal (no leading zero). */
const fitsSafeInteger = (id: string) =>
  id.length < MAX_SAFE_ACTION_ID.length ||
  (id.length === MAX_SAFE_ACTION_ID.length && id <= MAX_SAFE_ACTION_ID);

export const GetActionStatusInputSchema = lazySchema(() =>
  z
    .object({ actionId: ActionIdSchema })
    .refine(({ actionId }) => fitsSafeInteger(String(actionId)), {
      message: `getActionStatus takes action ids up to ${MAX_SAFE_ACTION_ID}: Cortex XDR types this id as an integer`,
      path: ['actionId'],
    })
);
export type GetActionStatusInput = z.infer<typeof GetActionStatusInputSchema>;

// ---------------------------------------------------------------------------
// File response actions
// ---------------------------------------------------------------------------

export const QuarantineFileInputSchema = lazySchema(() =>
  z.strictObject({
    endpointIds: requiredEndpointIds(MAX_RESPONSE_ENDPOINTS),
    filePath: z
      .string()
      .min(1)
      .max(4096)
      .describe('Full path of the file on the endpoint (not a symbolic link)'),
    fileHash: Sha256Schema,
  })
);
export type QuarantineFileInput = z.infer<typeof QuarantineFileInputSchema>;

export const RestoreFileInputSchema = lazySchema(() =>
  z.strictObject({
    fileHash: Sha256Schema,
    endpointId: EndpointIdSchema.describe('Endpoint to restore the file on'),
    caseId: CaseIdNumberSchema.optional().describe(
      'Optional case id (integer) to link the restore to'
    ),
  })
);
export type RestoreFileInput = z.infer<typeof RestoreFileInputSchema>;

export const HashListInputSchema = lazySchema(() =>
  z.strictObject({
    hashList: z.array(Sha256Schema).min(1).max(1000).describe('SHA256 hashes, 1 to 1000'),
    comment: z.string().max(1024).optional().describe('Comment stored with the entries'),
    caseId: CaseIdNumberSchema.optional().describe(
      'Optional case id (integer) to link the change to'
    ),
  })
);
export type HashListInput = z.infer<typeof HashListInputSchema>;

const retrievalPaths = (os: string) =>
  z
    .array(z.string().min(1).max(4096))
    .max(MAX_RETRIEVE_PATHS)
    .optional()
    .describe(`Full paths of the files on ${os} endpoints`);

export const RetrieveFileInputSchema = lazySchema(() =>
  z
    .strictObject({
      endpointIds: requiredEndpointIds(MAX_RETRIEVE_ENDPOINTS),
      windowsPaths: retrievalPaths('Windows'),
      linuxPaths: retrievalPaths('Linux'),
      macosPaths: retrievalPaths('macOS'),
      caseId: IncidentIdSchema,
    })
    .refine(
      ({ windowsPaths = [], linuxPaths = [], macosPaths = [] }) => {
        const total = windowsPaths.length + linuxPaths.length + macosPaths.length;
        return total >= 1 && total <= MAX_RETRIEVE_PATHS;
      },
      {
        message: `Give 1 to ${MAX_RETRIEVE_PATHS} paths in total in windowsPaths, linuxPaths or macosPaths`,
      }
    )
);
export type RetrieveFileInput = z.infer<typeof RetrieveFileInputSchema>;

export const GetRetrievedFileDetailsInputSchema = lazySchema(() =>
  z
    .object({ actionId: ActionIdSchema.describe('Action id returned by retrieveFile') })
    .refine(({ actionId }) => fitsSafeInteger(String(actionId)), {
      message: `getRetrievedFileDetails takes action ids up to ${MAX_SAFE_ACTION_ID}: Cortex XDR types this id as an integer`,
      path: ['actionId'],
    })
);
export type GetRetrievedFileDetailsInput = z.infer<typeof GetRetrievedFileDetailsInputSchema>;

export * from './types_cases';
