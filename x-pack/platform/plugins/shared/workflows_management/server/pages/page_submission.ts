/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Observable } from 'rxjs';
import type { Readable } from 'stream';
import type { FileServiceStart } from '@kbn/files-plugin/server';
import { i18n } from '@kbn/i18n';
import type { InboundRateLimitDecision } from '@kbn/inbound-rate-limiter';
import {
  getPageTriggerId,
  isPageTrigger,
  PAGE_TRIGGER_SOURCE,
  toWorkflowExecutionEngineModel,
} from '@kbn/workflows';
import type { PageTrigger } from '@kbn/workflows';
import { resolveRef } from '@kbn/workflows/spec/lib/field_conversion';
import type { PageInputIssue } from '@kbn/workflows/spec/lib/page_inputs';
import { validatePageInputs } from '@kbn/workflows/spec/lib/page_inputs';
import type { WorkflowsExecutionEnginePluginStart } from '@kbn/workflows-execution-engine/server';
import type {
  WorkflowPageDefinition,
  WorkflowPageFileUploadResponse,
} from '@kbn/workflows-pages-plugin/common';
import { getPageFileFields, resolvePageFiles, storePageFile } from './page_files';
import type { WorkflowPageObjectRef, WorkflowPageRef } from './page_secret';
import type { WorkflowPageMissReason } from './types';
import { renderExternalResumeErrorPage } from '../api/external_resume/render_external_resume_page';
import type { WorkflowPageRequestOutcome } from '../api/routes/utils/workflow_audit_logging';
import type { ResolveWorkflowPageResult } from '../lib/resolve_workflow_page';
import type { WorkflowProperties } from '../storage/workflow_storage';

const PAGE_NOT_FOUND_TITLE = i18n.translate('workflows.pages.notFoundTitle', {
  defaultMessage: 'Page not available',
});

export const PAGE_NOT_FOUND_MESSAGE = i18n.translate('workflows.pages.notFoundMessage', {
  defaultMessage:
    'This page does not exist or is offline. Ask the person who shared the link for a new one.',
});

export const PAGE_INVALID_INPUT_MESSAGE = i18n.translate('workflows.pages.invalidInputMessage', {
  defaultMessage: 'Some fields are not valid. Fix them and submit again.',
});

/** The 404 page for a page URL that does not serve. The same for every reason. */
export const PAGE_NOT_FOUND_HTML = renderExternalResumeErrorPage(
  PAGE_NOT_FOUND_MESSAGE,
  PAGE_NOT_FOUND_TITLE
);

const PAGE_RATE_LIMITED_TITLE = i18n.translate('workflows.pages.rateLimitedTitle', {
  defaultMessage: 'Too many requests',
});

export const PAGE_RATE_LIMITED_MESSAGE = i18n.translate('workflows.pages.rateLimitedMessage', {
  defaultMessage: 'This page has too many requests now. Wait a moment, then try again.',
});

/** The 429 page for a page URL that is over its rate limits. */
export const PAGE_RATE_LIMITED_HTML = renderExternalResumeErrorPage(
  PAGE_RATE_LIMITED_MESSAGE,
  PAGE_RATE_LIMITED_TITLE
);

/** One request to a page URL: the page its link id names, and the secret. */
export type PageRequest = WorkflowPageObjectRef & { secret: string };

/** Why a page request was refused: a 404, or a 429 for the rate limits. Only the audit log sees it. */
export type PageMissReason =
  | WorkflowPageMissReason
  | 'pages_disabled'
  | 'run_failed'
  | 'unexpected_error'
  | 'in_flight_limit'
  | 'submit_rate_limited'
  | 'upload_rate_limited'
  | 'no_file_field'
  | 'upload_failed';

type RateLimitReason = Extract<
  PageMissReason,
  'in_flight_limit' | 'submit_rate_limited' | 'upload_rate_limited'
>;

interface ServablePage {
  workflow: WorkflowProperties;
  trigger: PageTrigger;
  ref: WorkflowPageRef;
}

