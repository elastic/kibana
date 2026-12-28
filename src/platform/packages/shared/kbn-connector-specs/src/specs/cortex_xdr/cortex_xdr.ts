/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { UISchemas } from '../../connector_spec';
import { xdrPost } from './client';
import { caseActions } from './case_actions';
import { endpointActions } from './endpoint_actions';
import { fileActions } from './file_actions';
import { investigationActions } from './investigation_actions';

/**
 * The tenant API URL as Cortex XDR shows it under Copy API URL:
 * https://api-<tenant>.xdr.<region>.paloaltonetworks.com, with nothing after the host but an
 * optional slash (no port, path, credentials, query or fragment).
 */
const TENANT_API_URL =
  /^https:\/\/api-[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.xdr(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+\.paloaltonetworks\.com\/?$/;

export const CortexXdr: ConnectorSpec = {
  metadata: {
    id: '.cortex_xdr',
    displayName: 'Cortex XDR',
    description: i18n.translate('connectorSpecs.cortexXdr.metadata.description', {
      defaultMessage:
        'Investigate and respond in Cortex XDR: search endpoints, cases and issues, isolate or scan endpoints and update cases',
    }),
    // New third party connectors default to an enterprise license by policy. The floor
    // the actions plugin enforces is gold; raise this only, never lower it below gold.
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['agentBuilder', 'workflows'],
  },
  auth: {
    types: [
      {
        type: 'cortex_xdr_advanced_key',
        defaults: {},
        overrides: {
          meta: {
            apiKeyId: {
              helpText: i18n.translate('connectorSpecs.cortexXdr.auth.apiKeyIdHelpText', {
                defaultMessage:
                  'The ID column of the key in Settings, Configurations, Integrations, API Keys.',
              }),
            },
            apiKey: {
              helpText: i18n.translate('connectorSpecs.cortexXdr.auth.apiKeyHelpText', {
                defaultMessage:
                  'An API key with security level Advanced (a Standard key is rejected). Enter its ID, from the ID column of the API Keys page, in API key ID.',
              }),
            },
          },
        },
      },
    ],
  },
  schema: lazySchema(() =>
    z.object({
      apiUrl: UISchemas.url()
        .max(2048)
        .regex(
          TENANT_API_URL,
          'Enter the API URL of your tenant, for example https://api-mytenant.xdr.us.paloaltonetworks.com, without a path, port, credentials, query parameters or a fragment.'
        )
        .describe('API URL of the Cortex XDR tenant')
        .meta({
          placeholder: 'https://api-mytenant.xdr.us.paloaltonetworks.com',
          label: i18n.translate('connectorSpecs.cortexXdr.config.apiUrlLabel', {
            defaultMessage: 'API URL',
          }),
          helpText: i18n.translate('connectorSpecs.cortexXdr.config.apiUrlHelpText', {
            defaultMessage:
              'The API URL shown by Copy API URL in Settings, Configurations, Integrations, API Keys, for example https://api-mytenant.xdr.us.paloaltonetworks.com. Each tenant has its own host in its region.',
          }),
        }),
    })
  ),
  validateUrls: { fields: ['apiUrl'] },
  actions: {
    ...endpointActions,
    ...fileActions,
    ...caseActions,
    ...investigationActions,
  },
  skill: [
    '## Cortex XDR connector',
    '',
    'Use this connector to investigate and respond in Cortex XDR: find endpoints, read cases, issues, indicators, audit logs and XQL data, and run response actions on endpoints, files, cases and issues.',
    '',
    '### Finding ids',
    '- Endpoint ids come from `getEndpoints` (`reply.endpoints[].endpoint_id`); search by hostname or IP when the user names a host.',
    '- Case ids come from `getCases` (`reply.DATA[].case_id`); issue ids from `getIssues` (`reply.DATA[].id`) or `getCaseDetails` (`case.issue_ids`).',
    '- Script ids come from `getScripts` (`reply.scripts[].script_uid`); indicator rule ids from `getIndicators` (`objects[].rule_id`).',
    '',
    '### Common patterns',
    '- Investigate a host: `getEndpoints` by hostname, then `getPolicy`, `getQuarantineStatus` or `getDeviceControlViolations` with its endpoint_id.',
    '- Hunt: `runXqlQuery`, then `getXqlResults` with the returned `queryId` until `reply.status` is SUCCESS or FAIL.',
    '- Triage a case: `getCases`, then `getCaseDetails` for its `issue_ids`, `getIssues` with those `ids`, and `getCaseArtifacts` for its file and network artifacts; `updateCase` and `updateIssue` change status, severity or assignee.',
    '- Follow a response action: actions such as `scanEndpoint` or `retrieveFile` return `reply.action_id`; poll `getActionStatus` with it, then read `getScriptResults` or `getRetrievedFileDetails`.',
    '',
    '### Response actions',
    '- Response actions are asynchronous: HTTP 200 only means the request was dispatched. Every one needs explicit ids; none targets all endpoints.',
    '- Agents can call `getActionStatus`, `getScriptResults`, `getRetrievedFileDetails`, `scanEndpoint`, `cancelScan`, `addEndpointTag`, `removeEndpointTag`, `updateCase` and `updateIssue`. Isolation, quarantine and restore, block and allow lists, scripts, file retrieval and indicator inserts are not available to agents.',
    '',
    '### Gotchas',
    '- Times are epoch milliseconds. Case severities are lowercase (`high`), issue severities uppercase (`HIGH`), indicator severities like `SEV_050_CRITICAL`.',
    '- Issue rows use flat dotted keys such as `detection.method` and `status.progress`.',
    '- `getQuarantineStatus` needs the file path on the endpoint as well as the hash.',
    '- List actions return one page of up to `maxResults` rows (at most 100); when `nextSearchFrom` is not null, call again with `searchFrom` set to it.',
    '- `sortOrder` needs `sortField` on `getCases` and `getIssues`.',
    '- The tenant allows 10 API requests per second across all keys and the connector does not retry; avoid running many actions in parallel, and after a rate-limit error call again later.',
    '- HTTP 403 means the API key role lacks a permission; `getIndicators` and `getQuarantineStatus` return 403 with the Viewer role. `getRiskyUsers` returns HTTP 500 `No identity threat` when the Identity Threat Module is not available on the tenant.',
  ].join('\n'),
  test: {
    // enabled must be explicitly set to true, otherwise the "Test connector"
    // button stays disabled in the UI even though a handler is defined.
    enabled: true,
    description:
      'Reads one case, which checks the API URL, the key signature and the View permission on Cases and Issues.',
    handler: async (ctx) => {
      const body = await xdrPost<{ reply?: { TOTAL_COUNT?: unknown } }>(ctx, '/case/search', {
        search_from: 0,
        search_to: 1,
      });
      const totalCases = body?.reply?.TOTAL_COUNT;
      if (typeof totalCases !== 'number') {
        throw new Error(
          'The API URL did not answer with a Cortex XDR case search result (no reply.TOTAL_COUNT). Check that the API URL is the one shown by Copy API URL.'
        );
      }
      return { totalCases };
    },
  },
};
