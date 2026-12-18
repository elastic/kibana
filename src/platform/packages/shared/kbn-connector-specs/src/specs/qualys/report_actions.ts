/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  child,
  num,
  parseXml,
  qualysSimple,
  qualysXml,
  rootOf,
  sendRequest,
  text,
  throwOnQualysError,
  toArray,
  type XmlNode,
} from './client';
import { DIGITS_PATTERN, MAX_CONTENT_CHARS, REPORT_MAX_BYTES } from './constants';
import {
  FetchReportInputSchema,
  LaunchReportInputSchema,
  ListReportsInputSchema,
  type FetchReportInput,
  type LaunchReportInput,
  type ListReportsInput,
} from './types';

const REPORT_PATH = '/api/3.0/fo/report/';

const report = (r: XmlNode) => {
  const status = child(r, 'STATUS');
  return {
    id: text(r.ID),
    title: text(r.TITLE),
    type: text(r.TYPE),
    userLogin: text(r.USER_LOGIN),
    launchDatetime: text(r.LAUNCH_DATETIME),
    outputFormat: text(r.OUTPUT_FORMAT),
    size: text(r.SIZE),
    status: {
      state: text(status?.STATE),
      message: text(status?.MESSAGE),
      percent: num(status?.PERCENT),
    },
    expirationDatetime: text(r.EXPIRATION_DATETIME),
  };
};

const listReports = async (
  ctx: ActionContext,
  action: string,
  params: Record<string, string | undefined>
) => {
  const parsed = await qualysXml(ctx, {
    action,
    method: 'GET',
    path: REPORT_PATH,
    params: { action: 'list', ...params },
  });
  const response = child(rootOf(parsed, 'REPORT_LIST_OUTPUT', action), 'RESPONSE');
  return toArray(child(response, 'REPORT_LIST')?.REPORT).map(report);
};

export const reportActions: ConnectorSpec['actions'] = {
  launchReport: {
    isTool: false,
    scope: 'write',
    description:
      'Launch a saved report from a report template (templateId) in outputFormat, optionally for ips, assetGroupIds or reportRefs (scan references for scan-based templates). Every call starts a new report. Returns reportId at once; poll listReports with id until Finished, then call fetchReport (csv or xml only).',
    input: LaunchReportInputSchema,
    handler: async (ctx, input: LaunchReportInput) => {
      const { message, items } = await qualysSimple(ctx, {
        action: 'launchReport',
        method: 'POST',
        path: REPORT_PATH,
        params: { action: 'launch' },
        form: {
          template_id: input.templateId,
          output_format: input.outputFormat,
          report_type: input.reportType,
          report_title: input.reportTitle,
          ips: input.ips,
          asset_group_ids: input.assetGroupIds,
          report_refs: input.reportRefs,
        },
      });
      const id = items.ID;
      return { reportId: id && DIGITS_PATTERN.test(id) ? id : null, message };
    },
  },

  listReports: {
    isTool: true,
    scope: 'read',
    description:
      'List saved reports with state (Running, Finished, Submitted, Canceled, Errors), output format, size and expiry. Filter by id, state, userLogin or expiresBeforeDatetime. Use it to poll a launched report until Finished before fetchReport.',
    input: ListReportsInputSchema,
    handler: async (ctx, input: ListReportsInput) => ({
      reports: await listReports(ctx, 'listReports', {
        id: input.id,
        state: input.state,
        user_login: input.userLogin,
        expires_before_datetime: input.expiresBeforeDatetime,
      }),
    }),
  },

  fetchReport: {
    isTool: true,
    scope: 'read',
    description:
      'Download a Finished saved report by id and return its text (CSV or XML, at most 250,000 characters; truncated true when cut). A report larger than 10 MiB fails. A report that is not Finished, expired or unknown fails with the Qualys code and text. PDF, HTML, DOCX, online and zipped reports are refused with an error naming the content type; launch the report as csv or xml instead.',
    input: FetchReportInputSchema,
    handler: async (ctx, input: FetchReportInput) => {
      const response = await sendRequest(ctx, {
        action: 'fetchReport',
        method: 'GET',
        path: REPORT_PATH,
        params: { action: 'fetch', id: input.id },
        // Reports pass the Kibana default response limit of 1 MB; read up to 10 MiB.
        config: { maxContentLength: REPORT_MAX_BYTES },
      });
      const contentType = String(response.headers?.['content-type'] ?? '');
      const body = String(response.data ?? '');
      // A report that is not Finished, expired or unknown comes back as a SIMPLE_RETURN error.
      if (body.includes('<SIMPLE_RETURN')) {
        throwOnQualysError('fetchReport', await parseXml('fetchReport', body));
      }
      // The format comes from the answer: text/csv or text/xml; a PDF, zip or DOCX answer is refused.
      const mimeType = contentType.split(';')[0].trim().toLowerCase();
      const format = mimeType.endsWith('/csv')
        ? 'csv'
        : mimeType.endsWith('/xml')
          ? 'xml'
          : undefined;
      if (!format) {
        throw new Error(
          `fetchReport cannot return report ${input.id}: Qualys sent ${contentType || 'no content type'}; launch the report as csv or xml.`
        );
      }
      const disposition = String(response.headers?.['content-disposition'] ?? '');
      const fileName = /filename="?([^";]+)"?/i.exec(disposition)?.[1];
      return {
        id: input.id,
        format,
        content: body.slice(0, MAX_CONTENT_CHARS),
        contentLength: body.length,
        truncated: body.length > MAX_CONTENT_CHARS,
        ...(fileName ? { fileName } : {}),
      };
    },
  },
};
