/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Document, LineCounter } from 'yaml';
import type { monaco } from '@kbn/code-editor';
import type { ESQLCallbacks } from '@kbn/esql-types';
import type { ConnectorTypeInfo, WorkflowYaml } from '@kbn/workflows';
import type { WorkflowGraph } from '@kbn/workflows/graph';
import type { WorkflowContextRegistry, YamlValidationResult } from '@kbn/workflows-yaml';
import type { z } from '@kbn/zod/v4';
import { collectAllConnectorIds } from './collect_all_connector_ids';
import { collectAllStepPropertyItems } from './collect_all_step_property_items';
import { runWorkflowYamlValidations } from './run_workflow_yaml_validations';
import { validateConnectorIds } from './validate_connector_ids';
import { validateGraphBuild } from './validate_graph_build';
import { validateSchemaRefinements } from './validate_schema_refinements';
import { validateSecrets } from './validate_secrets';
import { validateStepExposure } from './validate_step_exposure';
import { validateStepProperties } from './validate_step_properties';
import { validateUnavailableConnectorActions } from './validate_unavailable_connector_actions';
import { validateWorkflowExecutionIdentity } from './validate_workflow_execution_identity';
import { validateWorkflowInputs } from './validate_workflow_inputs';
import type { ServiceAccountLookup } from '../../../../common/lib/validate_service_account_reference';
import { validateServiceAccountReference } from '../../../../common/lib/validate_service_account_reference';
import type { EditorSecrets } from '../../../entities/secrets';
import type { WorkflowsResponse } from '../../../entities/workflows/model/types';
import type { GraphBuildErrorInfo } from '../../../entities/workflows/store/workflow_detail/types';
import type { WorkflowLookup } from '../../../entities/workflows/store/workflow_detail/utils/build_workflow_lookup';
import type { GetStepPropertyHandler } from '../../../widgets/workflow_yaml_editor/lib/autocomplete/suggestions/step_property/get_step_property_suggestions';
import { validateEsqlSteps } from '../../../widgets/workflow_yaml_editor/lib/esql_validation/validate_esql_steps';

export type ConnectorTypesValidationState =
  | { status: 'loading' }
  | { status: 'ready'; value: Record<string, ConnectorTypeInfo> }
  | { status: 'failed'; error: string };

export interface WorkflowYamlValidationContext {
  registry: WorkflowContextRegistry;
  workflowZodSchema: z.ZodType;
  connectorTypes: ConnectorTypesValidationState;
  connectorsManagementUrl: string;
  modelSettingsUrl?: string;
  workflows: WorkflowsResponse | null;
  getPropertyHandler: GetStepPropertyHandler;
  esqlCallbacks: ESQLCallbacks;
  signal?: AbortSignal;
  isManaged: boolean;
  runAsModesEnabled?: boolean;
  /** Omitted where no service account directory is available; the `run_as` check then skips. */
  lookupServiceAccount?: ServiceAccountLookup;
  /** Omitted while secrets are disabled: secrets are then not checked, like any unknown variable. */
  secrets?: EditorSecrets;
}

export interface CollectFullWorkflowYamlValidationResultsParams {
  yamlString: string;
  model: monaco.editor.ITextModel;
  yamlDocument: Document;
  lineCounter: LineCounter;
  workflowLookup?: WorkflowLookup;
  workflowGraph?: WorkflowGraph;
  workflowDefinition?: WorkflowYaml;
  graphBuildError?: GraphBuildErrorInfo;
  context: WorkflowYamlValidationContext;
}

/**
 * Shared custom validation pipeline for the live workflow editor and change-history preview.
 */
export async function collectFullWorkflowYamlValidationResults({
  yamlString,
  model,
  yamlDocument,
  lineCounter,
  workflowLookup,
  workflowGraph,
  workflowDefinition,
  graphBuildError,
  context,
}: CollectFullWorkflowYamlValidationResultsParams): Promise<YamlValidationResult[]> {
  const {
    registry,
    connectorTypes,
    connectorsManagementUrl,
    modelSettingsUrl,
    workflows,
    getPropertyHandler,
    esqlCallbacks,
    signal,
  } = context;

  const connectorIdItems = collectAllConnectorIds(yamlDocument, lineCounter);
  const stepPropertyItems =
    workflowLookup && lineCounter
      ? collectAllStepPropertyItems(workflowLookup, lineCounter, getPropertyHandler)
      : [];

  const results: YamlValidationResult[] = runWorkflowYamlValidations({
    registry,
    yamlString,
    model,
    yamlDocument,
    lineCounter,
    workflowLookup,
    workflowGraph,
    workflowDefinition,
    secretsEnabled: context.secrets !== undefined,
  });

  if (context.secrets) {
    results.push(
      ...validateSecrets({ yamlString, yamlDocument, lineCounter, secrets: context.secrets })
    );
  }

  const asyncValidations: Array<Promise<YamlValidationResult[]>> = [];

  if (connectorTypes.status === 'ready') {
    results.push(
      ...validateConnectorIds(
        connectorIdItems,
        connectorTypes.value,
        connectorsManagementUrl,
        modelSettingsUrl
      )
    );
  }
  results.push(
    ...validateGraphBuild(graphBuildError, workflowLookup, lineCounter),
    ...validateSchemaRefinements(yamlString, lineCounter, context.workflowZodSchema)
  );

  asyncValidations.push(
    validateServiceAccountReference(
      yamlDocument,
      lineCounter,
      context.lookupServiceAccount,
      context.runAsModesEnabled ? ['owner', 'initiator'] : []
    )
  );

  if (stepPropertyItems.length > 0) {
    asyncValidations.push(validateStepProperties(stepPropertyItems));
  }

  if (workflowLookup && lineCounter) {
    if (connectorTypes.status === 'ready') {
      results.push(
        ...validateUnavailableConnectorActions(workflowLookup, connectorTypes.value, lineCounter)
      );
    }
    results.push(
      ...validateWorkflowExecutionIdentity(workflowLookup, lineCounter, context.isManaged),
      ...validateStepExposure(workflowLookup, lineCounter, context.isManaged)
    );
    results.push(...validateWorkflowInputs(workflowLookup, workflows, lineCounter));

    const esqlSignal = signal ?? new AbortController().signal;
    asyncValidations.push(
      collectEsqlValidationResults(workflowLookup, lineCounter, model, esqlCallbacks, esqlSignal)
    );
  }

  const asyncValidationResults = await Promise.all(asyncValidations);
  results.push(...asyncValidationResults.flat());

  return results;
}

async function collectEsqlValidationResults(
  workflowLookup: WorkflowLookup,
  lineCounter: LineCounter,
  model: monaco.editor.ITextModel,
  esqlCallbacks: ESQLCallbacks,
  signal: AbortSignal
): Promise<YamlValidationResult[]> {
  try {
    return await validateEsqlSteps(workflowLookup, lineCounter, model, esqlCallbacks, signal);
  } catch (error) {
    if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      return [];
    }

    // Degrade to no ES|QL markers on unexpected failures so structural/custom validators
    // still publish. Matches pre-SSOT `validateEsqlSteps(...).catch(() => [])` in the editor.
    return [];
  }
}
