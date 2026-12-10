/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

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
import type { WorkflowPageDefinition } from '@kbn/workflows-pages-plugin/common';
import type { WorkflowPageRef } from './page_secret';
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

export type PageRequest = WorkflowPageRef & { secret: string };

/** Why a page request was refused: a 404, or a 429 for the rate limits. Only the audit log sees it. */
export type PageMissReason =
  | WorkflowPageMissReason
  | 'pages_disabled'
  | 'run_failed'
  | 'unexpected_error'
  | 'in_flight_limit'
  | 'submit_rate_limited';

type RateLimitReason = Extract<PageMissReason, 'in_flight_limit' | 'submit_rate_limited'>;

// Misses decided before the secret matched. The URL's workflow and page ids are only a claim.
// `page_offline` is decided after the secret matched: it means a real link to an offline page.
const UNVERIFIED_REASONS: ReadonlySet<PageMissReason> = new Set<PageMissReason>([
  'pages_disabled',
  'global_space',
  'page_not_found',
  'secret_mismatch',
  'unexpected_error',
  'in_flight_limit',
]);

/** True when the secret matched the page, so the ids in the URL are real. */
export const isPageRequestVerified = ({ reason }: Pick<PageResult, 'reason'>): boolean =>
  reason === undefined || !UNVERIFIED_REASONS.has(reason);

interface ServablePage {
  workflow: WorkflowProperties;
  trigger: PageTrigger;
}

export interface PageSubmissionDeps {
  arePagesEnabled: () => Promise<boolean>;
  resolveWorkflowPage: (ref: WorkflowPageRef, secret: string) => Promise<ResolveWorkflowPageResult>;
  executeWorkflowAsServiceAccount: WorkflowsExecutionEnginePluginStart['executeWorkflowAsServiceAccount'];
  /** Counts one submit whose secret matched against the submit budget of the page. */
  consumeSubmitBudget: (ref: WorkflowPageRef) => InboundRateLimitDecision;
}

/** The result of one page request, and what to audit about it. The route turns it into a response. */
export type PageResult =
  | { status: 'shell'; outcome: 'served'; reason?: undefined }
  | {
      status: 'definition';
      definition: WorkflowPageDefinition;
      outcome: 'served';
      reason?: undefined;
    }
  | { status: 'submitted'; outcome: 'submitted'; executionId: string; reason?: undefined }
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
    };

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
  { secret, ...ref }: PageRequest
): Promise<ServablePage | { reason: PageMissReason }> => {
  if (!(await deps.arePagesEnabled())) {
    return { reason: 'pages_disabled' };
  }
  const result = await deps.resolveWorkflowPage(ref, secret);
  if ('reason' in result) {
    return result;
  }
  // Resolving checked that the workflow has this page trigger.
  const trigger = result.workflow.definition?.triggers.find(
    (candidate): candidate is PageTrigger =>
      isPageTrigger(candidate) && getPageTriggerId(candidate) === ref.pageId
  );
  return trigger ? { workflow: result.workflow, trigger } : { reason: 'trigger_missing' };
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

const isPasswordWithDefault = (schema: unknown): boolean =>
  isRecord(schema) &&
  schema.type === 'string' &&
  schema.format === 'password' &&
  schema.default !== undefined;

/**
 * Removes the `default` of every password field. The run still applies it, so a required field
 * with a default leaves `required`: the visitor may leave it empty. Only keywords that hold
 * schemas are walked, so data in `default`, `enum`, or `const` stays as it is.
 */
const omitPasswordDefaults = (schema: unknown, root: RootSchema): unknown => {
  if (!isRecord(schema)) {
    return schema;
  }
  const { default: defaultValue, ...rest } = schema;
  const result: Record<string, unknown> = isPasswordWithDefault(resolveField(schema, root))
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
    result.required = required.filter(
      (name) => !isPasswordWithDefault(resolveField(properties[name], root))
    );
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

/** GET of the page URL: checks the secret before the app shell renders. */
export const getPageShell = async (
  deps: PageSubmissionDeps,
  request: PageRequest
): Promise<PageResult> => {
  const page = await resolvePage(deps, request);
  return 'reason' in page ? pageNotFound(page.reason) : { status: 'shell', outcome: 'served' };
};

/** GET of the page API: returns the form definition. */
export const getPageDefinition = async (
  deps: PageSubmissionDeps,
  request: PageRequest
): Promise<PageResult> => {
  const page = await resolvePage(deps, request);
  if ('reason' in page) {
    return pageNotFound(page.reason);
  }
  return { status: 'definition', definition: toPageDefinition(page.trigger), outcome: 'served' };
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
    return pageNotFound(page.reason);
  }
  // Only a submit counts, and only once the secret matched, so a 429 does not show that the page
  // exists. An invalid form counts too: it reads the page as much as a valid one.
  const decision = deps.consumeSubmitBudget(request);
  if (!decision.allowed) {
    return pageRateLimited('submit_rate_limited', decision.retryAfterSeconds);
  }

  const validation = validatePageInputs(page.trigger.inputs, body);
  if (!validation.success) {
    return { status: 'invalid', outcome: 'invalid_input', issues: validation.issues };
  }

  try {
    const { workflowExecutionId } = await deps.executeWorkflowAsServiceAccount(
      toWorkflowExecutionEngineModel({ ...page.workflow, id: request.workflowId }),
      {
        spaceId: request.spaceId,
        // Steps read a submission as `page.inputs`. `inputs` holds only manual, API, and child values.
        inputs: {},
        page: { inputs: validation.data },
        triggeredBy: PAGE_TRIGGER_SOURCE,
        metadata: { pageId: request.pageId },
      }
    );
    return { status: 'submitted', outcome: 'submitted', executionId: workflowExecutionId };
  } catch (error) {
    // The secret matched, so the audit keeps the ids as verified.
    return pageNotFound('run_failed', error);
  }
};
