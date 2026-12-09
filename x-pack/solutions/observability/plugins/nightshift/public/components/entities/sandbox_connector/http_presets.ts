/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import type { SandboxConnector } from '@kbn/nightshift-investigations-plugin/common';
import type { ConnectorTypeGroup } from '../../../data/sandbox_connectors/use_connectors_by_type';

export const HTTP_CONNECTOR_TYPE_ID = '.http';

/**
 * A service reached through the generic HTTP connector with everything but the credential fixed.
 * The PagerDuty and Rootly importers and the sandbox connector docs find these connectors as HTTP
 * connectors whose name says the service, so the preset keeps the service in the default name and
 * counts connectors the same way.
 */
export interface HttpPreset {
  /** Stands in for a connector type id in lists, test subjects and EBT details. */
  id: string;
  name: string;
  description: string;
  icon: IconType;
  url: string;
  headers: Record<string, string>;
  /** The full Authorization header value for a key. */
  authorization: (apiKey: string) => string;
  keyLabel: string;
  keyHelpText: string;
  keyHelpUrl: string;
  keyHelpLinkLabel: string;
  matches: RegExp;
  /** The ownership import that reads the service through the preset's connector. */
  importer?: ImportSource;
  /**
   * The service's own connector type. When it is offered (sandbox-capable), its card and row are
   * used instead and the preset is hidden: the preset is only a fallback.
   */
  nativeTypeId: string;
}

export type ImportSource = 'pagerduty' | 'rootly' | 'github';

/** The ownership import each service's own connector type can run. */
export const NATIVE_IMPORT_SOURCES: Readonly<Record<string, ImportSource>> = {
  '.pagerduty_mcp': 'pagerduty',
  '.rootly': 'rootly',
  '.github': 'github',
};

/** The import a group's connectors can run, if any: a native type's, or a preset's. */
export const getImportSource = (group: ConnectorTypeGroup): ImportSource | undefined =>
  group.preset?.importer ?? NATIVE_IMPORT_SOURCES[group.actionType.id];

export const HTTP_PRESETS: readonly HttpPreset[] = [
  {
    id: 'nightshift-http-pagerduty',
    name: 'PagerDuty',
    description: i18n.translate('xpack.nightshift.httpPresets.pagerduty.description', {
      defaultMessage:
        'Find who is on call for a service and which team owns it, and import teams and services.',
    }),
    icon: ConnectorIconsMap.get('.pagerduty_mcp') ?? 'plugs',
    // The investigation agent's PagerDuty guide calls this host, so the EU region is not offered.
    url: 'https://api.pagerduty.com',
    headers: {
      Accept: 'application/vnd.pagerduty+json;version=2',
      'Content-Type': 'application/json',
    },
    authorization: (apiKey) => `Token token=${apiKey}`,
    keyLabel: i18n.translate('xpack.nightshift.httpPresets.pagerduty.keyLabel', {
      defaultMessage: 'API key',
    }),
    keyHelpText: i18n.translate('xpack.nightshift.httpPresets.pagerduty.keyHelpText', {
      defaultMessage:
        'Create a user or account API key in PagerDuty under Integrations, API Access Keys. A read-only key is enough.',
    }),
    keyHelpUrl: 'https://support.pagerduty.com/main/docs/api-access-keys',
    keyHelpLinkLabel: i18n.translate('xpack.nightshift.httpPresets.pagerduty.keyHelpLink', {
      defaultMessage: 'How to create a PagerDuty API key',
    }),
    matches: /pagerduty/i,
    importer: 'pagerduty',
    nativeTypeId: '.pagerduty_mcp',
  },
  {
    id: 'nightshift-http-rootly',
    name: 'Rootly',
    description: i18n.translate('xpack.nightshift.httpPresets.rootly.description', {
      defaultMessage:
        'Read past incidents, retrospectives, teams and services, and import teams and services.',
    }),
    icon: ConnectorIconsMap.get('.rootly') ?? 'plugs',
    // The Rootly importer and the agent's Rootly guide expect the base URL to include /v1.
    url: 'https://api.rootly.com/v1',
    headers: {
      Accept: 'application/vnd.api+json',
      'Content-Type': 'application/vnd.api+json',
    },
    authorization: (apiKey) => `Bearer ${apiKey}`,
    keyLabel: i18n.translate('xpack.nightshift.httpPresets.rootly.keyLabel', {
      defaultMessage: 'API key',
    }),
    keyHelpText: i18n.translate('xpack.nightshift.httpPresets.rootly.keyHelpText', {
      defaultMessage: 'Create an API key in Rootly under Organization Settings, API Keys.',
    }),
    keyHelpUrl: 'https://docs.rootly.com/api-reference/overview',
    keyHelpLinkLabel: i18n.translate('xpack.nightshift.httpPresets.rootly.keyHelpLink', {
      defaultMessage: 'Rootly API documentation',
    }),
    matches: /rootly/i,
    importer: 'rootly',
    nativeTypeId: '.rootly',
  },
];

