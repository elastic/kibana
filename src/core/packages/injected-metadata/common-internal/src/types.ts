/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PluginName, DiscoveredPlugin } from '@kbn/core-base-common';
import type { ThemeVersion } from '@kbn/ui-shared-deps-npm';
import type { EnvironmentMode, PackageInfo } from '@kbn/config';
import type { CustomBranding } from '@kbn/core-custom-branding-common';
import type { DarkModeValue, ThemeName } from '@kbn/core-ui-settings-common';
import type { BrowserLoggingConfig } from '@kbn/core-logging-common-internal';

/** @internal */
export interface InjectedMetadataClusterInfo {
  cluster_uuid?: string;
  cluster_name?: string;
  cluster_version?: string;
  cluster_build_flavor?: string;
}

/** @internal */
export interface InjectedMetadataPlugin {
  id: PluginName;
  plugin: DiscoveredPlugin;
  config?: {
    [key: string]: unknown;
  };
}

/** @internal */
export interface InjectedMetadataExternalUrlPolicy {
  allow: boolean;
  host?: string;
  protocol?: string;
}

/**
 * Which step of the locale resolution chain determined the rendered locale.
 * @internal
 */
export type LocaleSource = 'profile' | 'cookie' | 'config' | 'browser' | 'default';

/**
 * Display-language values resolved at render time and surfaced to EBT as context.
 * @internal
 */
export interface InjectedMetadataDisplayLanguage {
  /** The locale Kibana rendered this page in. */
  locale: string;
  /**
   * The normalized locale the browser's Accept-Language header resolves to.
   * Absent when the browser's preference cannot be served.
   */
  browserPreferredLocale?: string;
  /** Which step of the resolution chain produced {@link locale}. */
  localeSource: LocaleSource;
  /** The deployment's configured `i18n.defaultLocale`. */
  configDefaultLocale: string;
}

/** @internal */
export interface InjectedMetadataTheme {
  darkMode: DarkModeValue;
  name: ThemeName;
  version: ThemeVersion;
  stylesheetPaths: {
    default: string[];
    dark: string[];
  };
}

/**
 * Where the static assets of the page are served from when a CDN is configured (`server.cdn.url`).
 * @internal
 */
export interface InjectedMetadataCdn {
  /** Base href of the static assets on the CDN. */
  hrefBase: string;
  /** Base href of the same static assets served by Kibana. */
  fallbackHrefBase: string;
  /** Session cookie that makes Kibana render pages with its own static assets instead of the CDN's. */
  fallbackCookie: { name: string; path: string };
  /** Whether this page loads its static assets from Kibana because the CDN failed earlier in the browser session. */
  fallbackActive: boolean;
}

/** @internal */
export interface InjectedMetadata {
  version: string;
  buildNumber: number;
  branch: string;
  basePath: string;
  serverBasePath: string;
  spaceId: string;
  publicBaseUrl?: string;
  assetsHrefBase: string;
  /** Present when the static assets are configured to be served from a CDN. */
  cdn?: InjectedMetadataCdn;
  clusterInfo: InjectedMetadataClusterInfo;
  logging: BrowserLoggingConfig;
  env: {
    mode: EnvironmentMode;
    packageInfo: PackageInfo;
    airgapped: boolean;
    isCoreRenderingInReactConcurrentMode: boolean;
    exposeNavDependencies?: boolean;
  };
  featureFlags?: {
    overrides: Record<string, unknown>;
    initialFeatureFlags: Record<string, unknown>;
  };
  anonymousStatusPage: boolean;
  i18n: InjectedMetadataDisplayLanguage & {
    /** `null` when the effective locale is English — no fetch is needed. */
    translationsUrl: string | null;
    /** Translations served by Kibana, used when `translationsUrl` fails to load from the CDN. */
    translationsFallbackUrl?: string;
    availableLocales: Array<{ id: string; label: string }>;
  };
  theme: InjectedMetadataTheme;
  csp: {
    warnLegacyBrowsers: boolean;
  };
  externalUrl: { policy: InjectedMetadataExternalUrlPolicy[] };
  apmConfig: Record<string, unknown> | null;
  edotBrowserConfig: { url: string; headers?: Record<string, string> } | null;
  uiPlugins: InjectedMetadataPlugin[];
  legacyMetadata: {
    uiSettings: {
      defaults: Record<string, any>; // unreferencing UiSettingsRuntimeEntry here
      user: Record<string, any>; // unreferencing UserProvidedValues here
    };
    globalUiSettings: {
      defaults: Record<string, any>; // unreferencing UiSettingsRuntimeEntry here
      user: Record<string, any>; // unreferencing UserProvidedValues here
    };
  };
  customBranding: Pick<CustomBranding, 'logo' | 'customizedLogo' | 'pageTitle'>;
  userStorage: {
    available: boolean;
    values: Record<string, unknown>;
  };
}
