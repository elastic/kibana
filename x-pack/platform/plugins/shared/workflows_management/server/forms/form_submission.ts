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
  FORM_TRIGGER_SOURCE,
  getFormTriggerId,
  isFormTrigger,
  toWorkflowExecutionEngineModel,
} from '@kbn/workflows';
import type { FormTrigger } from '@kbn/workflows';
import type {
  WorkflowFormDefinition,
  WorkflowFormFileUploadResponse,
} from '@kbn/workflows/common/forms';
import { getConditionalRules } from '@kbn/workflows/spec/lib/conditional_inputs';
import { resolveRef } from '@kbn/workflows/spec/lib/field_conversion';
import type { FormInputIssue } from '@kbn/workflows/spec/lib/form_inputs';
import { validateFormInputs } from '@kbn/workflows/spec/lib/form_inputs';
import type { FormInputs } from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';
import type { WorkflowsExecutionEnginePluginStart } from '@kbn/workflows-execution-engine/server';
import { getFormFileFields, resolveFormFiles, storeFormFile } from './form_files';
import type { WorkflowFormObjectRef, WorkflowFormRef } from './form_secret';
import type { WorkflowFormMissReason } from './types';
import { renderExternalResumeErrorPage } from '../api/external_resume/render_external_resume_page';
import type { WorkflowFormRequestOutcome } from '../api/routes/utils/workflow_audit_logging';
import type { ResolveWorkflowFormResult } from '../lib/resolve_workflow_form';
import type { WorkflowProperties } from '../storage/workflow_storage';

const FORM_NOT_FOUND_TITLE = i18n.translate('workflows.forms.notFoundTitle', {
  defaultMessage: 'Form not available',
});

export const FORM_NOT_FOUND_MESSAGE = i18n.translate('workflows.forms.notFoundMessage', {
  defaultMessage:
    'This form does not exist or is offline. Ask the person who shared the link for a new one.',
});

export const FORM_INVALID_INPUT_MESSAGE = i18n.translate('workflows.forms.invalidInputMessage', {
  defaultMessage: 'Some fields are not valid. Fix them and submit again.',
});

/** The 404 form for a form URL that does not serve. The same for every reason. */
export const FORM_NOT_FOUND_HTML = renderExternalResumeErrorPage(
  FORM_NOT_FOUND_MESSAGE,
  FORM_NOT_FOUND_TITLE
);

const FORM_RATE_LIMITED_TITLE = i18n.translate('workflows.forms.rateLimitedTitle', {
  defaultMessage: 'Too many requests',
});

export const FORM_RATE_LIMITED_MESSAGE = i18n.translate('workflows.forms.rateLimitedMessage', {
  defaultMessage: 'This form has too many requests now. Wait a moment, then try again.',
});

/** The 429 form for a form URL that is over its rate limits. */
export const FORM_RATE_LIMITED_HTML = renderExternalResumeErrorPage(
  FORM_RATE_LIMITED_MESSAGE,
  FORM_RATE_LIMITED_TITLE
);

/** One request to a form URL: the form its link id names, and the secret. */
export type FormRequest = WorkflowFormObjectRef & { secret: string };

/** Why a form request was refused: a 404, or a 429 for the rate limits. Only the audit log sees it. */
export type FormMissReason =
  | WorkflowFormMissReason
  | 'forms_disabled'
  | 'run_failed'
  | 'unexpected_error'
  | 'in_flight_limit'
  | 'submit_rate_limited'
  | 'upload_rate_limited'
  | 'no_file_field'
  | 'upload_failed';

type RateLimitReason = Extract<
  FormMissReason,
  'in_flight_limit' | 'submit_rate_limited' | 'upload_rate_limited'
>;

interface ServableForm {
  workflow: WorkflowProperties;
  trigger: FormTrigger;
  ref: WorkflowFormRef;
}