export interface HttpPresetConnectorBody {
  name: string;
  connector_type_id: typeof HTTP_CONNECTOR_TYPE_ID;
  config: {
    url: string;
    headers: Record<string, string>;
    hasAuth: false;
    authType: null;
  };
  secrets: { secretHeaders: { Authorization: string } };
}

/**
 * The create connector request for a preset. The key only goes in `secrets.secretHeaders`, which
 * the actions plugin encrypts and the sandbox injects for the preset's host; config stays
 * key-free.
 */
export const buildHttpPresetConnector = (
  preset: HttpPreset,
  { name, apiKey }: { name: string; apiKey: string }
): HttpPresetConnectorBody => ({
  name: name.trim(),
  connector_type_id: HTTP_CONNECTOR_TYPE_ID,
  config: { url: preset.url, headers: { ...preset.headers }, hasAuth: false, authType: null },
  secrets: { secretHeaders: { Authorization: preset.authorization(apiKey.trim()) } },
});

export const getHttpPreset = (id: string): HttpPreset | undefined =>
  HTTP_PRESETS.find((preset) => preset.id === id);

export const presetOf = (connector: SandboxConnector): HttpPreset | undefined =>
  connector.connector_type_id === HTTP_CONNECTOR_TYPE_ID
    ? HTTP_PRESETS.find(({ matches }) => matches.test(connector.name) || matches.test(connector.id))
    : undefined;

/**
 * Adds a group per preset, built from the HTTP group: its connectors whose name says the service
 * move to the preset's group, the way the importers pick them. Without the HTTP type (not
 * sandbox-capable, or not licensed) there are no presets either, and a preset whose service's own
 * connector type is offered is left out: that type's own card is used.
 */
export const withHttpPresets = (
  groups: ConnectorTypeGroup[],
  assignedIds: readonly string[]
): ConnectorTypeGroup[] => {
  const http = groups.find(({ actionType }) => actionType.id === HTTP_CONNECTOR_TYPE_ID);
  if (!http) return groups;
  const countAssigned = (connectors: SandboxConnector[]) =>
    connectors.filter(({ id }) => assignedIds.includes(id)).length;
  const offered = new Set(groups.map(({ actionType }) => actionType.id));
  const presets = HTTP_PRESETS.filter(({ nativeTypeId }) => !offered.has(nativeTypeId));
  if (presets.length === 0) return groups;
  const presetOfShown = (connector: SandboxConnector) => {
    const preset = presetOf(connector);
    return preset && presets.includes(preset) ? preset : undefined;
  };
  const plain = http.connectors.filter((connector) => presetOfShown(connector) === undefined);
  const presetGroups = presets.map((preset): ConnectorTypeGroup => {
    const connectors = http.connectors.filter((connector) => presetOf(connector) === preset);
    return {
      actionType: {
        ...http.actionType,
        id: preset.id,
        name: preset.name,
        description: preset.description,
      },
      connectors,
      assignedCount: countAssigned(connectors),
      preset,
    };
  });
  return [
    ...groups.map((group) =>
      group === http ? { ...http, connectors: plain, assignedCount: countAssigned(plain) } : group
    ),
    ...presetGroups,
  ];
};
