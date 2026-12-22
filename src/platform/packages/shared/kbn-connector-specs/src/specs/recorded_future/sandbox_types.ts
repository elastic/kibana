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
  SANDBOX_MAX_FILE_BYTES,
  SANDBOX_MAX_FILE_MB,
  SANDBOX_NETWORK_MODES,
  SANDBOX_PAGE_MAX,
  SANDBOX_SUBSETS,
  SANDBOX_URL_KINDS,
  SANDBOX_USER_TAGS_MAX_BYTES,
} from './constants';
import { pathIdInput } from './types';

const sampleIdInput = () =>
  pathIdInput(1024).describe(
    'Sandbox sample id, as returned when the sample was submitted or by sandboxSearchSamples and sandboxListSamples, for example 251219-tg9s9sfwst.'
  );

/** The analysis options shared by the file and the URL submissions. */
const analysisOptionFields = () => ({
  target: z
    .string()
    .trim()
    .min(1)
    .max(1024)
    .optional()
    .describe('File name to use inside the analysis, for example invoice.pdf.'),
  interactive: z
    .boolean()
    .optional()
    .describe('Run the analysis in interactive mode. Recorded Future defaults to false.'),
  userTags: z
    .array(z.string().trim().min(1).max(SANDBOX_USER_TAGS_MAX_BYTES))
    .max(50)
    .optional()
    .describe(
      'Your own identification strings for the sample, for example a case id. At most 1 KB for all tags together.'
    ),
  analysisTimeout: z
    .number()
    .int()
    .min(1)
    .max(3600)
    .optional()
    .describe(
      'How long the Sandbox runs the analysis, in seconds, 1 to 3600. Recorded Future defaults to 120.'
    ),
  network: z
    .enum(SANDBOX_NETWORK_MODES)
    .optional()
    .describe(
      'Network mode of the analysis: drop, internet (Recorded Future default), tor, sim200, sim404, simnx or vpn. vpn needs geolocation.'
    ),
  geolocation: z
    .string()
    .trim()
    .min(1)
    .max(1024)
    .optional()
    .describe('VPN exit location of the analysis. Required when network is vpn.'),
});

interface AnalysisOptions {
  userTags?: string[];
  network?: string;
  geolocation?: string;
}

const userTagsFit = ({ userTags }: AnalysisOptions) =>
  userTags === undefined ||
  Buffer.byteLength(userTags.join(''), 'utf8') <= SANDBOX_USER_TAGS_MAX_BYTES;

const vpnHasGeolocation = ({ network, geolocation }: AnalysisOptions) =>
  network !== 'vpn' || geolocation !== undefined;

export const SandboxSubmitFileInputSchema = lazySchema(() =>
  z
    .strictObject({
      file: z
        .string()
        .min(1)
        .max(Math.ceil(SANDBOX_MAX_FILE_BYTES / 3) * 4)
        .superRefine((value, refinement) => {
          const decoded = Buffer.from(value, 'base64');
          if (decoded.toString('base64') !== value) {
            refinement.addIssue({
              code: 'custom',
              message: 'sandboxSubmitFile file must be standard base64 with padding',
            });
          } else if (decoded.byteLength > SANDBOX_MAX_FILE_BYTES) {
            refinement.addIssue({
              code: 'custom',
              message: `sandboxSubmitFile file must not exceed ${SANDBOX_MAX_FILE_MB} MB once decoded`,
            });
          }
        })
        .describe(`File content, standard base64; at most ${SANDBOX_MAX_FILE_MB} MB once decoded.`),
      fileName: z
        .string()
        .trim()
        .min(1)
        .max(1024)
        .optional()
        .describe('File name sent with the upload. Defaults to sample.'),
      password: z
        .string()
        .min(1)
        .max(1024)
        .optional()
        .describe('Password that opens an encrypted archive (zip, rar and similar).'),
      ...analysisOptionFields(),
    })
    .refine(userTagsFit, {
      message: 'sandboxSubmitFile userTags must take at most 1 KB together',
      path: ['userTags'],
    })
    .refine(vpnHasGeolocation, {
      message: 'sandboxSubmitFile needs geolocation when network is vpn',
      path: ['geolocation'],
    })
);
export type SandboxSubmitFileInput = z.infer<typeof SandboxSubmitFileInputSchema>;

export const SandboxSubmitUrlInputSchema = lazySchema(() =>
  z
    .strictObject({
      url: z
        .url({ protocol: /^https?$/ })
        .max(1024)
        .describe('The http or https URL to analyse or download, for example https://example.com.'),
      kind: z
        .enum(SANDBOX_URL_KINDS)
        .optional()
        .describe(
          'url (default) analyses the web page in a browser; fetch downloads the file behind the URL and analyses the file.'
        ),
      ...analysisOptionFields(),
    })
    .refine(userTagsFit, {
      message: 'sandboxSubmitUrl userTags must take at most 1 KB together',
      path: ['userTags'],
    })
    .refine(vpnHasGeolocation, {
      message: 'sandboxSubmitUrl needs geolocation when network is vpn',
      path: ['geolocation'],
    })
);
export type SandboxSubmitUrlInput = z.infer<typeof SandboxSubmitUrlInputSchema>;

export const SandboxSampleInputSchema = lazySchema(() => z.object({ sampleId: sampleIdInput() }));
export type SandboxSampleInput = z.infer<typeof SandboxSampleInputSchema>;

export const SandboxDynamicReportInputSchema = lazySchema(() =>
  z.object({
    sampleId: sampleIdInput(),
    taskId: pathIdInput(1024).describe(
      'Analysis task id from tasks of sandboxGetSample or of the overview report, for example behavioral1.'
    ),
  })
);
export type SandboxDynamicReportInput = z.infer<typeof SandboxDynamicReportInputSchema>;

const pageFields = () => ({
  limit: z
    .number()
    .int()
    .min(1)
    .max(SANDBOX_PAGE_MAX)
    .optional()
    .describe('Samples per page, 1 to 200. Recorded Future defaults to 50.'),
  offset: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe('The next value of the previous page, passed unchanged. Omit it for the first page.'),
});

export const SandboxSearchSamplesInputSchema = lazySchema(() =>
  z.object({
    query: z
      .string()
      .trim()
      .min(1)
      .max(1024)
      .describe(
        'Sandbox search query, for example sha256:HASH, family:emotet, tag:ransomware, domain:example.com or ip:192.0.2.1; combine terms with AND, OR, NOT and from:2026-01-01.'
      ),
    ...pageFields(),
  })
);
export type SandboxSearchSamplesInput = z.infer<typeof SandboxSearchSamplesInputSchema>;

export const SandboxListSamplesInputSchema = lazySchema(() =>
  z.object({
    subset: z
      .enum(SANDBOX_SUBSETS)
      .optional()
      .describe(
        'Whose samples: owned (your own, the Recorded Future default), org (your organization) or public.'
      ),
    ...pageFields(),
  })
);
export type SandboxListSamplesInput = z.infer<typeof SandboxListSamplesInputSchema>;
