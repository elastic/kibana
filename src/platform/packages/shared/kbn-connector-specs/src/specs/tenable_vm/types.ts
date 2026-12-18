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
  DATE_RANGE_MAX_DAYS,
  DOWNLOAD_DEFAULT_BYTES,
  DOWNLOAD_MAX_BYTES,
  INT32_MAX,
  PAGE_LIMIT_DEFAULT,
  PAGE_LIMIT_MAX,
  SCAN_EXPORT_CHAPTERS,
  SCAN_EXPORT_FORMATS,
  SEVERITIES,
  VULNERABILITY_STATES,
} from './constants';

// Connector-defined bounds: Tenable documents no limit for these.
const MAX_FILTERS = 20;
const MAX_BULK_IDS = 1000;

const text = (max: number) => z.string().trim().min(1).max(max);

const uuidField = (description: string) => z.uuid().max(36).describe(description);

const int32 = (min: number, description: string) =>
  z.number().int().min(min).max(INT32_MAX).describe(description);

const pageLimit = (what: string) =>
  z
    .number()
    .int()
    .min(1)
    .max(PAGE_LIMIT_MAX)
    .default(PAGE_LIMIT_DEFAULT)
    .describe(`${what} per page (default ${PAGE_LIMIT_DEFAULT}).`);

const unixTime = (description: string) =>
  int32(0, `${description} Unix time in seconds, for example 1764547200.`).optional();

// listScans returns the numeric id, so a workflow passes it as it is; the schedule_uuid is a string.
const scanIdField = () =>
  z
    .union([
      z.number().int().min(0).max(INT32_MAX),
      text(64).regex(/^[A-Za-z0-9-]+$/, {
        message: 'scanId is a numeric scan id or a schedule UUID',
      }),
    ])
    .describe('Scan id: the numeric id or the schedule_uuid of a scan, from listScans.');

const fileIdField = () =>
  text(128)
    // Tenable file ids hold letters, digits, '-', '_' and ':' (live: SSEUF-<uuid>-C:<hex>-pdf).
    .regex(/^[A-Za-z0-9_:-]+$/, { message: 'fileId is the file value returned by exportScan' })
    .describe('The file value returned by exportScan.');

const historyIdField = () =>
  int32(0, 'A run id (history id) from getScanHistory; omit it for the latest run.').optional();

const WorkbenchFilterSchema = lazySchema(() =>
  z.strictObject({
    filter: text(128).describe(
      'Filter name from the Tenable workbench filter list, for example host.hostname for assets or plugin.attributes.cve.raw for vulnerabilities.'
    ),
    quality: text(32).describe('Filter operator, for example eq, neq or match.'),
    value: text(1024).describe('Filter value, for example web01.example.com or CVE-2024-3400.'),
  })
);

const workbenchFilters = (what: string, required: boolean) => {
  const filters = z
    .array(WorkbenchFilterSchema)
    .min(1)
    .max(MAX_FILTERS)
    .describe(`Workbench ${what} filters, applied in the order given.`);
  return {
    filters: required ? filters : filters.optional(),
    filterSearchType: z
      .enum(['and', 'or'])
      .optional()
      .describe('Combine the filters with and (Tenable default) or or.'),
    dateRange: z
      .number()
      .int()
      .min(1)
      .max(DATE_RANGE_MAX_DAYS)
      .optional()
      .describe('Only data from the last N days, up to 90.'),
  };
};

export const SearchAssetsInputSchema = lazySchema(() =>
  z.strictObject({
    ...workbenchFilters('asset', true),
    allFields: z
      .boolean()
      .optional()
      .describe('true returns the full attribute set of each asset instead of the default fields.'),
  })
);
export type SearchAssetsInput = z.infer<typeof SearchAssetsInputSchema>;

export const SearchVulnerabilitiesInputSchema = lazySchema(() =>
  z
    .strictObject({
      assetId: uuidField(
        'Asset UUID from searchAssets. Omit it to list the affected assets that match the filters.'
      ).optional(),
      ...workbenchFilters('vulnerability', false),
    })
    .refine(({ assetId, filters }) => assetId !== undefined || filters !== undefined, {
      message:
        'Give assetId or at least one filter: an unfiltered call can return thousands of assets.',
      path: ['filters'],
    })
);
export type SearchVulnerabilitiesInput = z.infer<typeof SearchVulnerabilitiesInputSchema>;

