/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import type { Observable } from 'rxjs';
import type { IconType } from '@elastic/eui';
import type { ChromeBreadcrumb, CoreStart } from '@kbn/core/public';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-plugin/public';
import type { CloudStart } from '@kbn/cloud-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import type { FileUploadPluginStart } from '@kbn/file-upload-plugin/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { KibanaPageTemplateProps } from '@kbn/shared-ux-page-kibana-template';
import type { UiActionsStart } from '@kbn/ui-actions-plugin/public';

export interface ElasticsearchHomeStartDependencies {
  agentBuilder?: AgentBuilderPluginStart;
  data: DataPublicPluginStart;
  fieldFormats: FieldFormatsStart;
  fileUpload: FileUploadPluginStart;
  share: SharePluginStart;
  uiActions: UiActionsStart;
  cloud?: CloudStart;
}

export type ElasticsearchHomeServices = CoreStart & ElasticsearchHomeStartDependencies;

export interface HomeAddDataLink {
  key: string;
  iconType: IconType;
  label: string;
  onClick: () => void;
  testSubj?: string;
  /** Complete `data-telemetry-id` value. Host-supplied links are not prefixed for the host. */
  telemetryId: string;
}

export interface HomeBannerConfig {
  title: string;
  description: string;
  buttonLabel: string;
  onGetStarted: () => void;
}

export interface HomeDocsLink {
  href: string;
  label: string;
}

/** Fully-resolved config: optional host props replaced by the generic Elasticsearch defaults. */
export type ResolvedHomeConfig = ElasticsearchHomePageProps &
  Required<Pick<ElasticsearchHomePageProps, 'docsLink' | 'ideSetup'>>;

export interface HomeIdeSetup {
  /** Shown in the "View prompt" modal and copied to the clipboard. */
  prompt: string;
  /** First message sent when the user opens the Elastic Agent chat. */
  agentInitialMessage: string;
  /** Session tag for that chat, so each host's conversations stay distinguishable. */
  agentSessionTag: string;
}

export interface ElasticsearchHomePageProps {
  /**
   * Prefixes the `data-telemetry-id` of every element this page owns, so each host keeps its own
   * telemetry namespace, e.g. `serverlessVectordb-home`.
   */
  telemetryPrefix: string;
  /**
   * Prefixes the localStorage keys backing banner and new-index dismissal, so hosts do not share
   * dismissal state, e.g. `vectordb.home`.
   */
  storageKeyPrefix: string;
  /** Defaults to the Elasticsearch search docs. */
  docsLink?: HomeDocsLink;
  /** Defaults to a product-neutral Elasticsearch prompt. */
  ideSetup?: HomeIdeSetup;
  banner?: HomeBannerConfig;
  /**
   * Shown in an info icon next to the Data card's title, e.g. to explain that the stats include
   * data streams. Omit it to show no icon.
   */
  dataCardTooltip?: string;
  /** The "Add data" entries, in display order. */
  addDataLinks: HomeAddDataLink[];
  /** The host's classic-navigation side nav, for hosts rendered under the classic chrome style. */
  solutionNav?: KibanaPageTemplateProps['solutionNav'];
}

export interface ElasticsearchHomeAppProps extends ElasticsearchHomePageProps {
  /**
   * Receives the breadcrumbs for the current route, below the host's app root, so the host can
   * prepend its own root, e.g. `searchNavigation.breadcrumbs.setSearchBreadCrumbs`.
   */
  setBreadcrumbs?: (breadcrumbs: ChromeBreadcrumb[]) => void;
}

export interface ElasticsearchHomePublicStart {
  HomePage: FC<ElasticsearchHomePageProps>;
  /**
   * The home page and its onboarding wizards, routed under the host's app root. Render it inside the
   * host's `Router`.
   */
  HomeApp: FC<ElasticsearchHomeAppProps>;
  /**
   * Emits whether integrated onboarding is enabled, following flag changes. For code outside React,
   * such as an `AppUpdater`.
   */
  getIntegratedOnboardingEnabled$: () => Observable<boolean>;
  /** React hook returning whether integrated onboarding is enabled. */
  useIntegratedOnboardingEnabled: () => boolean;
}
