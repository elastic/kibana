/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * VMRay connector: submit files and URLs for sandbox analysis and read submissions, verdicts,
 * IOCs, MITRE ATT&CK techniques and analyses from VMRay Cloud or a self-hosted VMRay appliance.
 *
 * Auth: the VMRay API key is sent as `Authorization: api_key <key>`; the user enters the whole
 * value, prefix included. Every action sends one request and nothing is retried.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import { isAxiosError } from 'axios';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  AddTagInputSchema,
  GetSampleByHashInputSchema,
  GetSampleIocsInputSchema,
  GetSampleMitreAttackInputSchema,
  GetSubmissionInputSchema,
  ListAnalysesInputSchema,
  RemoveTagInputSchema,
  SubmitSampleInputSchema,
  type AddTagInput,
  type GetSampleByHashInput,
  type GetSampleIocsInput,
  type GetSampleMitreAttackInput,
  type GetSubmissionInput,
  type ListAnalysesInput,
  type RemoveTagInput,
  type SubmitSampleInput,
} from './types';

/** The body every VMRay answer has. */
interface VmrayBody<T = unknown> {
  result?: string;
  data?: T;
  error_msg?: string;
  continuation_id?: number;
}

interface SubmitData {
  errors?: Array<{ error_msg?: string }>;
  submissions?: unknown[];
}

/** The REST root of the configured instance (the config schema only accepts https). */
const getRestUrl = (ctx: ActionContext): string =>
  `${new URL(ctx.config?.url as string).origin}/rest`;

/**
 * Adds the action name and VMRay's error text to a failed request and rethrows the same error,
 * so its HTTP status and response stay on it.
 */
const withVendorMessage =
  (action: string) =>
  (error: unknown): never => {
    if (isAxiosError<VmrayBody>(error)) {
      const text = error.response?.data?.error_msg?.trim();
      error.message = `${action}: ${error.message}${text ? `: ${text}` : ''}`;
    }
    throw error;
  };

const vmrayGet = async <T>(
  ctx: ActionContext,
  action: string,
  path: string,
  params?: Record<string, number>
): Promise<VmrayBody<T>> => {
  const response = await ctx.client
    .get<VmrayBody<T>>(`${getRestUrl(ctx)}${path}`, {
      headers: { Accept: 'application/json' },
      ...(params === undefined ? {} : { params }),
    })
    .catch(withVendorMessage(action));
  return response.data;
};

const vmrayPost = async <T>(
  ctx: ActionContext,
  action: string,
  path: string,
  data?: FormData | URLSearchParams
): Promise<VmrayBody<T>> => {
  const response = await ctx.client
    .post<VmrayBody<T>>(`${getRestUrl(ctx)}${path}`, data, {
      headers: { Accept: 'application/json' },
    })
    .catch(withVendorMessage(action));
  return response.data;
};

const vmrayDelete = async (
  ctx: ActionContext,
  action: string,
  path: string
): Promise<VmrayBody> => {
  const response = await ctx.client
    .delete<VmrayBody>(`${getRestUrl(ctx)}${path}`, { headers: { Accept: 'application/json' } })
    .catch(withVendorMessage(action));
  return response.data;
};

const tagPath = ({ submissionId, tag }: AddTagInput | RemoveTagInput): string =>
  `/submission/${submissionId}/tag/${encodeURIComponent(tag)}`;

