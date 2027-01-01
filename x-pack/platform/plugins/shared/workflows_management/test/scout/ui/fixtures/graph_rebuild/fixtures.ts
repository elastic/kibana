/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import type { KnownGap } from './expect_rebuild';

/** A connector the fixture's steps use. The runner creates it, and puts its id where the workflow has `placeholder`. */
export interface FixtureConnector {
  readonly placeholder: string;
  readonly name: string;
  /** The action type, for example `.slack`. */
  readonly connectorTypeId: string;
  readonly config?: Record<string, string>;
  readonly secrets: Record<string, string>;
}

export interface GraphRebuildFixture {
  /** The workflow to rebuild, in `workflows/`. */
  readonly file: string;
  /** Problems the graph builder is known to have with this workflow; see README.md. */
  readonly knownGaps: readonly KnownGap[];
  /** The test's timeout; rebuilding goes through the UI one control at a time. */
  readonly timeoutMs: number;
  /** Connectors created before the rebuild and deleted after it. */
  readonly connectors?: readonly FixtureConnector[];
  /** The most the page's JS heap may hold, in MB, after the rebuild and a forced GC. */
  readonly heapBudgetMb?: number;
}

const FIVE_MINUTES = 5 * 60_000;

const defineFixtures = <Key extends string>(
  fixtures: Record<Key, GraphRebuildFixture>
): Record<Key, GraphRebuildFixture> => fixtures;

