/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { segment, tenableRequest, toBuffer, utf8Prefix } from './client';
import { DOWNLOAD_MAX_BYTES } from './constants';
import type {
  DownloadScanExportInput,
  DownloadVulnerabilityExportChunkInput,
  ExportScanInput,
  ExportUuidInput,
  RequestVulnerabilityExportInput,
  ScanFileInput,
} from './types';
import {
  DownloadScanExportInputSchema,
  DownloadVulnerabilityExportChunkInputSchema,
  ExportScanInputSchema,
  ExportUuidInputSchema,
  RequestVulnerabilityExportInputSchema,
  ScanFileInputSchema,
} from './types';

/** The filters object of a vulnerability export: only the filters given, tags grouped by category. */
const exportFilters = ({
  cveIds,
  severity,
  state,
  pluginIds,
  tags,
  since,
}: RequestVulnerabilityExportInput): Record<string, unknown> => {
  const filters: Record<string, unknown> = {};
  if (cveIds) filters.cve_id = cveIds;
  if (severity) filters.severity = severity;
  if (state) filters.state = state;
  if (pluginIds) filters.plugin_id = pluginIds;
  if (since !== undefined) filters.since = since;
  for (const { category, value } of tags ?? []) {
    const key = `tag.${category}`;
    filters[key] = [...((filters[key] as string[] | undefined) ?? []), value];
  }
  return filters;
};

export const exportActions: ConnectorSpec['actions'] = {
  requestVulnerabilityExport: {
    isTool: false,
    scope: 'read',
    description:
      'Start an asynchronous vulnerability export filtered by CVE ids, severity, state (OPEN, REOPENED, FIXED), plugin ids, tags and a since time. Returns export_uuid: check getVulnerabilityExportStatus until FINISHED, then read each chunk with downloadVulnerabilityExportChunk.',
    input: RequestVulnerabilityExportInputSchema,
    handler: async (ctx, input: RequestVulnerabilityExportInput) => {
      const filters = exportFilters(input);
      const { data } = await tenableRequest(ctx, 'requestVulnerabilityExport', {
        method: 'POST',
        url: '/vulns/export',
        data: {
          num_assets: input.numAssets,
          include_plugin_output: input.includePluginOutput,
          properties: input.properties,
          ...(Object.keys(filters).length > 0 ? { filters } : {}),
        },
      });
      return data;
    },
  },

  getVulnerabilityExportStatus: {
    isTool: false,
    scope: 'read',
    description:
      'Check a vulnerability export started by requestVulnerabilityExport. Returns status (QUEUED, PROCESSING, FINISHED, CANCELLED or ERROR), chunks_available (the chunk ids ready to read) and the chunk counts.',
    input: ExportUuidInputSchema,
    handler: async (ctx, { exportUuid }: ExportUuidInput) => {
      const { data } = await tenableRequest(ctx, 'getVulnerabilityExportStatus', {
        method: 'GET',
        url: `/vulns/export/${segment(exportUuid)}/status`,
      });
      return data;
    },
  },

  downloadVulnerabilityExportChunk: {
    isTool: false,
    scope: 'read',
    description:
      'Read one chunk of a FINISHED vulnerability export. Returns the finding records (asset, plugin, severity, state, timestamps) and their count. Chunk ids come from chunks_available of getVulnerabilityExportStatus; an expired chunk fails with HTTP 404.',
    input: DownloadVulnerabilityExportChunkInputSchema,
    handler: async (ctx, { exportUuid, chunkId }: DownloadVulnerabilityExportChunkInput) => {
      const { data } = await tenableRequest(ctx, 'downloadVulnerabilityExportChunk', {
        method: 'GET',
        url: `/vulns/export/${segment(exportUuid)}/chunks/${segment(chunkId)}`,
        // A chunk of up to 5,000 assets with plugin output can pass the default 1 MiB limit.
        maxContentLength: DOWNLOAD_MAX_BYTES,
      });
      // The chunk is sent as application/octet-stream holding a JSON array.
      const records: unknown = Array.isArray(data) ? data : JSON.parse(toBuffer(data).toString());
      if (!Array.isArray(records)) {
        throw new Error('downloadVulnerabilityExportChunk failed: the chunk is not a JSON array');
      }
      return { exportUuid, chunkId, count: records.length, records };
    },
  },

  exportScan: {
    isTool: false,
    scope: 'read',
    description:
      'Start building a report of a scan run in csv, html, pdf or nessus format. Returns file, the file id: check getScanExportStatus until ready, then read it with downloadScanExport. html and pdf need chapters and exist only for scans up to 60 days old.',
    input: ExportScanInputSchema,
    handler: async (ctx, { scanId, format, chapters, historyId }: ExportScanInput) => {
      const { data } = await tenableRequest<{ file?: string | number }>(ctx, 'exportScan', {
        method: 'POST',
        url: `/scans/${segment(scanId)}/export`,
        params: { history_id: historyId },
        data: { format, ...(chapters ? { chapters: chapters.join(';') } : {}) },
      });
      // Only the file id: the temporary download token in the response is not returned.
      return { scanId: String(scanId), file: data.file === undefined ? null : String(data.file) };
    },
  },

  getScanExportStatus: {
    isTool: false,
    scope: 'read',
    description:
      'Check a scan report started by exportScan. Returns status; ready means downloadScanExport can read the file.',
    input: ScanFileInputSchema,
    handler: async (ctx, { scanId, fileId }: ScanFileInput) => {
      const { data } = await tenableRequest(ctx, 'getScanExportStatus', {
        method: 'GET',
        url: `/scans/${segment(scanId)}/export/${segment(fileId)}/status`,
      });
      return data;
    },
  },

  downloadScanExport: {
    isTool: false,
    scope: 'read',
    description:
      'Download a ready scan report and return its content: csv, html and nessus as text, pdf as base64. Text is cut at maxBytes (default 1 MiB) and flagged truncated; a pdf larger than maxBytes is not returned (truncated true, no content). sizeBytes is the full size.',
    input: DownloadScanExportInputSchema,
    handler: async (ctx, { scanId, fileId, format, maxBytes }: DownloadScanExportInput) => {
      const { data } = await tenableRequest(ctx, 'downloadScanExport', {
        method: 'GET',
        url: `/scans/${segment(scanId)}/export/${segment(fileId)}/download`,
        responseType: 'arraybuffer',
        // The one download path: reports above the default 1 MiB response limit are read up to
        // 10 MiB, then cut to maxBytes.
        maxContentLength: DOWNLOAD_MAX_BYTES,
      });
      const bytes = toBuffer(data);
      const truncated = bytes.length > maxBytes;
      const result = { scanId: String(scanId), fileId, format, sizeBytes: bytes.length, truncated };
      if (format === 'pdf') {
        return truncated
          ? { ...result, encoding: 'base64', content: null }
          : { ...result, encoding: 'base64', content: bytes.toString('base64') };
      }
      return { ...result, encoding: 'utf8', content: utf8Prefix(bytes, maxBytes) };
    },
  },
};
