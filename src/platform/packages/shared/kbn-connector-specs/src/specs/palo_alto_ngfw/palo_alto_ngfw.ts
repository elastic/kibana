/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Palo Alto Next-Gen Firewall connector
 *
 * Containment and lookups through the PAN-OS XML API (<url>/api/) of a Panorama (device group)
 * or a firewall (virtual system): dynamic tags, address objects and groups, URL lists, external
 * dynamic lists, security rules, commit and push, policy match, applications and traffic logs.
 *
 * Auth: the API key in the X-PAN-KEY header, with an optional uploaded CA certificate and
 * verification mode for a management interface with its own certificate. Every call is one
 * request; nothing is retried.
 */

import { i18n } from '@kbn/i18n';
import type { ConnectorSpec } from '../../connector_spec';
import { addressActions } from './address_actions';
import { commitActions } from './commit_actions';
import { PALO_ALTO_NGFW_CONNECTOR_TYPE_ID } from './constants';
import { edlActions } from './edl_actions';
import { groupActions } from './group_actions';
import { lookupActions } from './lookup_actions';
import { ruleActions } from './rule_actions';
import { runTestConnectivity } from './test_connectivity';
import { tagActions } from './tags_actions';
import { PanosConfigSchema } from './types';
import { urlActions } from './url_actions';

export const PaloAltoNgfw: ConnectorSpec = {
  metadata: {
    id: PALO_ALTO_NGFW_CONNECTOR_TYPE_ID,
    displayName: 'Palo Alto Next-Gen Firewall',
    description: i18n.translate('connectorSpecs.paloAltoNgfw.metadata.description', {
      defaultMessage:
        'Block IPs, URLs and apps on Palo Alto Networks firewalls and Panorama, manage tags and rules, and commit or push changes.',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [
      {
        type: 'api_key_header_with_tls',
        isRecommended: true,
        defaults: { headerField: 'X-PAN-KEY' },
        overrides: {
          meta: {
            apiKey: {
              label: i18n.translate('connectorSpecs.paloAltoNgfw.auth.apiKey.label', {
                defaultMessage: 'API key',
              }),
              helpText: i18n.translate('connectorSpecs.paloAltoNgfw.auth.apiKey.helpText', {
                defaultMessage:
                  'PAN-OS API key of an administrator whose role allows the XML API: Configuration for objects and rules, Commit for commit and push, Operational Requests for jobs, lookups and external dynamic list commands, User-ID Agent for tag registrations and Log for traffic logs. Generate it with the keygen request of the XML API.',
              }),
            },
          },
        },
      },
    ],
  },

  schema: PanosConfigSchema,

  validateUrls: { fields: ['url'] },

  actions: {
    ...tagActions,
    ...addressActions,
    ...groupActions,
    ...urlActions,
    ...edlActions,
    ...ruleActions,
    ...commitActions,
    ...lookupActions,
  },

  skill: [
    '## Palo Alto Next-Gen Firewall',
    '',
    'Read and contain on a PAN-OS firewall or Panorama through the XML API.',
    '',
    '### What takes effect when',
    '- Tag registrations (registerIpTag, registerUserTag) take effect at once: a dynamic address or user group whose filter matches the tag enforces them.',
    '- Object, group, URL list, external dynamic list and rule changes go to the candidate configuration: commit (and pushToDeviceGroup on Panorama) makes them active. commit and pushToDeviceGroup return a jobId; read commitStatus or pushStatus until job.status is FIN.',
    '',
    '### Looking things up',
    '- getAddress, getAddressGroup, getRule, getEdl and getCustomUrlCategory return entry, or no entry when the object does not exist.',
    '- listRules lists the rules in evaluation order; securityPolicyMatch tells which rule a flow hits on the running configuration.',
    '- queryTrafficLogs is two calls: start without jobId, then call again with the jobId until job.status is FIN.',
    '',
    '### Gotchas',
    '- Write, delete, commit and push actions are not agent tools: they run as workflow steps or with the Run a connector API.',
    '- On Panorama, securityPolicyMatch and getUrlCategory need the managed firewall serial in the connector settings.',
    '- Nothing is retried; a failed call returns the PAN-OS code and message.',
  ].join('\n'),

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.paloAltoNgfw.test.description', {
      defaultMessage:
        'Reads the device group (Panorama) or virtual system (firewall) of the connection to check the URL, the API key and the settings.',
    }),
    handler: async (ctx) => runTestConnectivity(ctx),
  },
};
