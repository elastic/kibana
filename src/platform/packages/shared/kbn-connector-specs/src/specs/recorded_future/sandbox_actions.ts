/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import type { SandboxRegion } from './constants';
import { SANDBOX_API_BASES, SANDBOX_MAX_FILE_MB } from './constants';
import type {
  SandboxDynamicReportInput,
  SandboxListSamplesInput,
  SandboxSampleInput,
  SandboxSearchSamplesInput,
  SandboxSubmitFileInput,
  SandboxSubmitUrlInput,
} from './sandbox_types';
import {
  SandboxDynamicReportInputSchema,
  SandboxListSamplesInputSchema,
  SandboxSampleInputSchema,
  SandboxSearchSamplesInputSchema,
  SandboxSubmitFileInputSchema,
  SandboxSubmitUrlInputSchema,
} from './sandbox_types';

/** A Sandbox URL on the host of the configured Sandbox region (global when none is stored). */
export const sandboxUrl = (ctx: ActionContext, path: string): string =>
  `${SANDBOX_API_BASES[(ctx.config?.sandboxRegion as SandboxRegion | undefined) ?? 'global']}${path}`;

const samplePath = (sampleId: string, path = ''): string =>
  `/samples/${encodeURIComponent(sampleId)}${path}`;

type AnalysisOptions = Pick<
  SandboxSubmitUrlInput,
  'target' | 'userTags' | 'analysisTimeout' | 'network' | 'geolocation'
>;

/** The analysis options in the vendor's _json form; only the given fields are sent. */
const analysisJson = ({
  target,
  userTags,
  analysisTimeout,
  network,
  geolocation,
}: AnalysisOptions) => {
  const defaults = { timeout: analysisTimeout, network, geolocation };
  const hasDefaults = Object.values(defaults).some((value) => value !== undefined);
  return { target, user_tags: userTags, ...(hasDefaults ? { defaults } : {}) };
};

const SAMPLE_READ_NOTE =
  'Needs a Recorded Future connector set up with the Sandbox API key and a sample whose status is reported (check with sandboxGetSample).';

