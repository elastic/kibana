/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

// Kibana needs a maximum on every text input. VMRay publishes no upload limit, so this bound
// (32 MiB once decoded, as in the VirusTotal spec) is Kibana's, not VMRay's; VMRay refuses what
// it cannot take and the action throws its answer.
const FILE_MAX_BYTES = 32 * 1024 * 1024;
const FILE_CONTENT_MAX_LENGTH = Math.ceil(FILE_MAX_BYTES / 3) * 4;

// VMRay submission, sample and analysis ids are positive integers.
const vmrayId = (description: string) =>
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).describe(description);

export const SubmitSampleInputSchema = lazySchema(() =>
  z
    .object({
      fileContent: z
        .base64()
        .min(1)
        .max(FILE_CONTENT_MAX_LENGTH)
        .refine((value) => Buffer.byteLength(value, 'base64') <= FILE_MAX_BYTES, {
          message: 'fileContent must not exceed 32 MiB once decoded.',
        })
        .optional()
        .describe(
          'Base64-encoded content of the file to analyze (standard alphabet, padded), at most 32 MiB once decoded. Give either fileContent with fileName, or url. A workflow stores this content with its execution, as step input.'
        ),
      fileName: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .optional()
        .describe('File name of the upload, for example invoice.docm. Required with fileContent.'),
      url: z
        .url({ protocol: /^https?$/ })
        .max(2048)
        .optional()
        .describe(
          'URL to analyze, for example https://example.com/login. Give either url, or fileContent with fileName.'
        ),
      comment: z.string().max(1000).optional().describe('Comment stored on the submission.'),
      tags: z
        .string()
        .max(500)
        .optional()
        .describe('Comma-separated tags for the submission, for example phishing,case-1234.'),
      archivePassword: z
        .string()
        .min(1)
        .max(255)
        .optional()
        .describe(
          'Password of a password-protected archive (for example a zip), so VMRay can open it.'
        ),
    })
    .strict()
    .refine((input) => (input.fileContent === undefined) !== (input.url === undefined), {
      message: 'Give exactly one of fileContent or url.',
    })
    .refine((input) => (input.fileContent === undefined) === (input.fileName === undefined), {
      message: 'fileName is required with fileContent and is not allowed with url.',
    })
);
export type SubmitSampleInput = z.infer<typeof SubmitSampleInputSchema>;

export const GetSubmissionInputSchema = lazySchema(() =>
  z.object({ submissionId: vmrayId('VMRay submission id, for example 12345.') }).strict()
);
export type GetSubmissionInput = z.infer<typeof GetSubmissionInputSchema>;

export const GetSampleIocsInputSchema = lazySchema(() =>
  z
    .object({
      sampleId: vmrayId('Sample id from getSubmission or getSampleByHash.'),
      verdict: z
        .enum(['malicious', 'suspicious', 'clean'])
        .optional()
        .describe('Return only the IOCs with this verdict. Omit to return all IOCs.'),
    })
    .strict()
);
export type GetSampleIocsInput = z.infer<typeof GetSampleIocsInputSchema>;

export const GetSampleByHashInputSchema = lazySchema(() =>
  z
    .object({
      hash: z
        .string()
        .max(64)
        .regex(/^([a-fA-F0-9]{32}|[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$/, {
          message: 'hash must be an MD5 (32), SHA1 (40) or SHA256 (64) hex string.',
        })
        .describe('MD5 (32 hex characters), SHA1 (40) or SHA256 (64) hash of the file.'),
    })
    .strict()
);
export type GetSampleByHashInput = z.infer<typeof GetSampleByHashInputSchema>;

export const GetSampleMitreAttackInputSchema = lazySchema(() =>
  z
    .object({
      sampleId: vmrayId('Sample id from getSubmission or getSampleByHash.'),
    })
    .strict()
);
export type GetSampleMitreAttackInput = z.infer<typeof GetSampleMitreAttackInputSchema>;

const vmrayTag = (description: string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(100)
    .refine((value) => !/^\.+$/.test(value), { message: 'tag must not be only dots.' })
    .describe(description);

export const AddTagInputSchema = lazySchema(() =>
  z
    .object({
      submissionId: vmrayId('VMRay submission id, for example 12345.'),
      tag: vmrayTag('Tag to add, for example triaged.'),
    })
    .strict()
);
export type AddTagInput = z.infer<typeof AddTagInputSchema>;

export const RemoveTagInputSchema = lazySchema(() =>
  z
    .object({
      submissionId: vmrayId('VMRay submission id, for example 12345.'),
      tag: vmrayTag('Tag to remove, for example triaged.'),
    })
    .strict()
);
export type RemoveTagInput = z.infer<typeof RemoveTagInputSchema>;

export const ListAnalysesInputSchema = lazySchema(() =>
  z
    .object({
      sampleId: vmrayId('Sample id from getSubmission or getSampleByHash.'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .describe('Maximum number of analyses to return, 1 to 100. Omit for the VMRay default.'),
    })
    .strict()
);
export type ListAnalysesInput = z.infer<typeof ListAnalysesInputSchema>;
