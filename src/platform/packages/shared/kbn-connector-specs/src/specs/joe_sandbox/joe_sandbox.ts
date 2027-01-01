/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  DeleteAnalysisInputSchema,
  DownloadReportInputSchema,
  EmptyInputSchema,
  GetAnalysisInfoInputSchema,
  GetSubmissionInfoInputSchema,
  ListAnalysesInputSchema,
  SearchByHashInputSchema,
  SearchByUrlInputSchema,
  SubmitSampleInputSchema,
  SubmitUrlInputSchema,
  type DeleteAnalysisInput,
  type DownloadReportInput,
  type GetAnalysisInfoInput,
  type GetSubmissionInfoInput,
  type ListAnalysesInput,
  type SearchByHashInput,
  type SearchByUrlInput,
  type SubmitSampleInput,
  type SubmitUrlInput,
} from './types';
import { downloadReport, postForm, submitSample, submitUrl } from './client';

const DEFAULT_API_URL = 'https://jbxcloud.joesecurity.org/api';

/** A search result: the match count first, then the matches, at most limit of them. */
const searchResult = (analyses: unknown[], limit?: number) => ({
  total: analyses.length,
  analyses: limit === undefined ? analyses : analyses.slice(0, limit),
});

const isHttpsApiUrl = (value: string): boolean => {
  if (!URL.canParse(value)) return false;
  const parsed = new URL(value);
  return (
    parsed.protocol === 'https:' &&
    !parsed.username &&
    !parsed.password &&
    !parsed.search &&
    !parsed.hash
  );
};

const JoeSandboxConfigSchema = lazySchema(() =>
  z.strictObject({
    apiUrl: z
      .url()
      .max(2048)
      .refine(
        isHttpsApiUrl,
        'Enter an https Joe Sandbox Web API URL without credentials, query parameters or a fragment.'
      )
      .default(DEFAULT_API_URL)
      .describe('Joe Sandbox Web API URL')
      .meta({
        widget: 'text',
        placeholder: DEFAULT_API_URL,
        label: i18n.translate('connectorSpecs.joeSandbox.config.apiUrl.label', {
          defaultMessage: 'Joe Sandbox API URL',
        }),
        helpText: i18n.translate('connectorSpecs.joeSandbox.config.apiUrl.helpText', {
          defaultMessage:
            'Keep the default for Joe Sandbox Cloud Pro. For Cloud Basic, enter https://www.joesandbox.com/api. For an on-premises appliance, enter its Web API URL, for example https://sandbox.example.com/joesandbox/index.php/api. Only https URLs are accepted.',
        }),
      }),
  })
);

