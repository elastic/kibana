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
  DEFAULT_REPORT_BYTES,
  HASH_LENGTHS,
  HASH_TYPES,
  MAX_ANALYSIS_SECONDS,
  MAX_CONTENT_CHARS,
  MAX_DOWNLOAD_MB,
  MAX_REPORT_BYTES,
  MAX_TASK_ID,
  REPORT_FORMATS,
} from './constants';

const taskId = (text: string) => z.number().int().min(1).max(MAX_TASK_ID).describe(text);

/** The analysis options shared by submitFile and submitUrl. */
const analysisOptions = () => ({
  machine: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe('Label of the analysis machine, from listMachines. Omit it to let CAPE pick one.'),
  platform: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .optional()
    .describe('Analysis platform, for example windows or linux.'),
  package: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe(
      'Analysis package, for example exe, dll, doc, zip or ie. Omit it to let CAPE choose.'
    ),
  timeout: z
    .number()
    .int()
    .min(1)
    .max(MAX_ANALYSIS_SECONDS)
    .optional()
    .describe('Analysis duration in seconds, 1 to 86400.'),
  priority: z
    .number()
    .int()
    .min(1)
    .max(3)
    .optional()
    .describe('Task priority: 1 (low) to 3 (high).'),
  options: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .optional()
    .describe('Comma-separated package options in key=value form.'),
  tags: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe('Comma-separated machine tags that select a machine; set platform with it.'),
  custom: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe('Free text passed to the CAPE processing modules.'),
  memory: z.boolean().optional().describe('Take a full memory dump of the analysis machine.'),
  enforceTimeout: z
    .boolean()
    .optional()
    .describe('Run the analysis for the full timeout even when the sample exits earlier.'),
});

export const SubmitFileInputSchema = lazySchema(() =>
  z
    .object({
      content: z
        .base64()
        .min(1)
        .max(MAX_CONTENT_CHARS)
        .describe('File content as padded standard base64, at most 40,000,000 characters (30 MB).'),
      fileName: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .describe('File name for the upload, for example invoice.pdf.exe.'),
      ...analysisOptions(),
    })
    .strict()
);
export type SubmitFileInput = z.infer<typeof SubmitFileInputSchema>;

export const SubmitUrlInputSchema = lazySchema(() =>
  z
    .object({
      url: z
        .url({ protocol: /^https?$/ })
        .max(2048)
        .describe('Full URL to analyze, with http:// or https://.'),
      ...analysisOptions(),
    })
    .strict()
);
export type SubmitUrlInput = z.infer<typeof SubmitUrlInputSchema>;

export const TaskInputSchema = lazySchema(() =>
  z.object({ taskId: taskId('CAPE task id, from data.task_ids of a submission.') }).strict()
);
export type TaskInput = z.infer<typeof TaskInputSchema>;

export const DeleteTaskInputSchema = lazySchema(() =>
  z
    .object({ taskId: taskId('Id of the CAPE task to delete; its status must be reported.') })
    .strict()
);
export type DeleteTaskInput = z.infer<typeof DeleteTaskInputSchema>;

export const GetReportInputSchema = lazySchema(() =>
  z
    .object({
      taskId: taskId('CAPE task id whose status is reported.'),
      reportFormat: z
        .enum(REPORT_FORMATS)
        .default('litereport')
        .describe('litereport for the smaller summary (default) or json for the full report.'),
      maxBytes: z
        .number()
        .int()
        .min(1)
        .max(MAX_REPORT_BYTES)
        .default(DEFAULT_REPORT_BYTES)
        .describe(
          'Largest report to accept, in bytes: 1 to 204800 (200 KB), default 51200 (50 KB).'
        ),
    })
    .strict()
);
export type GetReportInput = z.infer<typeof GetReportInputSchema>;

export const GetDroppedFilesInputSchema = lazySchema(() =>
  z
    .object({
      taskId: taskId('CAPE task id whose status is reported.'),
      maxSizeMb: z
        .number()
        .int()
        .min(1)
        .max(MAX_DOWNLOAD_MB)
        .default(MAX_DOWNLOAD_MB)
        .describe('Largest archive to accept, in MB: 1 to 10, default 10.'),
    })
    .strict()
);
export type GetDroppedFilesInput = z.infer<typeof GetDroppedFilesInputSchema>;

export const GetFileByHashInputSchema = lazySchema(() =>
  z
    .object({
      hashType: z.enum(HASH_TYPES).describe('Hash type: md5 or sha256.'),
      hash: z
        .string()
        .trim()
        .min(32)
        .max(64)
        .regex(/^[A-Fa-f0-9]+$/, 'hash must be hexadecimal')
        .describe('Hex digest of the file: 32 characters for md5, 64 for sha256.'),
    })
    .strict()
    .superRefine((input, refinement) => {
      const expected = HASH_LENGTHS[input.hashType];
      if (input.hash.length !== expected) {
        refinement.addIssue({
          code: 'custom',
          path: ['hash'],
          message: `getFileByHash: a ${input.hashType} hash is ${expected} hexadecimal characters`,
        });
      }
    })
);
export type GetFileByHashInput = z.infer<typeof GetFileByHashInputSchema>;

export const NoInputSchema = lazySchema(() => z.object({}).strict());
