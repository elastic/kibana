/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { BaseStepDefinition } from '@kbn/workflows';
import { i18n } from '@kbn/i18n';
import { ACTION_AGENT_FILE_DOWNLOAD_ROUTE } from '../../../../../endpoint/constants';
import { RESPONSE_ACTION_ID_MAX_LENGTH } from '../../../../../endpoint/service/response_actions/constants';
import {
  buildResponseActionStepCommonInputSchema,
  buildResponseActionStepOutputSchemaWithResultFields,
} from '../schemas';

export const GetEndpointFileStepId = 'security.getEndpointFile' as const;
export const GET_FILE_STEP_MAX_ENDPOINT_IDS = 25;
export const GET_FILE_STEP_PATH_MAX_LENGTH = 4096;
export const GET_FILE_STEP_MAX_FILES = 100;
/**
 * Fits the download path for any ids the step schemas accept: the action id appears twice and the endpoint id once,
 * each up to RESPONSE_ACTION_ID_MAX_LENGTH UTF-16 units, and encodeURIComponent writes at most 9 characters per unit.
 */
export const GET_FILE_STEP_DOWNLOAD_URI_MAX_LENGTH =
  ACTION_AGENT_FILE_DOWNLOAD_ROUTE.length + 3 * 9 * RESPONSE_ACTION_ID_MAX_LENGTH + 1;
export const GET_FILE_STEP_FILE_NAME_MAX_LENGTH = 1024;
/** A SHA-256 digest as the agent reports it: 64 hex characters. */
export const GET_FILE_STEP_SHA256_PATTERN = /^[a-fA-F0-9]{64}$/;
export const GET_FILE_STEP_TYPE_MAX_LENGTH = 64;

export const getEndpointFileInputSchema = lazySchema(() =>
  buildResponseActionStepCommonInputSchema('retrieve', {
    maxEndpointIds: GET_FILE_STEP_MAX_ENDPOINT_IDS,
  }).extend({
    path: z
      .string()
      .min(1)
      .max(GET_FILE_STEP_PATH_MAX_LENGTH)
      // A pattern, not a refine: it is kept in the JSON schema, so the workflow editor flags a blank path too.
      .regex(/\S/, { message: 'path cannot be empty or contain only whitespace' })
      .describe('Full path of the file to retrieve on each host. 1-4096 characters.'),
  })
);

/** Builds the optional per-host file retrieval fields. */
export const buildGetFileResultFieldsShape = () => ({
  zip_size: z.number().int().min(0).optional(),
  files: z
    .array(
      z.object({
        path: z.string().min(1).max(GET_FILE_STEP_PATH_MAX_LENGTH),
        file_name: z.string().max(GET_FILE_STEP_FILE_NAME_MAX_LENGTH).optional(),
        sha256: z.string().regex(GET_FILE_STEP_SHA256_PATTERN).optional(),
        size: z.number().int().min(0).optional(),
        type: z.string().max(GET_FILE_STEP_TYPE_MAX_LENGTH).optional(),
      })
    )
    .max(GET_FILE_STEP_MAX_FILES)
    .optional(),
  files_truncated: z.literal(true).optional(),
  download_uri: z.string().min(1).max(GET_FILE_STEP_DOWNLOAD_URI_MAX_LENGTH).optional(),
});

export type GetFileResultFields = z.infer<
  z.ZodObject<ReturnType<typeof buildGetFileResultFieldsShape>>
>;

export const getEndpointFileOutputSchema = lazySchema(() =>
  buildResponseActionStepOutputSchemaWithResultFields(buildGetFileResultFieldsShape())
);
export type GetEndpointFileInput = z.infer<typeof getEndpointFileInputSchema>;

export const getEndpointFileStepCommonDefinition: BaseStepDefinition<
  typeof getEndpointFileInputSchema,
  typeof getEndpointFileOutputSchema
