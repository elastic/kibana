/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { parseDocument } from 'yaml';
import type { Logger } from '@kbn/logging';
import {
  collectIgnoredKibanaFetcherOccurrences,
  findRunAsMode,
  IGNORED_KIBANA_FETCHER_SETTING_MESSAGE,
  transformWorkflowYamlJsontoEsWorkflow,
} from '@kbn/workflows';
import type { EsWorkflow, EsWorkflowCreate, RunAsMode, WorkflowYaml } from '@kbn/workflows';
import {
  findSecretUses,
  InvalidYamlSchemaError,
  isRecord,
  parseYamlToJSONWithoutValidation,
} from '@kbn/workflows-yaml';
import type { z } from '@kbn/zod/v4';

import { findSecretProblems } from '../../../common/lib/find_secret_problems';
import { generateWorkflowId } from '../../../common/lib/import';
import { getRunAsModeUnavailableMessage } from '../../../common/lib/validate_service_account_reference';
import { validateWorkflowYaml } from '../../../common/lib/validate_workflow_yaml';
import { getCalledWorkflowIds } from '../../../common/lib/workflow_dependents/find_call_sites';
import { updateWorkflowYamlFields } from '../../../common/lib/yaml';
import { INITIAL_WORKFLOW_VERSION } from '../../lib/workflow_version';
import type { WorkflowProperties } from '../../storage/workflow_storage';

/** Persist-time warning for ignored kibana YAML `fetcher` settings. */
export const logIgnoredKibanaFetcherOnPersist = (params: {
  logger?: Logger;
  steps: WorkflowYaml['steps'] | undefined;
  workflowName: string;
  workflowId?: string;
}): void => {
  const { logger, steps, workflowName, workflowId } = params;
  if (!logger) {
    return;
  }
  const ignoredFetcherSteps = collectIgnoredKibanaFetcherOccurrences(steps)
    .map((occurrence) => occurrence.stepName)
    .filter((name): name is string => typeof name === 'string' && name.length > 0);
  if (ignoredFetcherSteps.length === 0) {
    return;
  }
  logger.warn(
    `Workflow "${workflowName}" contains a deprecated kibana step "fetcher" setting. ${IGNORED_KIBANA_FETCHER_SETTING_MESSAGE}`,
    {
      event: { action: 'workflow-persist' },
      tags: ['kibana', 'deprecated'],
      labels: {
        ...(workflowId ? { workflow_id: workflowId } : {}),
        step_names: ignoredFetcherSteps.join(','),
      },
    }
  );
};

/** Derives a list of trigger type ids from a workflow definition. */
export const getTriggerTypesFromDefinition = (
  definition: WorkflowYaml | null | undefined
): string[] => {
  const triggers = definition?.triggers ?? [];
  return triggers
    .map((t) => (t && typeof t.type === 'string' ? t.type : null))
    .filter(<T>(v: T): v is NonNullable<T> => v != null);
};

/** True when the YAML root map includes `enabled` (before Zod defaults). */
export const workflowYamlDeclaresTopLevelEnabled = (yamlString: string): boolean => {
  const parsed = parseYamlToJSONWithoutValidation(yamlString);
  if (!parsed.success || parsed.json == null || typeof parsed.json !== 'object') {
    return false;
  }
  return Object.prototype.hasOwnProperty.call(parsed.json, 'enabled');
};

export { getRunAsModeUnavailableMessage };

export type YamlRunAsReadResult =
  | { readable: true; value: string | undefined }
  | { readable: false };

/**
 * Distinguishes unparseable YAML (`readable: false`) from parseable YAML that omits
 * `settings.run_as` (`readable: true, value: undefined`).
 */
export const readYamlRunAsState = (yamlString: string): YamlRunAsReadResult => {
  const parsed = parseYamlToJSONWithoutValidation(yamlString);
  if (!parsed.success) return { readable: false };
  if (isRecord(parsed.json) && isRecord(parsed.json.settings)) {
    const value = parsed.json.settings.run_as;
    if (typeof value === 'string') {
      return { readable: true, value };
    }
  }
  // When the YAML document has syntax errors, an omitted settings.run_as may have been
  // swallowed by the error-tolerant parser rather than intentionally removed.
  if (parsed.document.errors.length > 0) return { readable: false };
  return { readable: true, value: undefined };
};

