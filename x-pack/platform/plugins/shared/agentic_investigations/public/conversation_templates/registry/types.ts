/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type React from 'react';
import type { CoreStart } from '@kbn/core/public';
import type { QueryClient } from '@kbn/react-query';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type {
  FlyoutGroupedAttachmentsRegistry,
  RenderAssignees,
  RenderStatus,
} from '@kbn/agentic-investigations-common';
import type { SubjectServices } from '../../subjects/attachments/subject_services';
import type {
  AgenticInvestigationsPublicStartDependencies,
  ImpactEntityOpener,
  InvestigationOverviewCallout,
} from '../../types';

export type TemplateStartDependencies = AgenticInvestigationsPublicStartDependencies & {
  agentBuilder: AgentBuilderPluginStart;
  /** The flyout registered for an alert source; the subject rows in a template read it too. */
  getAlertFlyout?: SubjectServices['getAlertFlyout'];
};

/** What the connected render props read through `useKibana`. */
export type TemplateServices = CoreStart & TemplateStartDependencies;

/**
 * Lazily wraps a connected component in `KibanaContextProvider` and its own `QueryClientProvider`,
 * which it needs inside the Agent Builder flyout's own React root.
 */
export type MakeLazyWithProviders = <P extends object>(
  getComponent: () => Promise<React.ComponentType<P>>
) => React.LazyExoticComponent<React.ComponentType<P>>;

/**
 * Loads a provider with `KibanaContextProvider` and a `QueryClientProvider`, for hooks a template
 * adds to its conversation details flyout through `loadDetailsFlyoutContext`. The query client is
 * its own unless `getQueryClient` supplies one to share.
 */
export type LoadFlyoutProvider = (options?: {
  getQueryClient?: () => Promise<QueryClient>;
}) => Promise<React.ComponentType<{ children: React.ReactNode }>>;

/** What a template's `register` receives; the shared render props are created once for all templates. */
export interface TemplateRegistrationContext {
  templateId: string;
  core: CoreStart;
  startDeps: TemplateStartDependencies;
  services: TemplateServices;
  /** When false, no template offers escalation actions. */
  escalationsEnabled: boolean;
  makeLazyWithProviders: MakeLazyWithProviders;
  loadFlyoutProvider: LoadFlyoutProvider;
  groupedAttachments: FlyoutGroupedAttachmentsRegistry;
  renderAssignees: RenderAssignees;
  renderStatus: RenderStatus;
  /** Read at render time: a solution registers the opener from its own start, after this plugin's. */
  getImpactEntityOpener: () => ImpactEntityOpener | undefined;
  getOverviewCallout?: (agentId: string) => InvestigationOverviewCallout | undefined;
  /** Whether a solution gave this agent's investigations the flyout's Actions menu. */
  hasFlyoutActions?: (agentId: string) => boolean;
}

/** A conversation template whose details flyout UI this plugin registers with Agent Builder. */
export interface TemplateDefinition {
  templateId: string;
  register: (context: TemplateRegistrationContext) => void;
}
