/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { CoreStart } from '@kbn/core/public';
import {
  GENERAL_CASES_OWNER,
  OBSERVABILITY_OWNER,
  SECURITY_SOLUTION_OWNER,
} from '@kbn/cases-plugin/common';
import type {
  FlyoutGroupedAttachmentsRegistry,
  RenderAssignees,
  RenderStatus,
} from '@kbn/agentic-investigations-common';
import { EscalationModalBoundary } from '../shared/escalation_modal/escalation_modal_boundary';
import type {
  TemplateDefinition,
  TemplateRegistrationContext,
  TemplateServices,
  TemplateStartDependencies,
} from './types';

export interface RegisterTemplateOptions {
  core: CoreStart;
  startDeps: TemplateStartDependencies;
  /** `xpack.agenticInvestigations.escalations.enabled`. */
  escalationsEnabled: boolean;
  groupedAttachments: FlyoutGroupedAttachmentsRegistry;
  /** Read at render time: a solution registers the opener from its own start, after this plugin's. */
  getImpactEntityOpener: TemplateRegistrationContext['getImpactEntityOpener'];
  getOverviewCallout?: TemplateRegistrationContext['getOverviewCallout'];
  templates: readonly TemplateDefinition[];
}

/**
 * Registers the conversation details flyout UI of the given conversation templates. Write actions
 * are gated at render time on the agentic investigations UI capabilities or, without them, on the
 * API privileges the privileges probe reports (see `PrivilegeGate`).
 */
export const registerTemplate = ({
  core,
  startDeps,
  escalationsEnabled,
  groupedAttachments,
  getImpactEntityOpener,
  getOverviewCallout,
  templates,
}: RegisterTemplateOptions): void => {
  const services: TemplateServices = { ...core, ...startDeps };

  // Every connected render prop mounts inside the Agent Builder flyout's own React root, so it
  // needs KibanaContextProvider + QueryClientProvider. Each factory call creates an independent
  // QueryClient so caches don't bleed across flyouts. Wrapped lazily so these heavy deps land in
  // async chunks rather than the page load bundle.
  const makeLazyWithProviders = <P extends object>(
    getComponent: () => Promise<React.ComponentType<P>>
  ): React.LazyExoticComponent<React.ComponentType<P>> =>
    React.lazy(async () => {
      const [{ KibanaContextProvider }, { QueryClient, QueryClientProvider }, Component] =
        await Promise.all([
          import('@kbn/kibana-react-plugin/public'),
          import('@kbn/react-query'),
          getComponent(),
        ]);

      const queryClient = new QueryClient();

      const Wrapped: React.FC<P> = (props) =>
        React.createElement(
          KibanaContextProvider,
          { services },
          React.createElement(
            QueryClientProvider,
            { client: queryClient },
            React.createElement(Component, props)
          )
        );

      return { default: Wrapped };
    });

  const loadFlyoutProvider: TemplateRegistrationContext['loadFlyoutProvider'] = async ({
    getQueryClient,
  } = {}) => {
    const [{ KibanaContextProvider }, { QueryClient, QueryClientProvider }, sharedQueryClient] =
      await Promise.all([
        import('@kbn/kibana-react-plugin/public'),
        import('@kbn/react-query'),
        getQueryClient?.(),
      ]);
    const queryClient = sharedQueryClient ?? new QueryClient();
    const CasesContextComponent = startDeps.cases?.ui.getCasesContext();
    const casesOwnerAndPermissions = startDeps.cases
      ? (() => {
          const securityPermissions = startDeps.cases.helpers.canUseCases([
            SECURITY_SOLUTION_OWNER,
          ]);
          const hasSecurityCases =
            securityPermissions.all ||
            securityPermissions.read ||
            securityPermissions.create ||
            securityPermissions.createComment;
          if (hasSecurityCases) {
            return {
              owner: [SECURITY_SOLUTION_OWNER],
              permissions: securityPermissions,
            };
          }
          const allOwners = [SECURITY_SOLUTION_OWNER, OBSERVABILITY_OWNER, GENERAL_CASES_OWNER];
          return {
            owner: allOwners,
            permissions: startDeps.cases.helpers.canUseCases(allOwners),
          };
        })()
      : undefined;

    const FlyoutProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
      // Wrap `CasesContextComponent` outside the investigations `QueryClientProvider` so
      // `CasesProvider`'s internal `casesQueryClient` doesn't shadow `queryClient`.
      const queryTree = React.createElement(QueryClientProvider, { client: queryClient }, children);
      const inner =
        CasesContextComponent && casesOwnerAndPermissions
          ? React.createElement(
              CasesContextComponent,
              {
                owner: casesOwnerAndPermissions.owner,
                permissions: casesOwnerAndPermissions.permissions,
              },
              queryTree
            )
          : queryTree;
      return React.createElement(KibanaContextProvider, { services }, inner);
    };
    return FlyoutProvider;
  };

  const LazyConnectedAssignees = makeLazyWithProviders(async () => {
    const { ConnectedAssignees } =
      await import('../shared/connected_assignees/connected_assignees');
    return ConnectedAssignees as React.ComponentType<
      React.ComponentProps<typeof ConnectedAssignees>
    >;
  });

  const LazyConnectedStatusToggle = makeLazyWithProviders(async () => {
    const { ConnectedStatusToggle } =
      await import('../shared/connected_status/connected_status_toggle');
    return ConnectedStatusToggle as React.ComponentType<
      React.ComponentProps<typeof ConnectedStatusToggle>
    >;
  });

  const renderAssignees: RenderAssignees = (props) =>
    React.createElement(
      EscalationModalBoundary,
      { inline: true },
      React.createElement(LazyConnectedAssignees, props)
    );

  const renderStatus: RenderStatus = (props) =>
    React.createElement(
      EscalationModalBoundary,
      { inline: true },
      React.createElement(LazyConnectedStatusToggle, props)
    );

  const context: Omit<TemplateRegistrationContext, 'templateId'> = {
    core,
    startDeps,
    services,
    escalationsEnabled,
    makeLazyWithProviders,
    loadFlyoutProvider,
    groupedAttachments,
    renderAssignees,
    renderStatus,
    getImpactEntityOpener,
    getOverviewCallout,
  };

  for (const { templateId, register } of templates) {
    register({ ...context, templateId });
  }
};