/** True for an address with nothing after the host and no user name or password in it. */
const isBareInstanceUrl = (value: string): boolean => {
  // z.url() already refused a value that is not a URL; refinements still run on it.
  if (!URL.canParse(value)) return true;
  const url = new URL(value);
  return url.pathname === '/' && !url.username && !url.password && !/[?#]/.test(value);
};

const HASH_TYPES: Record<number, string> = { 32: 'md5', 40: 'sha1', 64: 'sha256' };

/** Printable ASCII only; any other file name goes through VMRay's base64 name field. */
const isPlainAscii = (value: string): boolean => /^[\x20-\x7E]*$/.test(value);

/** The multipart body of a file submission, built the way VMRay's own API clients build it. */
const buildFileForm = (fileContent: string, fileName: string): FormData => {
  const form = new FormData();
  const file = new Blob([Buffer.from(fileContent, 'base64')], {
    type: 'application/octet-stream',
  });
  if (isPlainAscii(fileName)) {
    form.append('sample_file', file, fileName);
  } else {
    // VMRay reads a non-ASCII file name from this field; the file part then refers to it.
    form.append('sample_filename_b64enc', Buffer.from(fileName, 'utf8').toString('base64'));
    form.append('sample_file', file, '@param=sample_filename_b64enc');
  }
  return form;
};

export const Vmray: ConnectorSpec = {
  metadata: {
    id: '.vmray',
    displayName: 'VMRay',
    description: i18n.translate('connectorSpecs.vmray.metadata.description', {
      defaultMessage:
        'Submit files and URLs to VMRay for sandbox analysis and read verdicts, IOCs and MITRE ATT&CK techniques.',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [
      {
        type: 'api_key_header_with_tls',
        isRecommended: true,
        defaults: {},
        overrides: {
          label: i18n.translate('connectorSpecs.vmray.auth.label', {
            defaultMessage: 'VMRay API key',
          }),
          meta: {
            apiKey: {
              label: i18n.translate('connectorSpecs.vmray.auth.apiKey.label', {
                defaultMessage: 'API key',
              }),
              placeholder: 'api_key YOUR_API_KEY',
              helpText: i18n.translate('connectorSpecs.vmray.auth.apiKey.helpText', {
                defaultMessage:
                  'Enter the word api_key, a space, then your VMRay API key, for example: api_key 1a2b3c. Create the key in VMRay under Analysis Settings, API Keys.',
              }),
            },
          },
        },
      },
    ],
  },

  schema: lazySchema(() =>
    z
      .object({
        url: z
          .url({ protocol: /^https$/ })
          .max(2048)
          .refine(isBareInstanceUrl, {
            message:
              'Enter only the address of the VMRay instance, for example https://cloud.vmray.com, without a user name, password, path, query or fragment.',
          })
          .describe('VMRay instance URL')
          .meta({
            widget: 'text',
            placeholder: 'https://cloud.vmray.com',
            label: i18n.translate('connectorSpecs.vmray.config.url.label', {
              defaultMessage: 'VMRay URL',
            }),
            helpText: i18n.translate('connectorSpecs.vmray.config.url.helpText', {
              defaultMessage:
                'Address of your VMRay instance with https: the VMRay Cloud host of your account, for example https://cloud.vmray.com, or your self-hosted appliance. Do not include a path.',
            }),
          }),
      })
      .strict()
  ),

  validateUrls: { fields: ['url'] },

  actions: {
    submitSample: {
      isTool: false,
      scope: 'write',
      description:
        'Submit a file (base64 content plus a file name) or a URL to VMRay for sandbox analysis. Returns the new submission and sample ids. Analysis is asynchronous: call getSubmission with the submission id until submission_finished is true, then read submission_verdict, or pass the sample id to getSampleIOCs or getSampleMitreAttack. Each call creates a new submission and uses analysis quota, so call getSampleByHash first to reuse an earlier analysis of the same file.',
      input: SubmitSampleInputSchema,
      handler: async (ctx, input: SubmitSampleInput) => {
        const body =
          input.fileContent !== undefined && input.fileName !== undefined
            ? buildFileForm(input.fileContent, input.fileName)
            : new URLSearchParams();
        if (input.url !== undefined) body.append('sample_url', input.url);
        if (input.comment !== undefined) body.append('comment', input.comment);
        if (input.tags !== undefined) body.append('tags', input.tags);
        if (input.archivePassword !== undefined) {
          body.append('archive_password', input.archivePassword);
        }

        const result = await vmrayPost<SubmitData>(ctx, 'submitSample', '/sample/submit', body);
        // VMRay answers 200 with errors and no submission when it refuses the sample.
        const errors = result.data?.errors ?? [];
        if (errors.length > 0 && !result.data?.submissions?.length) {
          throw new Error(
            `submitSample: ${errors.map((e) => e.error_msg ?? JSON.stringify(e)).join('; ')}`
          );
        }
        return result;
      },
    },

    getSubmission: {
      isTool: true,
      scope: 'read',
      description:
        'Get a VMRay submission by id: whether it is finished (submission_finished), its status, verdict (submission_verdict, for example malicious, suspicious or clean; set once finished), score, sample id and tags. Analysis is asynchronous: call it again until submission_finished is true.',
      input: GetSubmissionInputSchema,
      handler: async (ctx, input: GetSubmissionInput) =>
        vmrayGet(ctx, 'getSubmission', `/submission/${input.submissionId}`),
    },

    getSampleIOCs: {
      isTool: true,
      scope: 'read',
      description:
        "Get the indicators of compromise VMRay extracted from a sample's analyses, grouped by type (domains, ips, urls, files, filenames, emails, email_addresses, mutexes, processes, registry), each with its verdict. Optionally only the IOCs with one verdict. Empty while the analysis is not finished.",
      input: GetSampleIocsInputSchema,
      handler: async (ctx, input: GetSampleIocsInput) =>
        vmrayGet(
          ctx,
          'getSampleIOCs',
          input.verdict === undefined
            ? `/sample/${input.sampleId}/iocs`
            : `/sample/${input.sampleId}/iocs/verdict/${input.verdict}`
        ),
    },

    getSampleByHash: {
      isTool: true,
      scope: 'read',
      description:
        'Look up the samples VMRay already knows by MD5, SHA1 or SHA256 hash and return their records (sample id, hashes, verdict), to reuse an earlier analysis of the same file. An empty data list means VMRay has never seen the hash.',
      input: GetSampleByHashInputSchema,
      handler: async (ctx, input: GetSampleByHashInput) =>
        vmrayGet(
          ctx,
          'getSampleByHash',
          `/sample/${HASH_TYPES[input.hash.length]}/${input.hash.toLowerCase()}`
        ),
    },

    getSampleMitreAttack: {
      isTool: true,
      scope: 'read',
      description:
        'Get the MITRE ATT&CK techniques VMRay observed while analyzing a sample: technique id (for example T1012), technique name, tactics, matrix version, the analyses that showed it and the matching threat indicators. Empty while the analysis is not finished.',
      input: GetSampleMitreAttackInputSchema,
      handler: async (ctx, input: GetSampleMitreAttackInput) =>
        vmrayGet(ctx, 'getSampleMitreAttack', `/sample/${input.sampleId}/mitre_attack`),
    },

    addTag: {
      isTool: false,
      scope: 'write',
      description:
        'Add one tag to a VMRay submission, for example to mark it as triaged. Read the submission with getSubmission to see its tags.',
      input: AddTagInputSchema,
      handler: async (ctx, input: AddTagInput) => vmrayPost(ctx, 'addTag', tagPath(input)),
    },

    removeTag: {
      isTool: false,
      scope: 'destroy',
      description:
        'Remove one tag from a VMRay submission, for example to undo addTag. Read the submission with getSubmission to see its tags.',
      input: RemoveTagInputSchema,
      handler: async (ctx, input: RemoveTagInput) => vmrayDelete(ctx, 'removeTag', tagPath(input)),
    },

    listAnalyses: {
      isTool: true,
      scope: 'read',
      description:
        'List the analyses VMRay ran on a sample across all its submissions, each with analysis id, verdict, VM name and submission id, to compare the verdicts of several detonations of the same file. Returns one page of at most limit analyses.',
      input: ListAnalysesInputSchema,
      handler: async (ctx, input: ListAnalysesInput) =>
        vmrayGet(
          ctx,
          'listAnalyses',
          `/analysis/sample/${input.sampleId}`,
          input.limit === undefined ? undefined : { _limit: input.limit }
        ),
    },
  },

  skill: [
    '## VMRay',
    '',
    'Read what the VMRay sandbox found when it analyzed a file or URL.',
    '',
    '### Read an analysis',
    '- Call `getSampleByHash` to find the samples VMRay already knows by hash and reuse their sample ids.',
    '- Agents cannot submit files or URLs, or change the tags of a submission: a workflow or a person does that, and you read the results with the submission or sample id.',
    '- Analysis is asynchronous: call `getSubmission` until `submission_finished` is true, then read `submission_verdict`.',
    '- With the sample id, `getSampleIOCs` returns the indicators (filter by `verdict`), `getSampleMitreAttack` the ATT&CK techniques, and `listAnalyses` every analysis of the sample.',
    '',
    '### Gotchas',
    '- IOCs and techniques are empty while the analysis runs.',
    '- Nothing is retried. A refused call names the action, the HTTP status and the VMRay error text.',
  ].join('\n'),

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.vmray.test.description', {
      defaultMessage:
        'Reads one analysis, which checks the VMRay URL, the certificate settings and the API key.',
    }),
    handler: async (ctx) => {
      await vmrayGet(ctx, 'connection test', '/analysis', { _limit: 1 });
      return {};
    },
  },
};