export const RequestVulnerabilityExportInputSchema = lazySchema(() =>
  z.strictObject({
    numAssets: z
      .number()
      .int()
      .min(50)
      .max(5000)
      .optional()
      .describe('Assets per chunk, 50 to 5000 (Tenable default 50).'),
    cveIds: z
      .array(text(32))
      .min(1)
      .max(200)
      .optional()
      .describe('CVE ids, for example CVE-2024-3400; up to 200.'),
    severity: z.array(z.enum(SEVERITIES)).min(1).max(5).optional().describe('Severities.'),
    state: z
      .array(z.enum(VULNERABILITY_STATES))
      .min(1)
      .max(3)
      .optional()
      .describe('Vulnerability states: OPEN, REOPENED or FIXED.'),
    pluginIds: z.array(int32(1, 'Plugin id.')).min(1).max(1000).optional().describe('Plugin ids.'),
    tags: z
      .array(
        z.strictObject({
          category: text(128).describe('Tag category, for example Location.'),
          value: text(256).describe('Tag value, for example London.'),
        })
      )
      .min(1)
      .max(100)
      .optional()
      .describe('Asset tags to filter on, as category and value pairs.'),
    since: unixTime('Only findings seen, fixed or changed since this time.'),
    includePluginOutput: z
      .boolean()
      .optional()
      .describe('false leaves plugin output out of each record (Tenable default true).'),
    properties: z
      .array(text(64))
      .min(1)
      .max(200)
      .optional()
      .describe('Only these record properties, for example asset, plugin, severity, state.'),
  })
);
export type RequestVulnerabilityExportInput = z.infer<typeof RequestVulnerabilityExportInputSchema>;

export const ExportUuidInputSchema = lazySchema(() =>
  z.strictObject({
    exportUuid: uuidField('export_uuid returned by requestVulnerabilityExport.'),
  })
);
export type ExportUuidInput = z.infer<typeof ExportUuidInputSchema>;

export const DownloadVulnerabilityExportChunkInputSchema = lazySchema(() =>
  z.strictObject({
    exportUuid: uuidField('export_uuid returned by requestVulnerabilityExport.'),
    chunkId: int32(0, 'A chunk id from chunks_available of getVulnerabilityExportStatus.'),
  })
);
export type DownloadVulnerabilityExportChunkInput = z.infer<
  typeof DownloadVulnerabilityExportChunkInputSchema
>;

export const ListScansInputSchema = lazySchema(() =>
  z.strictObject({
    folderId: int32(0, 'Only scans in this folder (folder id from the folders list).').optional(),
    lastModificationDate: unixTime('Only scans active or run on or after this time.'),
    startedFrom: unixTime('Only scans whose latest run started on or after this time.'),
    startedTo: unixTime('Only scans whose latest run started before this time.'),
  })
);
export type ListScansInput = z.infer<typeof ListScansInputSchema>;

export const ScanIdInputSchema = lazySchema(() => z.strictObject({ scanId: scanIdField() }));
export type ScanIdInput = z.infer<typeof ScanIdInputSchema>;

export const LaunchScanInputSchema = lazySchema(() =>
  z.strictObject({
    scanId: scanIdField(),
    altTargets: z
      .array(text(1024))
      .min(1)
      .max(MAX_BULK_IDS)
      .optional()
      .describe(
        'Targets that replace the saved targets for this run: hosts, IP addresses, ranges or CIDR blocks.'
      ),
    rollover: z
      .boolean()
      .optional()
      .describe('true scans only the targets an earlier timed-out run did not reach.'),
  })
);
export type LaunchScanInput = z.infer<typeof LaunchScanInputSchema>;

export const GetScanResultsInputSchema = lazySchema(() =>
  z.strictObject({ scanId: scanIdField(), historyId: historyIdField() })
);
export type GetScanResultsInput = z.infer<typeof GetScanResultsInputSchema>;