export const sandboxActions: ConnectorSpec['actions'] = {
  sandboxSubmitFile: {
    isTool: false,
    scope: 'write',
    description:
      `Upload a file (base64-encoded, up to ${SANDBOX_MAX_FILE_MB} MB once decoded) to the Recorded Future Sandbox for analysis. ` +
      'Needs a Recorded Future connector set up with the Sandbox API key. Returns the sample id with status pending; ' +
      'pass the id to sandboxGetSample until its status is reported, then read the overview, static or dynamic report. ' +
      'Each call creates a new sample.',
    input: SandboxSubmitFileInputSchema,
    handler: async (ctx, input: SandboxSubmitFileInput) => {
      const { file, fileName = 'sample', password, ...options } = input;
      const form = new FormData();
      form.append('file', new Blob([Buffer.from(file, 'base64')]), fileName);
      form.append('_json', JSON.stringify({ kind: 'file', password, ...analysisJson(options) }));
      const { data } = await ctx.client.post(sandboxUrl(ctx, '/samples'), form);
      return data;
    },
  },

  sandboxSubmitUrl: {
    isTool: false,
    scope: 'write',
    description:
      'Submit a URL to the Recorded Future Sandbox: kind url analyses the web page in a browser, kind fetch downloads the file behind the URL and analyses it. ' +
      'Needs a Recorded Future connector set up with the Sandbox API key. Returns the sample id with status pending; ' +
      'pass it to sandboxGetSample until reported. Each call creates a new sample.',
    input: SandboxSubmitUrlInputSchema,
    handler: async (ctx, input: SandboxSubmitUrlInput) => {
      const { url, kind = 'url', ...options } = input;
      const form = new FormData();
      form.append('_json', JSON.stringify({ kind, url, ...analysisJson(options) }));
      const { data } = await ctx.client.post(sandboxUrl(ctx, '/samples'), form);
      return data;
    },
  },

  sandboxGetSample: {
    isTool: true,
    scope: 'read',
    description:
      'Get one Recorded Future Sandbox sample by id: its status (the reports are ready when status is reported), kind, file name or URL, SHA-256 and its analysis tasks ' +
      '(task ids such as behavioral1 are the taskId of sandboxGetDynamicReport). Needs a Recorded Future connector set up with the Sandbox API key. ' +
      'Call it again to follow a pending sample; the connector does not wait.',
    input: SandboxSampleInputSchema,
    handler: async (ctx, input: SandboxSampleInput) => {
      const { data } = await ctx.client.get(sandboxUrl(ctx, samplePath(input.sampleId)));
      return data;
    },
  },

  sandboxGetOverviewReport: {
    isTool: true,
    scope: 'read',
    description:
      'Get the overview report of a Recorded Future Sandbox sample: score 0 to 10, malware family and tags, signatures with ATT&CK techniques, targets with indicators, extracted configuration and the analysis tasks. ' +
      `${SAMPLE_READ_NOTE} The report is returned whole; a report above the 1 MB Kibana response limit fails.`,
    input: SandboxSampleInputSchema,
    handler: async (ctx, input: SandboxSampleInput) => {
      const { data } = await ctx.client.get(
        sandboxUrl(ctx, samplePath(input.sampleId, '/overview.json'))
      );
      return data;
    },
  },

  sandboxGetDynamicReport: {
    isTool: true,
    scope: 'read',
    description:
      'Get the dynamic (behavioural) report of one analysis task of a Recorded Future Sandbox sample: score, signatures, process tree, network activity, extracted configuration and dumped files. ' +
      'taskId comes from tasks of sandboxGetSample or of the overview report, for example behavioral1. ' +
      `${SAMPLE_READ_NOTE} Behavioural reports can be large; the report is returned whole and one above the 1 MB Kibana response limit fails; then use sandboxGetOverviewReport for the summary.`,
    input: SandboxDynamicReportInputSchema,
    handler: async (ctx, input: SandboxDynamicReportInput) => {
      const { sampleId, taskId } = input;
      const { data } = await ctx.client.get(
        sandboxUrl(ctx, samplePath(sampleId, `/${encodeURIComponent(taskId)}/report_triage.json`))
      );
      return data;
    },
  },

  sandboxGetStaticReport: {
    isTool: true,
    scope: 'read',
    description:
      'Get the static analysis report of a Recorded Future Sandbox sample: file metadata and hashes, score and signatures found without running the sample, and unpacked files. ' +
      'Needs a Recorded Future connector set up with the Sandbox API key. The report is returned whole; one above the 1 MB Kibana response limit fails.',
    input: SandboxSampleInputSchema,
    handler: async (ctx, input: SandboxSampleInput) => {
      const { data } = await ctx.client.get(
        sandboxUrl(ctx, samplePath(input.sampleId, '/reports/static'))
      );
      return data;
    },
  },

  sandboxSearchSamples: {
    isTool: true,
    scope: 'read',
    description:
      'Search Recorded Future Sandbox analyses with the Sandbox query language, for example sha256:HASH, family:emotet, tag:ransomware, domain:example.com or ip:192.0.2.1, combined with AND, OR, NOT and from:DATE. ' +
      'Needs a Recorded Future connector set up with the Sandbox API key. Returns one page in data (limit, default 50, at most 200) and next; pass next as offset for the next page.',
    input: SandboxSearchSamplesInputSchema,
    handler: async (ctx, input: SandboxSearchSamplesInput) => {
      const { data } = await ctx.client.get(sandboxUrl(ctx, '/search'), { params: input });
      return data;
    },
  },

  sandboxListSamples: {
    isTool: true,
    scope: 'read',
    description:
      'List Recorded Future Sandbox samples, newest first: subset owned (default), org or public. ' +
      'Needs a Recorded Future connector set up with the Sandbox API key. Returns one page in data (limit, default 50, at most 200) and next; pass next as offset for the next page.',
    input: SandboxListSamplesInputSchema,
    handler: async (ctx, input: SandboxListSamplesInput) => {
      const { data } = await ctx.client.get(sandboxUrl(ctx, '/samples'), { params: input });
      return data;
    },
  },
};