export interface FormSubmissionDeps {
  areFormsEnabled: () => Promise<boolean>;
  resolveWorkflowForm: (
    form: WorkflowFormObjectRef,
    secret: string
  ) => Promise<ResolveWorkflowFormResult>;
  executeWorkflowAsServiceAccount: WorkflowsExecutionEnginePluginStart['executeWorkflowAsServiceAccount'];
  /** Counts one submit whose secret matched against the submit budget of the form. */
  consumeSubmitBudget: (ref: WorkflowFormRef) => InboundRateLimitDecision;
  /** Counts one file upload whose secret matched against the upload budget of the form. */
  consumeUploadBudget: (ref: WorkflowFormRef) => InboundRateLimitDecision;
  /** The internal file service. Form files are stored as Kibana files. */
  getFileService: () => Promise<FileServiceStart>;
}

/**
 * The result of one form request, and what to audit about it. The route turns it into a response.
 * `ref` is the form the link id named, set once its secret matched.
 */
export type FormResult = (
  | { status: 'shell'; outcome: 'served'; reason?: undefined }
  | {
      status: 'definition';
      definition: WorkflowFormDefinition;
      outcome: 'served';
      reason?: undefined;
    }
  | { status: 'submitted'; outcome: 'submitted'; executionId: string; reason?: undefined }
  | {
      status: 'uploaded';
      outcome: 'uploaded';
      upload: WorkflowFormFileUploadResponse;
      reason?: undefined;
    }
  | { status: 'invalid'; outcome: 'invalid_input'; issues: FormInputIssue[]; reason?: undefined }
  | {
      status: 'rate_limited';
      outcome: 'rate_limited';
      reason: RateLimitReason;
      /** The `Retry-After` of the 429, in seconds. */
      retryAfterSeconds: number;
    }
  | {
      status: 'not_found';
      outcome: Extract<WorkflowFormRequestOutcome, 'not_found' | 'error'>;
      reason: FormMissReason;
      /** The error behind an `error` outcome, for the audit log. */
      error?: unknown;
    }
) & { ref?: WorkflowFormRef };

/** Every miss looks the same to the visitor: a bad secret, an offline form, a disabled kill switch. */
export const formNotFound = (reason: FormMissReason, error?: unknown): FormResult => ({
  status: 'not_found',
  outcome: error === undefined ? 'not_found' : 'error',
  reason,
  ...(error === undefined ? {} : { error }),
});

/** A 429 with `Retry-After`. Only a verified submit or the in-flight cap answers with it. */
export const formRateLimited = (
  reason: RateLimitReason,
  retryAfterSeconds: number
): FormResult => ({ status: 'rate_limited', outcome: 'rate_limited', reason, retryAfterSeconds });