export interface PageSubmissionDeps {
  arePagesEnabled: () => Promise<boolean>;
  resolveWorkflowPage: (
    page: WorkflowPageObjectRef,
    secret: string
  ) => Promise<ResolveWorkflowPageResult>;
  executeWorkflowAsServiceAccount: WorkflowsExecutionEnginePluginStart['executeWorkflowAsServiceAccount'];
  /** Counts one submit whose secret matched against the submit budget of the page. */
  consumeSubmitBudget: (ref: WorkflowPageRef) => InboundRateLimitDecision;
  /** Counts one file upload whose secret matched against the upload budget of the page. */
  consumeUploadBudget: (ref: WorkflowPageRef) => InboundRateLimitDecision;
  /** The internal file service. Page files are stored as Kibana files. */
  getFileService: () => Promise<FileServiceStart>;
}

/**
 * The result of one page request, and what to audit about it. The route turns it into a response.
 * `ref` is the page the link id named, set once its secret matched.
 */
export type PageResult = (
  | { status: 'shell'; outcome: 'served'; reason?: undefined }
  | {
      status: 'definition';
      definition: WorkflowPageDefinition;
      outcome: 'served';
      reason?: undefined;
    }
  | { status: 'submitted'; outcome: 'submitted'; executionId: string; reason?: undefined }
  | {
      status: 'uploaded';
      outcome: 'uploaded';
      upload: WorkflowPageFileUploadResponse;
      reason?: undefined;
    }
  | { status: 'invalid'; outcome: 'invalid_input'; issues: PageInputIssue[]; reason?: undefined }
  | {
      status: 'rate_limited';
      outcome: 'rate_limited';
      reason: RateLimitReason;
      /** The `Retry-After` of the 429, in seconds. */
      retryAfterSeconds: number;
    }
  | {
      status: 'not_found';
      outcome: Extract<WorkflowPageRequestOutcome, 'not_found' | 'error'>;
      reason: PageMissReason;
      /** The error behind an `error` outcome, for the audit log. */
      error?: unknown;
    }
) & { ref?: WorkflowPageRef };

/** Every miss looks the same to the visitor: a bad secret, an offline page, a disabled kill switch. */
export const pageNotFound = (reason: PageMissReason, error?: unknown): PageResult => ({
  status: 'not_found',
  outcome: error === undefined ? 'not_found' : 'error',
  reason,
  ...(error === undefined ? {} : { error }),
});

/** A 429 with `Retry-After`. Only a verified submit or the in-flight cap answers with it. */
export const pageRateLimited = (
  reason: RateLimitReason,
  retryAfterSeconds: number
): PageResult => ({ status: 'rate_limited', outcome: 'rate_limited', reason, retryAfterSeconds });