/** Invalid drafts have no definition but their YAML still records the selected mode. */
export const readYamlRunAs = (yamlString: string): string | undefined => {
  const result = readYamlRunAsState(yamlString);
  return result.readable ? result.value : undefined;
};

/** System installs have no authenticated creator who can consent to a mode. */
export const assertRunAsModeAvailable = (
  yamlString: string,
  availableModes?: readonly RunAsMode[]
): void => {
  const mode = findRunAsMode(readYamlRunAs(yamlString) ?? '');
  if (mode && !availableModes?.includes(mode)) {
    throw new InvalidYamlSchemaError(getRunAsModeUnavailableMessage(mode));
  }
};

/**
 * Reads `name`/`description`/`tags` straight off the YAML without requiring it to pass
 * schema validation, so a workflow that fails strict validation still keeps its
 * author-given metadata instead of collapsing to the "Untitled workflow" fallback.
 */
const extractLooseMetadataFields = (
  yamlString: string
): { name?: string; description?: string; tags?: string[] } => {
  const parsed = parseYamlToJSONWithoutValidation(yamlString);
  if (!parsed.success || parsed.json == null || typeof parsed.json !== 'object') {
    return {};
  }
  const json = parsed.json as Record<string, unknown>;
  return {
    name: typeof json.name === 'string' && json.name.trim() !== '' ? json.name : undefined,
    description: typeof json.description === 'string' ? json.description : undefined,
    tags:
      Array.isArray(json.tags) && json.tags.every((tag) => typeof tag === 'string')
        ? (json.tags as string[])
        : undefined,
  };
};

/**
 * Validates YAML and builds a WorkflowProperties document ready for indexing.
 * Shared by user-created and managed workflow creation paths.
 */
export const prepareWorkflowDocumentFromYaml = async (params: {
  id?: string;
  yaml: string;
  zodSchema: z.ZodType;
  authenticatedUser: string;
  now: Date;
  spaceId: string;
  triggerDefinitions?: Array<{ id: string; eventSchema: z.ZodType }>;
  nameFallback?: string;
  logger?: Logger;
  /** Preserved across a full-document rewrite. Assigned when omitted. */
  workflowUid?: string;
  /** User saves compare destinations against the OCC revision at write time. */
  compareRunAsOnWrite?: boolean;
  /** Whether the document is a managed workflow: `managed_only` steps make other workflows invalid. */
  isManaged: boolean;
  /** Whether the secret rules check the YAML: set while secrets are enabled. */
  secretsEnabled: boolean;
}): Promise<{ id: string; workflowData: WorkflowProperties; definition?: WorkflowYaml }> => {
  const {
    id: providedId,
    yaml,
    zodSchema,
    authenticatedUser,
    now,
    spaceId,
    triggerDefinitions,
    nameFallback,
    logger,
    workflowUid,
    isManaged,
    secretsEnabled,
  } = params;

  if (!params.compareRunAsOnWrite) assertRunAsModeAvailable(yaml);

  const looseMetadata = extractLooseMetadataFields(yaml);
  let workflowToCreate: EsWorkflowCreate = {
    // Prefer the YAML-embedded name so the stored name round-trips with the YAML.
    // `nameFallback` is used only when the YAML cannot carry a `name` key (e.g. a
    // schema-invalid workflow whose root is a scalar/sequence), so callers such as
    // cloning can still name the document instead of collapsing to "Untitled workflow".
    name: looseMetadata.name ?? nameFallback ?? 'Untitled workflow',
    description: looseMetadata.description,
    enabled: false,
    tags: looseMetadata.tags ?? [],
    definition: undefined,
    valid: false,
  };

  const validation = await validateWorkflowYaml(yaml, zodSchema, {
    triggerDefinitions,
    isManaged,
    secretsEnabled,
  });
  if (validation.valid && validation.parsedWorkflow) {
    workflowToCreate = transformWorkflowYamlJsontoEsWorkflow(validation.parsedWorkflow);
  } else if (validation.parsedWorkflow) {
    workflowToCreate = transformWorkflowYamlJsontoEsWorkflow(validation.parsedWorkflow);
    workflowToCreate.valid = false;
    workflowToCreate.definition = undefined;
    workflowToCreate.enabled = false;
  }

  const id = providedId || generateWorkflowId(workflowToCreate.name);

  logIgnoredKibanaFetcherOnPersist({
    logger,
    steps: validation.parsedWorkflow?.steps,
    workflowName: workflowToCreate.name,
    workflowId: id,
  });

  const workflowData: WorkflowProperties = {
    name: workflowToCreate.name,
    description: workflowToCreate.description,
    enabled: workflowToCreate.enabled,
    tags: workflowToCreate.tags || [],
    triggerTypes: getTriggerTypesFromDefinition(workflowToCreate.definition),
    calledWorkflowIds: getCalledWorkflowIds(workflowToCreate.definition),
    calledWorkflowIdsIndexed: true,
    yaml,
    definition: workflowToCreate.definition ?? null,
    createdBy: authenticatedUser,
    lastUpdatedBy: authenticatedUser,
    spaceId,
    managed: false,
    managedBy: null,
    definitionHash: null,
    originManagedWorkflowId: null,
    lifecycle: null,
    valid: workflowToCreate.valid,
    deleted_at: null,
    workflowUid: workflowUid ?? randomUUID(),
    version: INITIAL_WORKFLOW_VERSION,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  };

  return { id, workflowData, definition: workflowToCreate.definition };
};