> = {
  id: GetEndpointFileStepId,
  category: StepCategory.KibanaSecurity,
  stability: 'tech_preview',
  label: i18n.translate('xpack.securitySolution.workflows.steps.getEndpointFile.label', {
    defaultMessage: 'Get file (Elastic Defend)',
  }),
  description: i18n.translate(
    'xpack.securitySolution.workflows.steps.getEndpointFile.description',
    {
      defaultMessage: 'Retrieve a file from Elastic Defend hosts and wait for the upload.',
    }
  ),
  inputSchema: getEndpointFileInputSchema,
  outputSchema: getEndpointFileOutputSchema,
  documentation: {
    details: i18n.translate(
      'xpack.securitySolution.workflows.steps.getEndpointFile.documentation.details',
      {
        defaultMessage:
          'The step sends one get-file action per run for one path on up to 25 hosts. It waits up to wait_timeout (default 30m, max 24h). Set the workflow settings.timeout (default 6h) to cover the wait. Hosts refuse directories and files over 100 MB. The host status is then failed and error contains the agent error.\n\n' +
          'After the request is accepted, check status (success/partial/failed/timed_out) and error_code. Only hosts with status success can return zip_size, files, files_truncated and download_uri. Each file has a path and may include file_name, sha256 (64 hex characters), size and type. files_truncated is true when the host reports that it truncated the file list, or when the 100-file limit or shared output byte budget cuts it. download_uri is also missing when the file was exported instead of uploaded to Kibana. File fields are missing when the final status read fails or the step ends with RESULT_TOO_LARGE. RESULT_TOO_LARGE can mean the action ran on every host but its results could not be read.\n\n' +
          "download_uri is an authenticated Kibana API path. It is not a public URL. Downloading requires access to the action's space, Security (Read) and File Operations (All) (file_operations_all) on an Enterprise license.\n\n" +
          "The step isn't idempotent: every run creates a new action. Do not use on-failure.retry or a step-level timeout: retry sends another action, and a timeout fails the step while the action keeps running. Use settings.concurrency to prevent overlapping runs. If Kibana restarts while the request is in flight, the resumed run can also send a second action.\n\n" +
          "The run's user needs Security (Read), File Operations (All) and Response Actions History (Read) on an Enterprise license. The route enforces Security access, File Operations and the license. The history probe checks Response Actions History before dispatch: without it, the step returns MISSING_PRIVILEGE and no action is created. After waitForApproval, the approver is that user unless the workflow runs as a service account. If history access is lost after dispatch, the step returns failed with STATUS_UNREADABLE_FORBIDDEN.\n\n" +
          'The request is rejected with AGENTS_NOT_IN_SPACE and no action is created when none of the endpoint IDs is an Elastic Defend host in this space, or when any of them belongs to another space. An unknown endpoint ID next to valid ones does not stop the request: the action is sent to the valid hosts, the unknown ID gets status dropped and is listed in dropped_endpoint_ids, and the step ends partial. ACTION_NOT_VISIBLE and STATUS_UNREADABLE_FORBIDDEN mean the action was created but its results could not be read. DISPATCH_UNCONFIRMED means the request could not be confirmed and the action may have been sent, even if it is missing from Response Actions history. Check the history before sending it again.',
      }
    ),
    examples: [
      `## Get a file from the alert's host
\`\`\`yaml
- name: collect_file
  type: security.getEndpointFile
  # Do not retry: each run creates a new action.
  with:
    endpoint_ids: ["{{ event.alerts[0].agent.id }}"]
    alert_ids: ["{{ event.alerts[0]._id }}"]
    path: /etc/passwd
    wait_timeout: 30m
# files may be missing. Use | compact before iterating and check for a file before logging.
- name: log_file
  type: console
  if: "\${{ steps.collect_file.output.results[0].files[0].sha256 != blank and steps.collect_file.output.results[0].download_uri != blank }}"
  with:
    message: '{{ steps.collect_file.output.results[0].files[0].sha256 }} {{ steps.collect_file.output.results[0].download_uri }}'
\`\`\``,
    ],
  },
};
