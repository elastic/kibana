/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

/** Largest sample this connector uploads (the vendor publishes no limit). */
export const MAX_SAMPLE_BYTES = 10 * 1024 * 1024;
/** Base64 length of a MAX_SAMPLE_BYTES file. */
export const MAX_SAMPLE_BASE64_LENGTH = Math.ceil(MAX_SAMPLE_BYTES / 3) * 4;
/** Largest report downloadReport returns. */
export const MAX_REPORT_BYTES = 5_000_000;

export const OTHER_PARAM_KEYS = [
  'hybrid-code-analysis',
  'hybrid-decompilation',
  'ssl-inspection',
  'vba-instrumentation',
  'js-instrumentation',
  'java-jar-tracing',
  'dotnet-tracing',
  'email-notification',
  'start-as-normal-user',
  'system-date',
  'archive-no-unpack',
  'hypervisor-based-inspection',
  'apk-instrumentation',
  'amsi-unpacking',
  'powershell-logging',
  'disable-chained-runs',
  'live-interaction',
  'url-reputation',
  'proxy-mode-config',
  'analyze-on-reverser',
] as const;

const isCanonicalBase64 = (value: string): boolean =>
  value.length > 0 && Buffer.from(value, 'base64').toString('base64') === value;

const stringList = (description: string) =>
  z.array(z.string().trim().min(1).max(64)).min(1).max(20).optional().describe(description);

const flag = (description: string) => z.boolean().optional().describe(description);

const text = (max: number, description: string) =>
  z.string().trim().min(1).max(max).optional().describe(description);

/** A password is sent as typed: not trimmed, so leading and trailing spaces stay part of it. */
const secretText = (max: number, description: string) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => value.trim().length > 0, 'A password cannot be only whitespace')
    .optional()
    .describe(description);

const analysisOptions = {
  systems: lazySchema(() =>
    stringList(
      'Analysis systems (target OS profiles), for example w10x64. Omit for automatic selection.'
    )
  ),
  internetAccess: lazySchema(() => flag('Give the analysis machine internet access.')),
  internetSimulation: lazySchema(() =>
    flag('Simulate the internet instead of giving real access.')
  ),
  analysisTime: lazySchema(() =>
    z
      .number()
      .int()
      .min(1)
      .max(3600)
      .optional()
      .describe('Maximum analysis time in seconds, 1 to 3600.')
  ),
  deleteAfterDays: lazySchema(() =>
    z
      .number()
      .int()
      .min(1)
      .max(365)
      .optional()
      .describe('Joe Sandbox Cloud only: delete the analysis after this many days (1 to 365).')
  ),
  tags: lazySchema(() => stringList('Tags for the submission.')),
  comments: lazySchema(() => text(1024, 'Comment shown with the analysis.')),
  reportCache: lazySchema(() =>
    flag('Reuse an existing report of the same sample from the report cache.')
  ),
  fastMode: lazySchema(() => flag('Faster, less thorough analysis.')),
  secondaryResults: lazySchema(() =>
    flag('Produce secondary results such as generated Yara rules.')
  ),
  localizedInternetCountry: lazySchema(() =>
    text(64, "Country to route the analysis machine's internet traffic through.")
  ),
  languageAndLocale: lazySchema(() =>
    text(64, 'Language, locale and keyboard layout of the analysis machine.')
  ),
  encryptWithPassword: lazySchema(() =>
    secretText(
      256,
      'Encrypt the analysis results with this password. Encrypted reports are returned as Joe Sandbox sends them.'
    )
  ),
  priority: lazySchema(() =>
    z
      .number()
      .int()
      .min(1)
      .max(10)
      .optional()
      .describe('On-premises only: submission priority, 1 to 10.')
  ),
  otherParams: lazySchema(() =>
    z
      .partialRecord(
        z.enum(OTHER_PARAM_KEYS),
        z.union([z.boolean(), z.string().trim().min(1).max(256)])
      )
      .optional()
      .describe(
        'Further submission options as key/value pairs; a boolean is sent as 1 or 0. Allowed keys: ' +
          `${OTHER_PARAM_KEYS.join(', ')}. url-reputation and proxy-mode-config are Joe Sandbox Cloud only.`
      )
  ),
};