export const JoeSandbox: ConnectorSpec = {
  metadata: {
    id: '.joe_sandbox',
    displayName: 'Joe Sandbox',
    description: i18n.translate('connectorSpecs.joeSandbox.metadata.description', {
      defaultMessage:
        'Submit files and URLs to Joe Sandbox, check analysis status and verdicts, and download analysis reports.',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['agentBuilder', 'workflows'],
  },

  auth: {
    types: [
      {
        type: 'api_key_header',
        defaults: { headerField: 'apikey' },
        overrides: {
          meta: {
            apikey: {
              label: i18n.translate('connectorSpecs.joeSandbox.auth.apiKey.label', {
                defaultMessage: 'API key',
              }),
              helpText: i18n.translate('connectorSpecs.joeSandbox.auth.apiKey.helpText', {
                defaultMessage:
                  'The API key from your Joe Sandbox user settings. The connector has the rights of that Joe Sandbox user.',
              }),
            },
          },
        },
      },
    ],
  },

  schema: JoeSandboxConfigSchema,

  validateUrls: { fields: ['apiUrl'] },

  actions: {
    submitSample: {
      isTool: false,
      scope: 'write',
      input: SubmitSampleInputSchema,
      description:
        'Upload a file (base64-encoded, up to 10 MiB once decoded) to Joe Sandbox for analysis. Returns submission_id; pass it to getSubmissionInfo for the analysis ids (webid), poll getAnalysisInfo until status is finished, then download the report. Each call creates a new submission, uses analysis quota and accepts the Joe Sandbox terms and conditions on behalf of the account owner.',
      handler: async (ctx, input: SubmitSampleInput) => submitSample(ctx, input),
    },

    submitUrl: {
      isTool: false,
      scope: 'write',
      input: SubmitUrlInputSchema,
      description:
        'Submit a web site URL to Joe Sandbox for browser analysis. Returns submission_id; pass it to getSubmissionInfo for the analysis ids (webid), then poll getAnalysisInfo until status is finished. Use searchByUrl first to reuse an earlier analysis. Each call creates a new submission, uses analysis quota and accepts the Joe Sandbox terms and conditions on behalf of the account owner.',
      handler: async (ctx, input: SubmitUrlInput) => submitUrl(ctx, input),
    },

    getSubmissionInfo: {
      isTool: true,
      scope: 'read',
      input: GetSubmissionInfoInputSchema,
      description:
        'Get the state of one Joe Sandbox submission: its status (finished, or in progress such as submitted, accepted or running) and its analyses, each with webid (the analysis id), sha256 and filename. One submission can produce several analyses. Use each webid with getAnalysisInfo. Analysis is asynchronous: call this again until status is finished.',
      handler: async (ctx, { submissionId }: GetSubmissionInfoInput) =>
        (
          await postForm(ctx, 'getSubmissionInfo', 'submission/info', {
            submission_id: submissionId,
          })
        ).data,
    },

    getAnalysisInfo: {
      isTool: true,
      scope: 'read',
      input: GetAnalysisInfoInputSchema,
      description:
        'Get the status and verdict of one Joe Sandbox analysis by webid (from getSubmissionInfo, searchByHash, searchByUrl or listAnalyses; not the submission id). Returns status (finished when the report is ready), detection (for example clean, suspicious or malicious), score, file names, hashes and the analysis runs.',
      handler: async (ctx, { webid }: GetAnalysisInfoInput) =>
        (await postForm(ctx, 'getAnalysisInfo', 'analysis/info', { webid })).data,
    },

    deleteAnalysis: {
      isTool: false,
      scope: 'destroy',
      input: DeleteAnalysisInputSchema,
      description:
        'Delete one Joe Sandbox analysis by webid, with its reports and the analysed file. It cannot be undone. Returns the Joe Sandbox answer. An unknown webid, or an analysis the account may not delete, fails with the Joe Sandbox error. Joe Sandbox Cloud Basic has no delete endpoint and answers error code 8.',
      handler: async (ctx, { webid }: DeleteAnalysisInput) =>
        (await postForm(ctx, 'deleteAnalysis', 'analysis/delete', { webid })).data ?? {},
    },

    downloadReport: {
      isTool: false,
      scope: 'read',
      input: DownloadReportInputSchema,
      description:
        'Download one report or artefact of a finished Joe Sandbox analysis by webid and report type (for example html, jsonfixed, iocjson, pdf or pcap). Returns content, encoding (utf-8 for text types, base64 for binary types), filename, contentType and sizeBytes. Reports over 5 MB fail. The type sample (the malware itself) is refused. Check getAnalysisInfo for status finished first.',
      handler: async (ctx, input: DownloadReportInput) => downloadReport(ctx, input),
    },

    listAnalyses: {
      isTool: true,
      scope: 'read',
      input: ListAnalysesInputSchema,
      description:
        'List one page of the Joe Sandbox analyses the account can see (on Joe Sandbox Cloud Basic, the public analyses), each with webid and analysis_type only; read one with getAnalysisInfo. When paginationNext is in the result, pass it back as paginationNext to read the next page. The server sets the page size.',
      handler: async (ctx, { paginationNext }: ListAnalysesInput) => {
        const { data, pagination } = await postForm<unknown[]>(
          ctx,
          'listAnalyses',
          'analysis/list',
          {
            pagination: '1',
            pagination_next: paginationNext,
          }
        );
        return { paginationNext: pagination?.next ?? undefined, analyses: data };
      },
    },

    searchByHash: {
      isTool: true,
      scope: 'read',
      input: SearchByHashInputSchema,
      description:
        'Search earlier Joe Sandbox analyses for a file hash (MD5, SHA-1 or SHA-256). Returns total (the number of matches) and analyses, each with webid, status, detection, score, filename, hashes and runs; an empty list means no analysis the account can see matched. The search also matches file names that contain the hash, so a common hash can match many analyses: set limit (for example 20) to return only the first ones. Use it before submitting a file to avoid analysing it again; read a match with getAnalysisInfo.',
      handler: async (ctx, { hash, limit }: SearchByHashInput) =>
        searchResult(
          (await postForm<unknown[]>(ctx, 'searchByHash', 'analysis/search', { q: hash })).data,
          limit
        ),
    },

    searchByUrl: {
      isTool: true,
      scope: 'read',
      input: SearchByUrlInputSchema,
      description:
        'Search earlier Joe Sandbox analyses for a URL. Returns total (the number of matches) and analyses, each with webid, status, detection, score and runs; an empty list means no earlier analysis matched. The search also matches file names and comments, so check each match and set limit (for example 20) to return only the first ones; read one with getAnalysisInfo.',
      handler: async (ctx, { url, limit }: SearchByUrlInput) =>
        searchResult(
          (await postForm<unknown[]>(ctx, 'searchByUrl', 'analysis/search', { q: url })).data,
          limit
        ),
    },

    getAccountQuota: {
      isTool: true,
      scope: 'read',
      input: EmptyInputSchema,
      description:
        'Get the Joe Sandbox Cloud account information, including the submission quota and what remains of it. Joe Sandbox Cloud only: an on-premises appliance or a plan without it returns a permission error.',
      handler: async (ctx) => ({
        account: (await postForm(ctx, 'getAccountQuota', 'account/info', {})).data,
      }),
    },

    isOnline: {
      isTool: true,
      scope: 'read',
      input: EmptyInputSchema,
      description:
        'Check whether the Joe Sandbox servers are running (online true) or in maintenance mode (online false).',
      handler: async (ctx) => (await postForm(ctx, 'isOnline', 'server/online', {})).data,
    },
  },

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.joeSandbox.test.description', {
      defaultMessage: 'Checks the API key with the Joe Sandbox server status call.',
    }),
    handler: async (ctx: ActionContext) => {
      const { data } = await postForm<{ online?: boolean } | undefined>(
        ctx,
        'test',
        'server/online',
        {}
      );
      return {
        message:
          data?.online === false
            ? 'Connected to Joe Sandbox; the server is in maintenance mode.'
            : 'Connected to Joe Sandbox.',
      };
    },
  },

  skill: [
    '## Joe Sandbox',
    '',
    'Joe Sandbox runs files and URLs in an isolated analysis machine and reports a verdict.',
    '',
    '### Reading verdicts',
    '- For a file hash, call `searchByHash`; for a URL, call `searchByUrl`. Each match has a `webid`.',
    '- Call `getAnalysisInfo` with a `webid` for status, detection and score. A `webid` is not a submission id.',
    '- `getSubmissionInfo` lists the analyses (`webid`) of a submission id; call it again until status is finished.',
    '- `listAnalyses` reads one page of earlier analyses; pass `paginationNext` back for the next page.',
    '- `getAccountQuota` shows the remaining Joe Sandbox Cloud quota; `isOnline` shows maintenance mode.',
    '',
    '### Gotchas',
    '- Analyses take minutes and there is no notification: poll the status, do not expect a verdict at once.',
    '- `searchByUrl` also matches file names and comments: check that each match is the URL you asked for.',
    '- Detection values such as malicious come from the sandbox; quote them, do not upgrade or soften them.',
  ].join('\n'),
};