/**
 * Validates YAML update and returns the storage patch + validation errors.
 * Pure function — caller resolves zodSchema and triggerDefinitions before calling.
 */
export const applyYamlUpdate = async (params: {
  workflowYaml: string;
  zodSchema: z.ZodType;
  triggerDefinitions: Array<{ id: string; eventSchema: z.ZodType }>;
  logger?: Logger;
  workflowId?: string;
  /** Whether the updated workflow is managed: `managed_only` steps make other workflows invalid. */
  isManaged: boolean;
  /** Whether the secret rules check the YAML: set while secrets are enabled. */
  secretsEnabled: boolean;
}): Promise<{
  updatedDataPatch: Partial<WorkflowProperties>;
  validationErrors: string[];
  shouldUpdateScheduler: boolean;
}> => {
  const {
    workflowYaml,
    zodSchema,
    triggerDefinitions,
    logger,
    workflowId,
    isManaged,
    secretsEnabled,
  } = params;
  const validation = await validateWorkflowYaml(workflowYaml, zodSchema, {
    triggerDefinitions,
    isManaged,
    secretsEnabled,
  });
  logIgnoredKibanaFetcherOnPersist({
    logger,
    steps: validation.parsedWorkflow?.steps,
    workflowName:
      validation.parsedWorkflow?.name ??
      extractLooseMetadataFields(workflowYaml).name ??
      'Untitled workflow',
    workflowId,
  });

  if (!validation.valid || !validation.parsedWorkflow) {
    const looseMetadata = extractLooseMetadataFields(workflowYaml);
    return {
      updatedDataPatch: {
        definition: null,
        enabled: false,
        valid: false,
        triggerTypes: [],
        ...(looseMetadata.name !== undefined ? { name: looseMetadata.name } : {}),
        ...(looseMetadata.description !== undefined
          ? { description: looseMetadata.description }
          : {}),
        ...(looseMetadata.tags !== undefined ? { tags: looseMetadata.tags } : {}),
      },
      validationErrors: validation.diagnostics
        .filter((d) => d.severity === 'error')
        .map((d) => d.message),
      shouldUpdateScheduler: true,
    };
  }

  const workflowDef = transformWorkflowYamlJsontoEsWorkflow(validation.parsedWorkflow);
  return {
    updatedDataPatch: {
      definition: workflowDef.definition,
      name: workflowDef.name,
      enabled: workflowDef.enabled,
      description: workflowDef.description,
      tags: workflowDef.tags,
      triggerTypes: getTriggerTypesFromDefinition(workflowDef.definition),
      valid: true,
      yaml: workflowYaml,
    },
    validationErrors: [],
    shouldUpdateScheduler: true,
  };
};