export const SubmitSampleInputSchema = lazySchema(() =>
  z.strictObject({
    file: z
      .string()
      .max(MAX_SAMPLE_BASE64_LENGTH)
      .refine(isCanonicalBase64, 'file must be canonical padded base64')
      .refine(
        (value) => Buffer.from(value, 'base64').byteLength <= MAX_SAMPLE_BYTES,
        'file must not exceed 10 MiB (10,485,760 bytes) once decoded'
      )
      .describe(
        'File content, base64-encoded; at most 10 MiB (10,485,760 bytes) once decoded. In a workflow, this input is stored with the workflow execution.'
      ),
    filename: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .optional()
      .describe(
        "File name shown in the analysis, for example invoice.pdf; default 'sample'. The extension helps pick the file type."
      ),
    documentPassword: secretText(256, 'Password to open an encrypted Office or PDF document.'),
    archivePassword: secretText(
      256,
      "Password of an archive (zip, 7z, rar) that Joe Sandbox unpacks; the server default is 'infected'."
    ),
    commandLineArgument: text(
      1024,
      'Command line to start the sample with (Windows analysis systems only).'
    ),
    ...analysisOptions,
  })
);
export type SubmitSampleInput = z.infer<typeof SubmitSampleInputSchema>;

export const SubmitUrlInputSchema = lazySchema(() =>
  z.strictObject({
    url: z
      .url({ protocol: /^https?$/ })
      .max(2048)
      .describe('Web site URL to analyse (http or https), for example https://example.com/login.'),
    browser: text(64, 'Browser to open the URL with, for example chrome.'),
    ...analysisOptions,
  })
);
export type SubmitUrlInput = z.infer<typeof SubmitUrlInputSchema>;

const numericId = (description: string) =>
  z.string().trim().min(1).max(64).regex(/^\d+$/, 'must be a numeric id').describe(description);

export const GetSubmissionInfoInputSchema = lazySchema(() =>
  z.strictObject({
    submissionId: numericId(
      'Submission id returned by submitSample or submitUrl, for example 2001.'
    ),
  })
);
export type GetSubmissionInfoInput = z.infer<typeof GetSubmissionInfoInputSchema>;

export const GetAnalysisInfoInputSchema = lazySchema(() =>
  z.strictObject({
    webid: numericId(
      'Analysis id (webid), for example 1001. Not the submission id: get it from getSubmissionInfo or a search.'
    ),
  })
);
export type GetAnalysisInfoInput = z.infer<typeof GetAnalysisInfoInputSchema>;

export const DeleteAnalysisInputSchema = lazySchema(() =>
  z.strictObject({
    webid: numericId(
      'Analysis id (webid) to delete, for example 1001. Not the submission id: get it from getSubmissionInfo or a search.'
    ),
  })
);
export type DeleteAnalysisInput = z.infer<typeof DeleteAnalysisInputSchema>;

export const DownloadReportInputSchema = lazySchema(() =>
  z.strictObject({
    webid: numericId('Analysis id (webid) of a finished analysis, for example 1001.'),
    type: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .refine((value) => value.toLowerCase() !== 'sample', 'type sample is not downloaded')
      .describe(
        'Report type, for example html, json, jsonfixed, irjsonfixed, lightjson, xml, iocjson, pdf, pcap, pcapunified, bins, unpackpe or memdumps. sample is refused.'
      ),
    run: z
      .number()
      .int()
      .min(0)
      .max(100)
      .optional()
      .describe('Run index of the analysis (0 to 100); omit to let Joe Sandbox pick.'),
  })
);
export type DownloadReportInput = z.infer<typeof DownloadReportInputSchema>;

export const ListAnalysesInputSchema = lazySchema(() =>
  z.strictObject({
    paginationNext: z
      .string()
      .trim()
      .min(1)
      .max(512)
      .optional()
      .describe("paginationNext from the previous page's result; omit for the first page."),
  })
);
export type ListAnalysesInput = z.infer<typeof ListAnalysesInputSchema>;

const searchLimit = () =>
  z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('Return at most this many matches (1 to 100); omit to return all of them.');

export const SearchByHashInputSchema = lazySchema(() =>
  z.strictObject({
    hash: z
      .union([z.hash('md5').max(32), z.hash('sha1').max(40), z.hash('sha256').max(64)])
      .describe('MD5, SHA-1 or SHA-256 of the file, in hex.'),
    limit: searchLimit(),
  })
);
export type SearchByHashInput = z.infer<typeof SearchByHashInputSchema>;

export const SearchByUrlInputSchema = lazySchema(() =>
  z.strictObject({
    url: z
      .string()
      .trim()
      .min(1)
      .max(2048)
      .describe('URL to look up, for example https://example.com/login.'),
    limit: searchLimit(),
  })
);
export type SearchByUrlInput = z.infer<typeof SearchByUrlInputSchema>;

export const EmptyInputSchema = lazySchema(() => z.strictObject({}));
