/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { lazy, useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import type { ActionType } from '@kbn/actions-types';
import type { DocLinksStart, HttpSetup, IUiSettingsClient } from '@kbn/core/public';
import type { IconType } from '@elastic/eui';
import { getConnectorSpec, isInboundOnlyConnectorSpec } from '@kbn/connector-specs';
import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import { fromConnectorSpecSchema, narrowSecretsSchemaForAuthMode } from '@kbn/connector-specs';
import type { ConnectorZodSchema } from '@kbn/connector-specs';
import { getMeta, setMeta } from '@kbn/connector-specs';
import { UseField, type FieldHook } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import { ConnectorActionSelector } from '../components/connector_action_selector';
import type {
  ConnectorActionDef,
  ConnectorSpecResponse,
  ConnectorSpecWireResponse,
} from '../apis/fetch_connector_spec';
import { transformConnectorSpecResponse } from '../apis/fetch_connector_spec';
import type { ActionConnectorFieldsProps, ActionTypeModel } from '../types/action_types';

export type { ConnectorSpecResponse } from '../apis/fetch_connector_spec';

const WORKFLOWS_CONNECTOR_FEATURE_ID = 'workflows';

export function shouldHideWorkflowsOnlyConnector(
  supportedFeatureIds: string[],
  uiSettings?: IUiSettingsClient
): boolean {
  if (
    supportedFeatureIds.length !== 1 ||
    supportedFeatureIds[0] !== WORKFLOWS_CONNECTOR_FEATURE_ID
  ) {
    return false;
  }
  return !(uiSettings?.get<boolean>('workflows:ui:enabled', true) ?? true);
}

/**
 * Fetches a connector spec from the API.
 */
export async function fetchConnectorSpec(
  http: HttpSetup,
  connectorTypeId: string,
  signal?: AbortSignal,
  specVersion?: string
): Promise<ConnectorSpecResponse> {
  const wire = await http.get<ConnectorSpecWireResponse>(
    `/internal/actions/connector_types/${encodeURIComponent(connectorTypeId)}/spec`,
    { signal, ...(specVersion !== undefined ? { query: { version: specVersion } } : {}) }
  );
  return transformConnectorSpecResponse(wire);
}

/**
 * Resolves the documentation URL for a spec-based connector.
 *
 * The connectors base always comes from the doc-links service, so links stay correct
 * if the docs structure changes:
 * - `docsUrl === ''` → the connector has no dedicated page; link to the top-level connectors page.
 * - `docsUrl` set → used as-is (e.g. a specific page or a third-party site).
 * - `docsUrl` absent → derive from the connector id (strip leading '.', convert
 *   underscores/camelCase to kebab-case, append '-action-type').
 */
function getDocsUrlFromSpec(spec: ConnectorSpecResponse, docLinks: DocLinksStart): string {
  const { docsUrl, id } = spec.metadata;
  const connectorsDocs = docLinks.links.alerting.connectors;

  if (docsUrl === '') {
    return connectorsDocs;
  }
  if (docsUrl) {
    return docsUrl;
  }
  const slug = id
    .replace(/^\./, '')
    .replace(/_/g, '-')
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .toLowerCase();
  return `${connectorsDocs}/${slug}-action-type`;
}

/**
 * Resolves the icon for a connector based on the spec metadata.
 */
function getIconFromSpec(spec: ConnectorSpecResponse): IconType {
  if (spec.metadata.icon) {
    return spec.metadata.icon;
  }

  const lazyIcon = ConnectorIconsMap.get(spec.metadata.id);
  if (lazyIcon) {
    return lazyIcon;
  }

  return 'plugs';
}

/**
 * Transforms a ConnectorSpecResponse into an ActionTypeModel.
 *
 * This creates a model that can be used by the connector form components,
 * with dynamically generated form fields from the JSON schema.
 */
export function transformSpecToActionTypeModel(
  spec: ConnectorSpecResponse,
  docLinks: DocLinksStart,
  uiSettings?: IUiSettingsClient,
  http?: HttpSetup
): ActionTypeModel {
  const registeredSpec = getConnectorSpec(spec.metadata.id);

  return {
    id: spec.metadata.id,
    actionTypeTitle: spec.metadata.displayName,
    selectMessage: spec.metadata.description,
    iconClass: getIconFromSpec(spec),
    subtype: undefined,
    isTestable: spec.isTestable,
    isExperimental: spec.metadata.isTechnicalPreview ?? false,
    ...(spec.metadata.specVersion !== undefined ? { specVersion: spec.metadata.specVersion } : {}),
    docsUrl: getDocsUrlFromSpec(spec, docLinks),
    getHideInUi: (_actionTypes: ActionType[]) =>
      shouldHideWorkflowsOnlyConnector(spec.metadata.supportedFeatureIds, uiSettings),
    actionConnectorFields: lazy(async () => {
      const [{ generateFormFields }, { EuiSpacer }, { AgentPolicyField }] = await Promise.all([
        import(/* webpackPrefetch: true */ '@kbn/response-ops-form-generator'),
        import('@elastic/eui'),
        import('../components/agent_policy_field'),
      ]);
      const parsedZodSchema = fromConnectorSpecSchema(spec.schema);
      if (!parsedZodSchema) {
        throw new Error(`Invalid connector spec schema for "${spec.metadata.id}"`);
      }
      const connectorZodSchema: ConnectorZodSchema = parsedZodSchema;
      const specActions = spec.actions ?? [];
      // The agent may only call the connector's URL, so connectors need a URL setting to run on one.
      const configProperties = (
        spec.schema as {
          properties?: {
            config?: { properties?: Record<string, { validate?: { allowedHosts?: boolean } }> };
          };
        }
      ).properties?.config?.properties;
      const canRunOnAgent =
        http !== undefined &&
        specActions.length > 0 &&
        Object.values(configProperties ?? {}).some(
          (property) => property.validate?.allowedHosts === true
        );

      // Bridges UseField's FieldHook API to ConnectorActionSelector's value/onChange props.
      const ConnectorActionSelectorField = ({
        field,
        actions,
        readOnly,
      }: {
        field: FieldHook<string[] | null>;
        actions: ConnectorActionDef[];
        readOnly?: boolean;
      }) => (
        <ConnectorActionSelector
          value={field.value ?? null}
          onChange={field.setValue}
          actions={actions}
          readOnly={readOnly}
          errorMessage={field.errors[0]?.message}
        />
      );

      // Keeps `config.selectedActions` registered (value and validation) while rendering nothing.
      const HiddenConnectorActionSelectorField = () => null;

      function SpecConnectorFormFields({
        readOnly,
        isEdit,
        authMode,
        hiddenSections,
        registerPreSubmitValidator,
      }: ActionConnectorFieldsProps) {
        const narrowedSchema = useMemo(
          () => narrowSecretsSchemaForAuthMode(connectorZodSchema, authMode),
          // connectorZodSchema is stable for the lifetime of this lazy-loaded module; it is intentionally omitted from deps.

          [authMode]
        );
        const generatedFields = generateFormFields({
          schema: narrowedSchema,
          formConfig: { disabled: readOnly, isEdit },
          metaFunctions: { getMeta, setMeta },
        });
        const configFields = (
          <>
            {generatedFields}
            {canRunOnAgent && (
              <AgentPolicyField
                http={http!}
                readOnly={readOnly}
                registerPreSubmitValidator={registerPreSubmitValidator}
              />
            )}
          </>
        );

        if (specActions.length <= 1) {
          return configFields;
        }
        const isActionsHidden = hiddenSections?.includes('actions') ?? false;
        return (
          <>
            {configFields}
            {isActionsHidden ? null : <EuiSpacer size="m" />}
            <UseField
              path="config.selectedActions"
              config={{
                defaultValue: null,
                validations: [
                  {
                    validator: ({ value }) =>
                      Array.isArray(value) && (value as string[]).length === 0
                        ? {
                            message: i18n.translate(
                              'alertsUIShared.connectorActionSelector.emptySelectionError',
                              { defaultMessage: 'Select at least one action, or enable All.' }
                            ),
                          }
                        : undefined,
                  },
                ],
              }}
              component={
                isActionsHidden ? HiddenConnectorActionSelectorField : ConnectorActionSelectorField
              }
              componentProps={{ actions: specActions, readOnly }}
            />
          </>
        );
      }
      return { default: SpecConnectorFormFields };
    }),
    actionParamsFields: lazy(async () => ({ default: () => null })),
    validateParams: async () => ({ errors: {} }),
    connectorForm: {
      serializer: createConnectorFormSerializer() as unknown as NonNullable<
        ActionTypeModel['connectorForm']
      >['serializer'],
      deserializer: createConnectorFormDeserializer() as unknown as NonNullable<
        ActionTypeModel['connectorForm']
      >['deserializer'],
      hideSettingsTitle: registeredSpec !== undefined && isInboundOnlyConnectorSpec(registeredSpec),
    },
  };
}

function createConnectorFormSerializer() {
  return (formData: Record<string, unknown>) => {
    const secrets = formData?.secrets as Record<string, unknown> | undefined;
    const config = formData?.config as Record<string, unknown> | undefined;

    const updatedConfig: Record<string, unknown> = {
      ...(config ?? {}),
      ...(secrets?.authType ? { authType: secrets.authType } : {}),
    };

    if (updatedConfig.selectedActions == null) {
      delete updatedConfig.selectedActions;
    }
    if (!updatedConfig.agentPolicyId) {
      delete updatedConfig.agentPolicyId;
    }

    return { ...formData, config: updatedConfig };
  };
}

function createConnectorFormDeserializer() {
  return (apiData: Record<string, unknown>) => {
    const config = apiData?.config as Record<string, unknown> | undefined;
    const secrets = apiData?.secrets as Record<string, unknown> | undefined;

    if (!config?.authType || secrets?.authType) {
      return apiData;
    }

    return { ...apiData, secrets: { ...(secrets ?? {}), authType: config.authType } };
  };
}