export const GetScanHistoryInputSchema = lazySchema(() =>
  z.strictObject({
    scanId: scanIdField(),
    limit: pageLimit('Runs'),
    offset: int32(0, 'Index of the first run to return (default 0).').optional(),
    sort: text(64)
      .regex(/^[a-z_]+:(asc|desc)$/, { message: 'sort is field:asc or field:desc' })
      .optional()
      .describe('field:asc or field:desc, for example start_date:desc.'),
    excludeRollover: z.boolean().default(false).describe('true leaves rollover runs out.'),
  })
);
export type GetScanHistoryInput = z.infer<typeof GetScanHistoryInputSchema>;

export const ListScannersInputSchema = lazySchema(() => z.strictObject({}));

export const GetPluginInputSchema = lazySchema(() =>
  z.strictObject({ pluginId: int32(1, 'Plugin id, for example 19506.') })
);
export type GetPluginInput = z.infer<typeof GetPluginInputSchema>;

export const ListTagValuesInputSchema = lazySchema(() =>
  z.strictObject({
    filter: text(256)
      .optional()
      .describe('field:operator:value, for example category_name:eq:Location or value:match:prod.'),
    limit: pageLimit('Values'),
    offset: int32(0, 'Index of the first value to return (default 0).').optional(),
    sort: text(64)
      .optional()
      .describe('field:asc or field:desc, comma separated, for example value:asc.'),
  })
);
export type ListTagValuesInput = z.infer<typeof ListTagValuesInputSchema>;

export const ListAssetTagsInputSchema = lazySchema(() =>
  z.strictObject({ assetUuid: uuidField('Asset UUID from searchAssets.') })
);
export type ListAssetTagsInput = z.infer<typeof ListAssetTagsInputSchema>;

export const TagAssignmentInputSchema = lazySchema(() =>
  z.strictObject({
    assets: z
      .array(uuidField('Asset UUID.'))
      .min(1)
      .max(MAX_BULK_IDS)
      .describe('Asset UUIDs from searchAssets.'),
    tags: z
      .array(uuidField('Tag value UUID.'))
      .min(1)
      .max(MAX_BULK_IDS)
      .describe('Tag value UUIDs from listTagValues or listAssetTags.'),
  })
);
export type TagAssignmentInput = z.infer<typeof TagAssignmentInputSchema>;

const chaptersFormats: ReadonlyArray<(typeof SCAN_EXPORT_FORMATS)[number]> = ['html', 'pdf'];

export const ExportScanInputSchema = lazySchema(() =>
  z
    .strictObject({
      scanId: scanIdField(),
      format: z.enum(SCAN_EXPORT_FORMATS).describe('Report format: csv, html, pdf or nessus.'),
      chapters: z
        .array(z.enum(SCAN_EXPORT_CHAPTERS))
        .min(1)
        .max(SCAN_EXPORT_CHAPTERS.length)
        .optional()
        .describe('Report chapters; required for html and pdf, not used for csv and nessus.'),
      historyId: historyIdField(),
    })
    .superRefine(({ format, chapters }, refinement) => {
      const needsChapters = chaptersFormats.includes(format);
      if (needsChapters && chapters === undefined) {
        refinement.addIssue({
          code: 'custom',
          path: ['chapters'],
          message: `chapters is required for the ${format} format`,
        });
      }
      if (!needsChapters && chapters !== undefined) {
        refinement.addIssue({
          code: 'custom',
          path: ['chapters'],
          message: `chapters is not used for the ${format} format`,
        });
      }
    })
);
export type ExportScanInput = z.infer<typeof ExportScanInputSchema>;

export const ScanFileInputSchema = lazySchema(() =>
  z.strictObject({ scanId: scanIdField(), fileId: fileIdField() })
);
export type ScanFileInput = z.infer<typeof ScanFileInputSchema>;

export const DownloadScanExportInputSchema = lazySchema(() =>
  z.strictObject({
    scanId: scanIdField(),
    fileId: fileIdField(),
    format: z
      .enum(SCAN_EXPORT_FORMATS)
      .describe('The format given to exportScan: pdf is returned as base64, the others as text.'),
    maxBytes: z
      .number()
      .int()
      .min(1)
      .max(DOWNLOAD_MAX_BYTES)
      .default(DOWNLOAD_DEFAULT_BYTES)
      .describe('Most bytes of the report to return (default 1 MiB, at most 10 MiB).'),
  })
);
export type DownloadScanExportInput = z.infer<typeof DownloadScanExportInputSchema>;