const resolvePage = async (
  deps: PageSubmissionDeps,
  { secret, ...page }: PageRequest
): Promise<ServablePage | { reason: PageMissReason; ref?: WorkflowPageRef }> => {
  if (!(await deps.arePagesEnabled())) {
    return { reason: 'pages_disabled' };
  }
  const result = await deps.resolveWorkflowPage(page, secret);
  if ('reason' in result) {
    return result;
  }
  const { ref } = result;
  // Resolving checked that the workflow has this page trigger.
  const trigger = result.workflow.definition?.triggers.find(
    (candidate): candidate is PageTrigger =>
      isPageTrigger(candidate) && getPageTriggerId(candidate) === ref.pageId
  );
  return trigger ? { workflow: result.workflow, trigger, ref } : { reason: 'trigger_missing', ref };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const SCHEMA_MAP_KEYS = ['properties', 'patternProperties', '$defs', 'definitions'] as const;
const SCHEMA_KEYS = ['items', 'additionalProperties', 'not'] as const;
const SCHEMA_LIST_KEYS = ['anyOf', 'oneOf', 'allOf', 'prefixItems'] as const;

type RootSchema = Parameters<typeof resolveRef>[1];

/** Follows `$ref` to the field schema. Stops on a ref that points back to itself. */
const resolveField = (schema: unknown, root: RootSchema, seen = new Set<string>()): unknown => {
  if (!isRecord(schema) || typeof schema.$ref !== 'string' || seen.has(schema.$ref)) {
    return schema;
  }
  const { $ref: ref, ...siblings } = schema;
  const target = resolveRef(ref, root);
  return target ? resolveField({ ...target, ...siblings }, root, new Set([...seen, ref])) : schema;
};

/** The schemas inside a schema: only keywords that hold schemas, never data. */
const childSchemas = (schema: Record<string, unknown>): unknown[] => [
  ...SCHEMA_MAP_KEYS.flatMap((key) => (isRecord(schema[key]) ? Object.values(schema[key]) : [])),
  ...SCHEMA_KEYS.flatMap((key) => schema[key] ?? []),
  ...SCHEMA_LIST_KEYS.flatMap((key) => (Array.isArray(schema[key]) ? schema[key] : [])),
];

/**
 * True when the schema is a password field or holds one, through refs too. A ref that does not
 * resolve counts as a password: the page cannot prove its default is safe to send.
 */
const hasPassword = (schema: unknown, root: RootSchema, seen = new Set<string>()): boolean => {
  if (!isRecord(schema)) {
    return false;
  }
  const { $ref: ref, format } = schema;
  if (typeof ref === 'string' && !seen.has(ref)) {
    const target = resolveRef(ref, root);
    if (!target || hasPassword(target, root, new Set([...seen, ref]))) {
      return true;
    }
  }
  return (
    format === 'password' || childSchemas(schema).some((child) => hasPassword(child, root, seen))
  );
};

/** True when the field has a default that can hold a password value: the page must not send it. */
const isPasswordWithDefault = (schema: unknown, root: RootSchema): boolean => {
  const field = resolveField(schema, root);
  return isRecord(field) && field.default !== undefined && hasPassword(field, root);
};

/**
 * Removes every `default` that can hold a password value: of a password field, and of an object or
 * array that holds one. The run still applies it, so a required field with a removed default
 * leaves `required`: the visitor may leave it empty. Only keywords that hold schemas are walked, so
 * data in `default`, `enum`, or `const` stays as it is.
 */
const omitPasswordDefaults = (schema: unknown, root: RootSchema): unknown => {
  if (!isRecord(schema)) {
    return schema;
  }
  const { default: defaultValue, ...rest } = schema;
  const result: Record<string, unknown> = isPasswordWithDefault(schema, root)
    ? rest
    : { ...rest, ...(defaultValue === undefined ? {} : { default: defaultValue }) };
  for (const key of SCHEMA_MAP_KEYS) {
    const map = schema[key];
    if (isRecord(map)) {
      result[key] = Object.fromEntries(
        Object.entries(map).map(([name, child]) => [name, omitPasswordDefaults(child, root)])
      );
    }
  }
  for (const key of SCHEMA_KEYS) {
    const child = schema[key];
    if (child !== undefined) {
      result[key] = Array.isArray(child)
        ? child.map((item) => omitPasswordDefaults(item, root))
        : omitPasswordDefaults(child, root);
    }
  }
  for (const key of SCHEMA_LIST_KEYS) {
    const list = schema[key];
    if (Array.isArray(list)) {
      result[key] = list.map((item) => omitPasswordDefaults(item, root));
    }
  }
  const { properties, required } = schema;
  if (isRecord(properties) && Array.isArray(required)) {
    result.required = required.filter((name) => !isPasswordWithDefault(properties[name], root));
  }
  return result;
};

/**
 * Only what the visitor needs to fill the form. Never the steps, the YAML, other triggers, or a
 * password default.
 */
export const toPageDefinition = ({
  title,
  description,
  inputs,
  ui,
}: PageTrigger): WorkflowPageDefinition => ({
  title,
  ...(description === undefined ? {} : { description }),
  ...(inputs === undefined
    ? {}
    : { inputs: omitPasswordDefaults(inputs, inputs as RootSchema) as typeof inputs }),
  ...(ui === undefined ? {} : { ui }),
});

/** A miss, with the page when the secret matched, so the audit log names the real page. */
const missOf = ({
  reason,
  ref,
}: {
  reason: PageMissReason;
  ref?: WorkflowPageRef;
}): PageResult => ({
  ...pageNotFound(reason),
  ref,
});

/** GET of the page URL: checks the secret before the app shell renders. */
export const getPageShell = async (
  deps: PageSubmissionDeps,
  request: PageRequest
): Promise<PageResult> => {
  const page = await resolvePage(deps, request);
  return 'reason' in page ? missOf(page) : { status: 'shell', outcome: 'served', ref: page.ref };
};

/** GET of the page API: returns the form definition. */
export const getPageDefinition = async (
  deps: PageSubmissionDeps,
  request: PageRequest
): Promise<PageResult> => {
  const page = await resolvePage(deps, request);
  if ('reason' in page) {
    return missOf(page);
  }
  return {
    status: 'definition',
    definition: toPageDefinition(page.trigger),
    outcome: 'served',
    ref: page.ref,
  };
};

/**
 * POST of the page API: validates the values and starts the run as the page's service account.
 * The values of undeclared fields are dropped.
 */
export const submitPage = async (
  deps: PageSubmissionDeps,
  request: PageRequest,
  body: Record<string, unknown>
): Promise<PageResult> => {
  const page = await resolvePage(deps, request);
  if ('reason' in page) {
    return missOf(page);
  }
  const { ref } = page;
  // Only a submit counts, and only once the secret matched, so a 429 does not show that the page
  // exists. An invalid form counts too: it reads the page as much as a valid one.
  const decision = deps.consumeSubmitBudget(ref);
  if (!decision.allowed) {
    return { ...pageRateLimited('submit_rate_limited', decision.retryAfterSeconds), ref };
  }

  const validation = validatePageInputs(page.trigger.inputs, body);
  if (!validation.success) {
    return { status: 'invalid', outcome: 'invalid_input', issues: validation.issues, ref };
  }
  const withFiles = await resolvePageFiles({
    fileService: await deps.getFileService(),
    ref,
    inputs: page.trigger.inputs,
    values: validation.data,
  });
  if (!withFiles.success) {
    return { status: 'invalid', outcome: 'invalid_input', issues: withFiles.issues, ref };
  }

  try {
    const { workflowExecutionId } = await deps.executeWorkflowAsServiceAccount(
      toWorkflowExecutionEngineModel({ ...page.workflow, id: ref.workflowId }),
      {
        spaceId: ref.spaceId,
        // Steps read a submission as `page.inputs`. `inputs` holds only manual, API, and child values.
        inputs: {},
        page: { inputs: withFiles.data },
        triggeredBy: PAGE_TRIGGER_SOURCE,
        metadata: { pageId: ref.pageId },
      }
    );
    return { status: 'submitted', outcome: 'submitted', executionId: workflowExecutionId, ref };
  } catch (error) {
    return { ...pageNotFound('run_failed', error), ref };
  }
};

/** The file a visitor uploads: its name, MIME type, and bytes. */
export interface PageFileUpload {
  name: string;
  mimeType: string;
  content: Readable;
  abort$?: Observable<unknown>;
}

/**
 * POST of the page file API: stores one file for the page. Only a page with a file field takes
 * files. The response token is the value of the file field in the submit.
 */
export const uploadPageFile = async (
  deps: PageSubmissionDeps,
  request: PageRequest,
  upload: PageFileUpload
): Promise<PageResult> => {
  const page = await resolvePage(deps, request);
  if ('reason' in page) {
    return missOf(page);
  }
  const { ref } = page;
  if (getPageFileFields(page.trigger.inputs).length === 0) {
    return { ...pageNotFound('no_file_field'), ref };
  }
  const decision = deps.consumeUploadBudget(ref);
  if (!decision.allowed) {
    return { ...pageRateLimited('upload_rate_limited', decision.retryAfterSeconds), ref };
  }
  try {
    const file = await storePageFile({ fileService: await deps.getFileService(), ref, ...upload });
    return {
      status: 'uploaded',
      outcome: 'uploaded',
      upload: {
        fileId: file.id,
        name: file.name,
        mimeType: file.mimeType ?? upload.mimeType,
        size: file.size ?? 0,
      },
      ref,
    };
  } catch (error) {
    return { ...pageNotFound('upload_failed', error), ref };
  }
};