/**
 * Gives a valid YAML update the workflow's current enabled state when the YAML doesn't set
 * `enabled` itself, so saving YAML never turns a workflow on or off by omission.
 */
export const keepEnabledUnlessDeclared = (
  workflowYaml: string,
  { updatedDataPatch, validationErrors }: Awaited<ReturnType<typeof applyYamlUpdate>>,
  enabled: boolean
): Partial<WorkflowProperties> => {
  const { definition } = updatedDataPatch;
  if (
    validationErrors.length > 0 ||
    !updatedDataPatch.valid ||
    !definition ||
    workflowYamlDeclaresTopLevelEnabled(workflowYaml)
  ) {
    return updatedDataPatch;
  }
  return { ...updatedDataPatch, enabled, definition: { ...definition, enabled } };
};

const getSecretErrors = ({
  yaml,
  secretsEnabled,
}: {
  yaml: string | undefined;
  secretsEnabled: boolean;
}): string[] => {
  if (!secretsEnabled || yaml === undefined) {
    return [];
  }
  return findSecretProblems(findSecretUses(parseDocument(yaml))).map(({ message }) => message);
};

/**
 * Builds the storage patch for field-only (non-YAML) updates.
 * Used by updateWorkflow when workflow.yaml is not provided.
 * With `secretsEnabled`, a rewritten YAML that breaks a secret rule makes the patch invalid, as a
 * YAML save would.
 */
export const applyFieldUpdates = (
  workflow: Partial<EsWorkflow>,
  existingSource: WorkflowProperties,
  { secretsEnabled }: { secretsEnabled: boolean }
): { patch: Partial<WorkflowProperties>; validationErrors: string[] } => {
  const patch: Partial<WorkflowProperties> = {};
  const validationErrors: string[] = [];
  let yamlUpdated = false;

  if (workflow.name !== undefined) {
    patch.name = workflow.name;
    yamlUpdated = true;
  }
  if (workflow.enabled !== undefined) {
    if (workflow.enabled && existingSource?.definition) {
      patch.enabled = true;
      yamlUpdated = true;
    } else if (!workflow.enabled) {
      patch.enabled = false;
      yamlUpdated = true;
    } else {
      // enable requested but workflow has no valid definition — silently ignoring
      // would leave the caller believing the flip succeeded, so surface a validation
      // error and do not touch the stored YAML.
      validationErrors.push(
        'Cannot enable a workflow without a valid definition. Provide valid YAML first.'
      );
    }
  }
  if (workflow.description !== undefined) {
    patch.description = workflow.description;
    yamlUpdated = true;
  }
  if (workflow.tags !== undefined) {
    patch.tags = workflow.tags;
    yamlUpdated = true;
  }

  if (yamlUpdated && existingSource?.yaml) {
    patch.yaml = updateWorkflowYamlFields(
      existingSource.yaml,
      workflow,
      patch.enabled ?? existingSource.enabled
    );
  }

  // Keep parsed fields current: delegation checks read tags from the definition.
  if (existingSource?.definition && (patch.enabled !== undefined || patch.tags !== undefined)) {
    patch.definition = {
      ...existingSource.definition,
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
    };
  }

  const secretErrors = getSecretErrors({ yaml: patch.yaml, secretsEnabled });
  if (secretErrors.length > 0) {
    return {
      patch: { ...patch, definition: null, enabled: false, valid: false, triggerTypes: [] },
      validationErrors: [...validationErrors, ...secretErrors],
    };
  }

  return { patch, validationErrors };
};