/** One entry per fixture; one spec per entry, so Scout's workers split them. */
export const GRAPH_REBUILD_FIXTURES = defineFixtures({
  settings_triggers: {
    file: 'settings_triggers.yaml',
    timeoutMs: FIVE_MINUTES,
    knownGaps: [],
  },
  scheduled_triggers: {
    file: 'scheduled_triggers.yaml',
    timeoutMs: FIVE_MINUTES,
    knownGaps: [
      {
        key: 'trigger 6 (scheduled) | schedule {"rrule":{"freq":"DAILY","interval":1,"tzid":"Etc/GMT+2","dtstart":"2025-01-01T09:00:00.000Z"}} is edited in YAML (the form cannot hold it without changing it) | unsupported',
        reason:
          'A schedule with a `dtstart` would lose it when written back from the form, so the panel leaves it to the YAML tab.',
      },
      {
        key: 'trigger 6 (scheduled) | with | different',
        reason: 'The same schedule: it has no control, so the trigger keeps the default interval.',
      },
    ],
  },
  flow_control: {
    file: 'flow_control.yaml',
    timeoutMs: FIVE_MINUTES,
    knownGaps: [],
  },
  error_handling: {
    file: 'error_handling.yaml',
    timeoutMs: FIVE_MINUTES,
    knownGaps: [],
  },
  references_editors: {
    file: 'references_editors.yaml',
    timeoutMs: FIVE_MINUTES,
    knownGaps: [],
  },
  long_workflow: {
    file: 'long_workflow.yaml',
    timeoutMs: 10 * 60_000,
    // 276 MB retained after a forced GC when measured (2026-11-13), with margin.
    heapBudgetMb: 420,
    knownGaps: [],
  },
  connectors: {
    file: 'connectors.yaml',
    timeoutMs: FIVE_MINUTES,
    connectors: [
      {
        placeholder: '__SLACK_CONNECTOR_ID__',
        name: 'scout-rebuild-slack',
        connectorTypeId: '.slack2',
        // Creating a connector does not call out, so the URL is never reached.
        secrets: {
          authType: 'webhook',
          webhookUrl: 'https://hooks.slack.com/services/T000/B000/scout',
        },
      },
      {
        placeholder: '__IDIRA_PAM_SAAS_CONNECTOR_ID__',
        name: 'scout-rebuild-idira-pam-saas',
        connectorTypeId: '.idira_pam_saas',
        config: { apiUrl: 'https://scout.privilegecloud.cyberark.cloud' },
        // Creating a connector does not call out, so the token URL is never reached.
        secrets: {
          authType: 'oauth_client_credentials',
          tokenUrl: 'https://scout.id.cyberark.cloud/oauth2/platformtoken',
          clientId: 'scout',
          clientSecret: 'scout',
        },
      },
      {
        placeholder: '__MIMECAST_CONNECTOR_ID__',
        name: 'scout-rebuild-mimecast',
        connectorTypeId: '.mimecast',
        config: { region: 'global' },
        // Creating a connector does not call out, so the token URL is never reached.
        secrets: {
          authType: 'oauth_client_credentials',
          tokenUrl: 'https://api.services.mimecast.com/oauth/token',
          clientId: 'scout',
          clientSecret: 'scout',
        },
      },
      {
        placeholder: '__TENABLE_SC_CONNECTOR_ID__',
        name: 'scout-rebuild-tenable-sc',
        connectorTypeId: '.tenable_sc',
        config: { url: 'https://scout.example.com' },
        // Creating a connector does not call out, so the server is never reached.
        secrets: {
          authType: 'api_key_header_with_tls',
          apiKey: 'accesskey=scout; secretkey=scout;',
          headerField: 'x-apikey',
        },
      },
      {
        placeholder: '__F5_BIG_IP_CONNECTOR_ID__',
        name: 'scout-rebuild-f5-big-ip',
        connectorTypeId: '.f5_big_ip',
        config: { url: 'https://scout.example.com' },
        // Creating a connector does not call out, so the device is never reached.
        secrets: { authType: 'basic_with_tls', username: 'scout', password: 'scout' },
      },
      {
        placeholder: '__PALO_ALTO_NGFW_CONNECTOR_ID__',
        name: 'scout-rebuild-palo-alto-ngfw',
        connectorTypeId: '.palo_alto_ngfw',
        config: { url: 'https://scout.example.com', connectionMode: 'firewall' },
        // Creating a connector does not call out, so the firewall is never reached.
        secrets: { authType: 'api_key_header_with_tls', apiKey: 'scout' },
      },
      {
        placeholder: '__CHECK_POINT_FIREWALL_CONNECTOR_ID__',
        name: 'scout-rebuild-check-point-firewall',
        connectorTypeId: '.check_point_firewall',
        config: { url: 'https://scout.example.com' },
        // Creating a connector does not call out, so the management server is never reached.
        secrets: { authType: 'api_key_header_with_tls', apiKey: 'scout' },
      },
      {
        placeholder: '__PALO_ALTO_SCM_CONNECTOR_ID__',
        name: 'scout-rebuild-palo-alto-scm',
        connectorTypeId: '.palo_alto_scm',
        config: {},
        // Creating a connector does not call out, so the token URL is never reached.
        secrets: {
          authType: 'oauth_client_credentials',
          clientId: 'scout',
          clientSecret: 'scout',
          scope: 'tsg_id:1234567890',
        },
      },
      {
        placeholder: '__MICROSOFT_EXCHANGE_ONLINE_CONNECTOR_ID__',
        name: 'scout-rebuild-microsoft-exchange-online',
        connectorTypeId: '.microsoft_exchange_online',
        // Creating a connector does not call out, so the token URL is never reached.
        secrets: {
          authType: 'oauth_client_credentials',
          tokenUrl: 'https://login.microsoftonline.com/scout/oauth2/v2.0/token',
          clientId: 'scout',
          clientSecret: 'scout',
        },
      },
      {
        placeholder: '__QUALYS_CONNECTOR_ID__',
        name: 'scout-rebuild-qualys',
        connectorTypeId: '.qualys',
        config: { region: 'US1' },
        // Creating a connector does not call out, so the platform is never reached.
        secrets: { authType: 'basic', username: 'scout', password: 'scout' },
      },
      {
        placeholder: '__NVD_CONNECTOR_ID__',
        name: 'scout-rebuild-nvd',
        connectorTypeId: '.nvd',
        // Creating a connector does not call out, so NVD is never reached.
        secrets: { authType: 'none' },
      },
      {
        placeholder: '__UPWIND_CONNECTOR_ID__',
        name: 'scout-rebuild-upwind',
        connectorTypeId: '.upwind',
        config: { organizationId: 'org_scout' },
        // Creating a connector does not call out, so the token URL and the API URL are never reached.
        secrets: {
          authType: 'oauth_client_credentials',
          tokenUrl: 'https://auth.upwind.io/oauth/token',
          audience: 'https://api.upwind.io',
          clientId: 'scout',
          clientSecret: 'scout',
        },
      },
      {
        placeholder: '__PROOFPOINT_TAP_CONNECTOR_ID__',
        name: 'scout-rebuild-proofpoint-tap',
        connectorTypeId: '.proofpoint_tap',
        // Creating a connector does not call out, so TAP is never reached.
        secrets: { authType: 'basic', username: 'scout', password: 'scout' },
      },
    ],
    knownGaps: [],
  },
  data_transforms: {
    file: 'data_transforms.yaml',
    timeoutMs: FIVE_MINUTES,
    knownGaps: [],
  },
});

export type GraphRebuildFixtureKey = keyof typeof GRAPH_REBUILD_FIXTURES;

/** The fixture's workflow, with each placeholder replaced by the id of its connector. */
export const loadGraphRebuildFixtureYaml = (
  key: GraphRebuildFixtureKey,
  connectorIds: Readonly<Record<string, string>> = {}
): string =>
  Object.entries(connectorIds).reduce(
    (yaml, [placeholder, id]) => yaml.split(placeholder).join(id),
    readFileSync(join(__dirname, 'workflows', GRAPH_REBUILD_FIXTURES[key].file), 'utf8')
  );
