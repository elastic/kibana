/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { filterActionsBySelection } from '@kbn/connector-specs';
import type { SelectedActions } from '@kbn/connector-specs';
import type {
  ConnectorSpecActionDetail,
  ConnectorSpecActionSummary,
  ConnectorSpecDetail,
  ConnectorSpecSummary,
} from '@kbn/actions-plugin/common';

/** Spec-derived fields Agent Builder reads, taken from what the actions plugin serves. */
export type ConnectorSpecInfo = Pick<
  ConnectorSpecSummary,
  | 'id'
  | 'displayName'
  | 'description'
  | 'icon'
  | 'isTechnicalPreview'
  | 'authTypeIds'
  | 'isEarsExperimental'
  | 'actions'
>;

export type ConnectorSpecDetailInfo = Pick<
  ConnectorSpecDetail,
  | 'id'
  | 'displayName'
  | 'description'
  | 'icon'
  | 'isTechnicalPreview'
  | 'authTypeIds'
  | 'isEarsExperimental'
  | 'skill'
  | 'actions'
>;

/** Read-only access to connector spec summaries; needs no per-request state. */
export interface ConnectorSpecSummaryProvider {
  /** Summary of a connector type, or undefined when the type has no spec. */
  getSpec(connectorTypeId: string): ConnectorSpecInfo | undefined;
  /** Summaries of every spec-backed connector type. */
  listSpecs(): ConnectorSpecInfo[];
}

export interface GetSpecDetailOptions {
  /** Spec version a connector is pinned to; the latest default is used when omitted. */
  specVersion?: string;
}

export interface ConnectorSpecProvider extends ConnectorSpecSummaryProvider {
  /** Summary plus skill text and per-action input schemas, or undefined when there is no spec. */
  getSpecDetail(
    connectorTypeId: string,
    options?: GetSpecDetailOptions
  ): Promise<ConnectorSpecDetailInfo | undefined>;
}

/** The slice of the actions plugin start contract that serves summaries without a request. */
export interface SpecActionsStart {
  listTypes(): Array<{ id: string; specSummary?: ConnectorSpecInfo }>;
}

/** The slice of `ActionsClient` that serves each action's input schema and the skill text. */
export interface SpecActionsClient {
  getConnectorSpec(options: { id: string; specVersion?: string }): Promise<{
    metadata?: {
      displayName?: string;
      description?: string;
      icon?: string;
      isTechnicalPreview?: boolean;
    };
    authTypeIds?: string[];
    isEarsExperimental?: boolean;
    skill?: string;
    actions: ConnectorSpecActionDetail[];
  }>;
}

/** Summary provider backed by the actions plugin; needs no request, so crawls can use it. */
const createActionsStartConnectorSpecSummaryProvider = (
  actionsStart: SpecActionsStart
): ConnectorSpecSummaryProvider => {
  // One listing per provider, however many lookups follow.
  let summaries: Map<string, ConnectorSpecInfo> | undefined;
  const load = () =>
    (summaries ??= new Map(
      actionsStart
        .listTypes()
        .flatMap(({ id, specSummary }) => (specSummary ? [[id, specSummary] as const] : []))
    ));

  return {
    getSpec: (connectorTypeId) => load().get(connectorTypeId),
    listSpecs: () => [...load().values()],
  };
};

/** Provider backed by the actions plugin, so catalog types resolve like in-tree ones. */
export const createActionsConnectorSpecProvider = ({
  actionsStart,
  actionsClient,
}: {
  actionsStart: SpecActionsStart;
  actionsClient: SpecActionsClient;
}): ConnectorSpecProvider => {
  const summaryProvider = createActionsStartConnectorSpecSummaryProvider(actionsStart);
  return {
    ...summaryProvider,
    getSpecDetail: async (connectorTypeId, options) => {
      const summary = summaryProvider.getSpec(connectorTypeId);
      if (!summary) return undefined;

      // The served actions already carry every field and their input schema, so none are paired.
      const { metadata, authTypeIds, isEarsExperimental, skill, actions } =
        await actionsClient.getConnectorSpec({
          id: connectorTypeId,
          // An empty version means unpinned, as everywhere else a pin is read.
          ...(options?.specVersion ? { specVersion: options.specVersion } : {}),
        });
      // The pinned version's fields win; the default summary fills in what the version omits.
      const icon = metadata?.icon ?? summary.icon;
      return {
        id: summary.id,
        displayName: metadata?.displayName ?? summary.displayName,
        description: metadata?.description ?? summary.description,
        ...(icon !== undefined ? { icon } : {}),
        isTechnicalPreview: metadata?.isTechnicalPreview ?? summary.isTechnicalPreview,
        authTypeIds: authTypeIds ?? summary.authTypeIds,
        isEarsExperimental: isEarsExperimental ?? summary.isEarsExperimental,
        ...(skill !== undefined ? { skill } : {}),
        actions,
      };
    },
  };
};

/**
 * Where Agent Builder reads connector specs from: the actions plugin. Without an
 * `actionsClient` (no request) it returns the summary-only provider.
 */
export function createConnectorSpecProvider(options: {
  actionsStart: SpecActionsStart;
  actionsClient: SpecActionsClient;
}): ConnectorSpecProvider;
export function createConnectorSpecProvider(options: {
  actionsStart: SpecActionsStart;
}): ConnectorSpecSummaryProvider;
export function createConnectorSpecProvider({
  actionsStart,
  actionsClient,
}: {
  actionsStart: SpecActionsStart;
  actionsClient?: SpecActionsClient;
}): ConnectorSpecProvider | ConnectorSpecSummaryProvider {
  return actionsClient
    ? createActionsConnectorSpecProvider({ actionsStart, actionsClient })
    : createActionsStartConnectorSpecSummaryProvider(actionsStart);
}

/**
 * Actions an agent can call (`isTool`), narrowed to the instance's `selectedActions` when set.
 * Pass `requireDescription` to drop actions without a description.
 */
export const filterSpecActionsBySelection = <T extends ConnectorSpecActionSummary>(
  actions: T[],
  selectedActions: SelectedActions,
  options?: { requireDescription?: boolean }
): T[] =>
  filterActionsBySelection(
    Object.fromEntries(actions.map((action) => [action.name, action])),
    selectedActions,
    options
  ).map(([, action]) => action);