const resolveForm = async (
  deps: FormSubmissionDeps,
  { secret, ...form }: FormRequest
): Promise<ServableForm | { reason: FormMissReason; ref?: WorkflowFormRef }> => {
  if (!(await deps.areFormsEnabled())) {
    return { reason: 'forms_disabled' };
  }
  const result = await deps.resolveWorkflowForm(form, secret);
  if ('reason' in result) {
    return result;
  }
  const { ref } = result;
  // Resolving checked that the workflow has this form trigger.
  const trigger = result.workflow.definition?.triggers.find(
    (candidate): candidate is FormTrigger =>
      isFormTrigger(candidate) && getFormTriggerId(candidate) === ref.formId
  );
  return trigger ? { workflow: result.workflow, trigger, ref } : { reason: 'trigger_missing', ref };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const SCHEMA_MAP_KEYS = ['properties', 'patternProperties', '$defs', 'definitions'] as const;
const SCHEMA_KEYS = ['items', 'additionalProperties', 'not', 'if', 'then', 'else'] as const;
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
 * resolve counts as a password: the form cannot prove its default is safe to send.
 */
const hasPassword = (schema: unknown, root: RootSchema, visited = new Set<unknown>()): boolean => {
  // Each schema is checked once, so refs that share definitions stay linear.
  if (!isRecord(schema) || visited.has(schema)) {
    return false;
  }
  visited.add(schema);
  const { $ref: ref, format } = schema;
  if (typeof ref === 'string') {
    const target = resolveRef(ref, root);
    if (!target || hasPassword(target, root, visited)) {
      return true;
    }
  }
  return (
    format === 'password' || childSchemas(schema).some((child) => hasPassword(child, root, visited))
  );
};

/** True when the field has a default that can hold a password value: the form must not send it. */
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
 * True when the schema or a schema inside it, through refs too, has a `default`. Visits each schema
 * once, so refs that share definitions stay linear.
 */
const hasDefault = (schema: unknown, root: RootSchema, visited = new Set<unknown>()): boolean => {
  if (!isRecord(schema) || visited.has(schema)) {
    return false;
  }
  visited.add(schema);
  const { $ref: ref } = schema;
  return (
    schema.default !== undefined ||
    (typeof ref === 'string' && hasDefault(resolveRef(ref, root), root, visited)) ||
    childSchemas(schema).some((child) => hasDefault(child, root, visited))
  );
};

/**
 * Removes every `default` in the schema and the schemas inside it, through refs too. A field that
 * had one leaves its `required` list: the run still fills it. Visits each schema once.
 */
const omitAllDefaults = (schema: unknown, root: RootSchema, visited = new Set<unknown>()): void => {
  if (!isRecord(schema) || visited.has(schema)) {
    return;
  }
  visited.add(schema);
  const { properties, required } = schema;
  if (isRecord(properties) && Array.isArray(required)) {
    schema.required = required.filter((name) => {
      const field = resolveField(properties[name], root);
      return !(isRecord(field) && field.default !== undefined);
    });
  }
  delete schema.default;
  const { $ref: ref } = schema;
  if (typeof ref === 'string') {
    omitAllDefaults(resolveRef(ref, root), root, visited);
  }
  childSchemas(schema).forEach((child) => omitAllDefaults(child, root, visited));
};

/** The root and every `then`/`else` branch that declares fields. */
const fieldBlocks = (schema: Record<string, unknown>): Array<Record<string, unknown>> =>
  [schema, ...getConditionalRules(schema).flatMap((rule) => [rule.then, rule.else])]
    .filter(isRecord)
    .filter((block) => isRecord(block.properties));

/**
 * A branch can make a root field a password, or give a default to a password field of the root.
 * A field that is a password, or holds one, in the root or in any branch loses every default
 * inside it, in every block. A field that had one leaves `required`: the run still fills it.
 */
const omitBranchPasswordDefaults = (
  inputs: Record<string, unknown>,
  result: Record<string, unknown>
): void => {
  const root = inputs as RootSchema;
  const blocks = fieldBlocks(inputs);
  const fieldsOf = (block: Record<string, unknown>) =>
    Object.entries(block.properties as Record<string, unknown>);
  const passwords = new Set(
    blocks
      .flatMap(fieldsOf)
      .filter(([, field]) => hasPassword(field, root))
      .map(([name]) => name)
  );
  // Read from the inputs: the first pass already removed some of these defaults.
  const hadDefault = new Set(
    blocks
      .flatMap(fieldsOf)
      .filter(([name, field]) => passwords.has(name) && hasDefault(field, root))
      .map(([name]) => name)
  );
  const visited = new Set<unknown>();
  for (const block of fieldBlocks(result)) {
    for (const name of passwords) {
      omitAllDefaults(
        (block.properties as Record<string, unknown>)[name],
        result as RootSchema,
        visited
      );
    }
    if (Array.isArray(block.required)) {
      block.required = block.required.filter((name) => !hadDefault.has(name));
    }
  }
};

/** The form inputs without any `default` that can hold a password value. */
export const toFormInputs = (inputs: FormInputs): FormInputs => {
  const result = omitPasswordDefaults(inputs, inputs as RootSchema) as Record<string, unknown>;
  if (getConditionalRules(inputs).length > 0) {
    omitBranchPasswordDefaults(inputs as Record<string, unknown>, result);
  }
  return result as FormInputs;
};

/**
 * Only what the visitor needs to fill the form. Never the steps, the YAML, other triggers, or a
 * password default.
 */
export const toFormDefinition = ({
  title,
  description,
  inputs,
  ui,
}: FormTrigger): WorkflowFormDefinition => ({
  title,
  ...(description === undefined ? {} : { description }),
  ...(inputs === undefined ? {} : { inputs: toFormInputs(inputs) }),
  ...(ui === undefined ? {} : { ui }),
});

/** A miss, with the form when the secret matched, so the audit log names the real form. */
const missOf = ({
  reason,
  ref,
}: {
  reason: FormMissReason;
  ref?: WorkflowFormRef;
}): FormResult => ({
  ...formNotFound(reason),
  ref,
});

/** GET of the form URL: checks the secret before the app shell renders. */
export const getFormShell = async (
  deps: FormSubmissionDeps,
  request: FormRequest
): Promise<FormResult> => {
  const form = await resolveForm(deps, request);
  return 'reason' in form ? missOf(form) : { status: 'shell', outcome: 'served', ref: form.ref };
};

/** GET of the form API: returns the form definition. */
export const getFormDefinition = async (
  deps: FormSubmissionDeps,
  request: FormRequest
): Promise<FormResult> => {
  const form = await resolveForm(deps, request);
  if ('reason' in form) {
    return missOf(form);
  }
  return {
    status: 'definition',
    definition: toFormDefinition(form.trigger),
    outcome: 'served',
    ref: form.ref,
  };
};

/**
 * POST of the form API: validates the values and starts the run as the form's service account.
 * The values of undeclared fields are dropped.
 */
export const submitForm = async (
  deps: FormSubmissionDeps,
  request: FormRequest,
  body: Record<string, unknown>
): Promise<FormResult> => {
  const form = await resolveForm(deps, request);
  if ('reason' in form) {
    return missOf(form);
  }
  const { ref } = form;
  // Only a submit counts, and only once the secret matched, so a 429 does not show that the form
  // exists. An invalid form counts too: it reads the form as much as a valid one.
  const decision = deps.consumeSubmitBudget(ref);
  if (!decision.allowed) {
    return { ...formRateLimited('submit_rate_limited', decision.retryAfterSeconds), ref };
  }

  const validation = validateFormInputs(form.trigger.inputs, body);
  if (!validation.success) {
    return { status: 'invalid', outcome: 'invalid_input', issues: validation.issues, ref };
  }
  const withFiles = await resolveFormFiles({
    fileService: await deps.getFileService(),
    ref,
    inputs: form.trigger.inputs,
    values: validation.data,
  });
  if (!withFiles.success) {
    return { status: 'invalid', outcome: 'invalid_input', issues: withFiles.issues, ref };
  }

  try {
    const { workflowExecutionId } = await deps.executeWorkflowAsServiceAccount(
      toWorkflowExecutionEngineModel({ ...form.workflow, id: ref.workflowId }),
      {
        spaceId: ref.spaceId,
        // Steps read a submission as `form.inputs`. `inputs` holds only manual, API, and child values.
        inputs: {},
        form: { inputs: withFiles.data },
        triggeredBy: FORM_TRIGGER_SOURCE,
        metadata: { formId: ref.formId },
      }
    );
    return { status: 'submitted', outcome: 'submitted', executionId: workflowExecutionId, ref };
  } catch (error) {
    return { ...formNotFound('run_failed', error), ref };
  }
};

/** The file a visitor uploads: its name, MIME type, and bytes. */
export interface FormFileUpload {
  name: string;
  mimeType: string;
  content: Readable;
  abort$?: Observable<unknown>;
}

/**
 * POST of the form file API: stores one file for the form. Only a form with a file field takes
 * files. The response token is the value of the file field in the submit.
 */
export const uploadFormFile = async (
  deps: FormSubmissionDeps,
  request: FormRequest,
  upload: FormFileUpload
): Promise<FormResult> => {
  const form = await resolveForm(deps, request);
  if ('reason' in form) {
    return missOf(form);
  }
  const { ref } = form;
  if (getFormFileFields(form.trigger.inputs).length === 0) {
    return { ...formNotFound('no_file_field'), ref };
  }
  const decision = deps.consumeUploadBudget(ref);
  if (!decision.allowed) {
    return { ...formRateLimited('upload_rate_limited', decision.retryAfterSeconds), ref };
  }
  try {
    const file = await storeFormFile({ fileService: await deps.getFileService(), ref, ...upload });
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
    return { ...formNotFound('upload_failed', error), ref };
  }
};
