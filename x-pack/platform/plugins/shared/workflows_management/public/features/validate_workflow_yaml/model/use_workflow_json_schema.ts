/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// TODO: Remove the eslint-disable comments to use the proper types.

import { useCallback, useMemo } from 'react';
import {
  getOrResolveObject,
  getWorkflowJsonSchema,
  guardStepUnionAlternativesByType,
} from '@kbn/workflows';
import type { z } from '@kbn/zod/v4';
import { getWorkflowZodSchema, getWorkflowZodSchemaLoose } from '../../../../common/schema';
import type { ConnectorTypes } from '../../../entities/connectors/model/types';
import { useAvailableConnectors } from '../../../entities/connectors/model/use_available_connectors';
import { useKibana } from '../../../hooks/use_kibana';
import { triggerSchemas } from '../../../trigger_schemas';

const WorkflowSchemaUriStrict = 'file:///workflow-schema.json';
const WorkflowSchemaUriStrictWithDynamicConnectors =
  'file:///workflow-schema-strict-with-dynamic-connectors.json';
const WorkflowSchemaUriLoose = 'file:///workflow-schema-loose.json';
const WorkflowSchemaUriLooseWithDynamicConnectors =
  'file:///workflow-schema-loose-with-dynamic-connectors.json';

interface UseWorkflowJsonSchemaOptions {
  /**
   * @deprecated use WorkflowSchemaForAutocomplete instead
   */
  loose?: boolean;
}

interface UseWorkflowJsonSchemaResult {
  jsonSchema: z.core.JSONSchema.JSONSchema | null;
  uri: string | null;
}

interface BuildWorkflowJsonSchemaParams {
  loose: boolean;
  connectorTypes: ConnectorTypes | undefined;
  serviceAccountsEnabled: boolean;
}

/** Builds the workflow JSON Schema. Expensive: converts the full workflow Zod schema. */
const buildWorkflowJsonSchema = ({
  loose,
  connectorTypes,
  serviceAccountsEnabled,
}: BuildWorkflowJsonSchemaParams): UseWorkflowJsonSchemaResult => {
  try {
    let uri = loose ? WorkflowSchemaUriLoose : WorkflowSchemaUriStrict;
    if (connectorTypes) {
      uri = loose
        ? WorkflowSchemaUriLooseWithDynamicConnectors
        : WorkflowSchemaUriStrictWithDynamicConnectors;
    }
    const registeredTriggers = triggerSchemas.getRegisteredTriggersForSchema();
    const zodSchema = loose
      ? getWorkflowZodSchemaLoose(connectorTypes ?? {})
      : getWorkflowZodSchema(
          connectorTypes ?? {},
          registeredTriggers,
          triggerSchemas.getTriggerSchemaOptions()
        ); // TODO: remove this once we move the schema generation up to detail page or some wrapper component
    const jsonSchema = getWorkflowJsonSchema(zodSchema);
    if (jsonSchema) {
      guardStepUnionAlternativesByType(jsonSchema);
    }
    if (jsonSchema && !serviceAccountsEnabled) {
      const workflowSchema = getOrResolveObject<z.core.JSONSchema.JSONSchema>(
        jsonSchema,
        jsonSchema
      );
      const settingsSchema = getOrResolveObject<z.core.JSONSchema.JSONSchema>(
        workflowSchema?.properties?.settings,
        jsonSchema
      );
      const runAsSchema = settingsSchema?.properties?.run_as;
      if (runAsSchema && typeof runAsSchema === 'object') {
        // Hide completion without invalidating a saved workflow's execution identity.
        runAsSchema.doNotSuggest = true;
      }
    }

    return {
      jsonSchema,
      uri,
    };
  } catch (error) {
    return {
      jsonSchema: null,
      uri: null,
    };
  }
};

export const useWorkflowJsonSchema = ({
  loose = false,
}: UseWorkflowJsonSchemaOptions = {}): UseWorkflowJsonSchemaResult => {
  const connectorsData = useAvailableConnectors();
  const { security, workflowsManagement } = useKibana().services;
  const runAsEnabled =
    security.serviceAccounts.isEnabled() || workflowsManagement?.runAsModesEnabled;

  // TODO: download from server instead of generating on client

  // Generate JSON schema dynamically to include all current connectors (static + dynamic)
  // Now uses lazy loading to keep large generated files out of main bundle
  return useMemo(
    () =>
      buildWorkflowJsonSchema({
        loose,
        connectorTypes: connectorsData?.connectorTypes,
        serviceAccountsEnabled: Boolean(runAsEnabled),
      }),
    [connectorsData, loose, runAsEnabled]
  );
};

/**
 * Returns a function that builds the workflow JSON Schema on demand. Use it when the schema is
 * needed only after a user action, so rendering does not pay for the conversion.
 */
export const useGetWorkflowJsonSchema = ({
  loose = false,
}: UseWorkflowJsonSchemaOptions = {}): (() => UseWorkflowJsonSchemaResult) => {
  const connectorsData = useAvailableConnectors();
  const { security, workflowsManagement } = useKibana().services;
  const runAsEnabled =
    security.serviceAccounts.isEnabled() || workflowsManagement?.runAsModesEnabled;

  return useCallback(
    () =>
      buildWorkflowJsonSchema({
        loose,
        connectorTypes: connectorsData?.connectorTypes,
        serviceAccountsEnabled: Boolean(runAsEnabled),
      }),
    [connectorsData, loose, runAsEnabled]
  );
};
