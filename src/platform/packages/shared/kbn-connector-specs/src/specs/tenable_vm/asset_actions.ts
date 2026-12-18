/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { segment, tenableRequest, workbenchParams } from './client';
import type { GetPluginInput, SearchAssetsInput, SearchVulnerabilitiesInput } from './types';
import {
  GetPluginInputSchema,
  SearchAssetsInputSchema,
  SearchVulnerabilitiesInputSchema,
} from './types';

export const assetActions: ConnectorSpec['actions'] = {
  searchAssets: {
    isTool: true,
    scope: 'read',
    description:
      'Find Tenable assets by hostname, IP address, FQDN, tag or another workbench asset filter, for example {filter: host.hostname, quality: match, value: web01}. Returns assets (id, ipv4, fqdn, netbios_name, operating_system, last_seen, and every attribute with allFields) and total. Always filter: an unfiltered call can return thousands of assets. Use an asset id with searchVulnerabilities or listAssetTags.',
    input: SearchAssetsInputSchema,
    handler: async (ctx, input: SearchAssetsInput) => {
      const { data } = await tenableRequest(ctx, 'searchAssets', {
        method: 'GET',
        url: '/workbenches/assets',
        params: {
          ...workbenchParams(input),
          ...(input.allFields ? { all_fields: 'full' } : {}),
        },
      });
      return data;
    },
  },

  searchVulnerabilities: {
    isTool: true,
    scope: 'read',
    description:
      "Answer 'is this host vulnerable' and 'which hosts are affected'. With assetId: the vulnerabilities on that asset (plugin_id, plugin_name, severity, vulnerability_state, count, VPR and CVSS scores). Without assetId: the assets with vulnerabilities matching the filters, for example {filter: plugin.attributes.cve.raw, quality: eq, value: CVE-2024-3400}, each with id, addresses and counts by severity. Without assetId at least one filter is required, because an unfiltered call can return thousands of assets.",
    input: SearchVulnerabilitiesInputSchema,
    handler: async (ctx, { assetId, ...query }: SearchVulnerabilitiesInput) => {
      const url =
        assetId === undefined
          ? '/workbenches/assets/vulnerabilities'
          : `/workbenches/assets/${segment(assetId)}/vulnerabilities`;
      const { data } = await tenableRequest(ctx, 'searchVulnerabilities', {
        method: 'GET',
        url,
        params: workbenchParams(query),
      });
      return data;
    },
  },

  getPlugin: {
    isTool: true,
    scope: 'read',
    description:
      'Get a Tenable plugin, the check behind a finding: id, name, family_name and attributes, which hold the description, solution, risk factor, CVE and other references, and the CVSS and VPR values. Use the plugin_id of a vulnerability.',
    input: GetPluginInputSchema,
    handler: async (ctx, { pluginId }: GetPluginInput) => {
      const { data } = await tenableRequest(ctx, 'getPlugin', {
        method: 'GET',
        url: `/plugins/plugin/${segment(pluginId)}`,
      });
      return data;
    },
  },
};
