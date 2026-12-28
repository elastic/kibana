/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import {
  child,
  flag,
  joinList,
  nextIdMin,
  num,
  qualysSimple,
  qualysXml,
  rootOf,
  text,
  toArray,
  type XmlNode,
} from './client';
import {
  AddAssetInputSchema,
  ListAssetGroupsInputSchema,
  ListAssetHostsInputSchema,
  ListHostDetectionsInputSchema,
  ListVulnerabilitiesInputSchema,
  type AddAssetInput,
  type ListAssetGroupsInput,
  type ListAssetHostsInput,
  type ListHostDetectionsInput,
  type ListVulnerabilitiesInput,
} from './types';

/** The host fields both host lists return. */
const hostBase = (host: XmlNode) => ({
  id: text(host.ID),
  ip: text(host.IP) ?? text(host.IPV6),
  dns: text(host.DNS),
  netbios: text(host.NETBIOS),
  os: text(host.OS),
  trackingMethod: text(host.TRACKING_METHOD),
});

const detection = (d: XmlNode) => ({
  qid: text(d.QID),
  type: text(d.TYPE),
  severity: num(d.SEVERITY),
  status: text(d.STATUS),
  firstFoundDatetime: text(d.FIRST_FOUND_DATETIME),
  lastFoundDatetime: text(d.LAST_FOUND_DATETIME),
  qds: num(d.QDS),
});

/** RESPONSE of a list answer, with truncated and the next id_min read from its WARNING. */
const pageOf = (parsed: XmlNode, rootName: string, action: string) => {
  const response = child(rootOf(parsed, rootName, action), 'RESPONSE');
  const next = nextIdMin(response);
  return {
    response,
    truncated: child(response, 'WARNING') !== undefined,
    ...(next ? { nextIdMin: next } : {}),
  };
};

export const assetActions: ConnectorSpec['actions'] = {
  listHostDetections: {
    isTool: true,
    scope: 'read',
    description:
      'List hosts with their vulnerability detections (QID, type, severity, status, first and last found, optional QDS). Filters combine with AND; use qids to check whether hosts are affected by a vulnerability. Returns hosts, truncated and nextIdMin: while truncated is true, call again with idMin set to nextIdMin.',
    input: ListHostDetectionsInputSchema,
    handler: async (ctx, input: ListHostDetectionsInput) => {
      const parsed = await qualysXml(ctx, {
        action: 'listHostDetections',
        method: 'GET',
        path: '/api/6.0/fo/asset/host/vm/detection/',
        params: {
          action: 'list',
          truncation_limit: input.truncationLimit,
          ips: input.ips,
          ag_ids: input.agIds,
          ...(input.tagSetInclude
            ? {
                use_tags: '1',
                tag_set_by: input.tagSetBy ?? 'id',
                tag_set_include: input.tagSetInclude,
              }
            : {}),
          qids: input.qids,
          status: joinList(input.status),
          severities: input.severities,
          show_qds: flag(input.showQds),
          // The detection result text is large and the action does not return it.
          show_results: '0',
          id_min: input.idMin,
        },
      });
      const { response, ...page } = pageOf(
        parsed,
        'HOST_LIST_VM_DETECTION_OUTPUT',
        'listHostDetections'
      );
      const hosts = toArray(child(response, 'HOST_LIST')?.HOST).map((host) => ({
        ...hostBase(host),
        detections: toArray(child(host, 'DETECTION_LIST')?.DETECTION).map(detection),
      }));
      return { hosts, ...page };
    },
  },

  listVulnerabilities: {
    isTool: true,
    scope: 'read',
    description:
      'Look up Qualys KnowledgeBase vulnerabilities by QIDs (ids) or a QID range (idMin, idMax). Returns QID, title, severity, category, CVSS, the CVE IDs of each QID, patchable, diagnosis and solution; details None returns QIDs only. qidList is ready for the qids input of listHostDetections.',
    input: ListVulnerabilitiesInputSchema,
    handler: async (ctx, input: ListVulnerabilitiesInput) => {
      const parsed = await qualysXml(ctx, {
        action: 'listVulnerabilities',
        method: 'POST',
        path: '/api/4.0/fo/knowledge_base/vuln/',
        params: { action: 'list' },
        form: {
          ids: input.ids,
          details: input.details,
          id_min: input.idMin,
          id_max: input.idMax,
        },
      });
      const response = child(
        rootOf(parsed, 'KNOWLEDGE_BASE_VULN_LIST_OUTPUT', 'listVulnerabilities'),
        'RESPONSE'
      );
      const vulnerabilities = toArray(child(response, 'VULN_LIST')?.VULN).map((v) => ({
        qid: text(v.QID),
        title: text(v.TITLE),
        vulnType: text(v.VULN_TYPE),
        severityLevel: num(v.SEVERITY_LEVEL),
        category: text(v.CATEGORY),
        patchable: text(v.PATCHABLE) === undefined ? undefined : text(v.PATCHABLE) === '1',
        cveIds: toArray(child(v, 'CVE_LIST')?.CVE)
          .map((c) => text(c.ID))
          .filter((id): id is string => id !== undefined),
        cvssBase: num(child(v, 'CVSS')?.BASE),
        cvss3Base: num(child(v, 'CVSS_V3')?.BASE),
        diagnosis: text(v.DIAGNOSIS),
        solution: text(v.SOLUTION),
      }));
      // details None answers with an ID_SET of QIDs and QID ranges instead of a VULN_LIST.
      const idSet = child(response, 'ID_SET');
      const qids = idSet
        ? [...toTexts(idSet.ID), ...toTexts(idSet.ID_RANGE)]
        : vulnerabilities.map((v) => v.qid).filter((q): q is string => q !== undefined);
      return {
        vulnerabilities: idSet ? toTexts(idSet.ID).map((qid) => ({ qid })) : vulnerabilities,
        qidList: qids.join(','),
      };
    },
  },

  listAssetHosts: {
    isTool: true,
    scope: 'read',
    description:
      'List host assets (ID, IP, DNS and NetBIOS names, OS, tracking method, tags) to enrich an IP or choose scan targets. Filter by ips, agIds or ids. details None returns host IDs only, with hostIds ready for the ids input. Returns hosts, truncated and nextIdMin: while truncated is true, call again with idMin set to nextIdMin.',
    input: ListAssetHostsInputSchema,
    handler: async (ctx, input: ListAssetHostsInput) => {
      const parsed = await qualysXml(ctx, {
        action: 'listAssetHosts',
        method: 'GET',
        path: '/api/6.0/fo/asset/host/',
        params: {
          action: 'list',
          truncation_limit: input.truncationLimit,
          details: input.details,
          show_tags: flag(input.showTags),
          ips: input.ips,
          ag_ids: input.agIds,
          ids: input.ids,
          id_min: input.idMin,
        },
      });
      const { response, ...page } = pageOf(parsed, 'HOST_LIST_OUTPUT', 'listAssetHosts');
      // details None answers with an ID_SET of host IDs and ID ranges instead of a HOST_LIST.
      const idSet = child(response, 'ID_SET');
      if (idSet) {
        return {
          hosts: toTexts(idSet.ID).map((id) => ({ id })),
          hostIds: [...toTexts(idSet.ID), ...toTexts(idSet.ID_RANGE)].join(','),
          ...page,
        };
      }
      const hosts = toArray(child(response, 'HOST_LIST')?.HOST).map((host) => ({
        ...hostBase(host),
        networkId: text(host.NETWORK_ID),
        tags: toArray(child(host, 'TAGS')?.TAG).map((tag) => ({
          id: text(tag.TAG_ID),
          name: text(tag.NAME),
        })),
        assetGroupIds: text(host.ASSET_GROUP_IDS),
      }));
      return { hosts, ...page };
    },
  },

  listAssetGroups: {
    isTool: true,
    scope: 'read',
    description:
      'List asset groups (ID, title, IPs and ranges). Filter by ids or exact title. The group ID is the input for assetGroupIds and agIds. Returns assetGroups, truncated and nextIdMin: while truncated is true, call again with idMin set to nextIdMin.',
    input: ListAssetGroupsInputSchema,
    handler: async (ctx, input: ListAssetGroupsInput) => {
      const parsed = await qualysXml(ctx, {
        action: 'listAssetGroups',
        method: 'GET',
        path: '/api/2.0/fo/asset/group/',
        params: {
          action: 'list',
          truncation_limit: input.truncationLimit,
          ids: input.ids,
          title: input.title,
          id_min: input.idMin,
        },
      });
      const { response, ...page } = pageOf(parsed, 'ASSET_GROUP_LIST_OUTPUT', 'listAssetGroups');
      const assetGroups = toArray(child(response, 'ASSET_GROUP_LIST')?.ASSET_GROUP).map((g) => {
        const ipSet = child(g, 'IP_SET');
        return {
          id: text(g.ID),
          title: text(g.TITLE),
          ips: [...toTexts(ipSet?.IP), ...toTexts(ipSet?.IP_RANGE)],
          networkId: text(g.NETWORK_ID),
        };
      });
      return { assetGroups, ...page };
    },
  },

  addAsset: {
    isTool: false,
    scope: 'write',
    description:
      'Add IP addresses, ranges or CIDR blocks to the subscription for Vulnerability Management (enableVm, default true) and optionally Policy Compliance (enablePc). Uses licensed IPs and cannot be undone through the API. IPs already in the subscription are accepted unchanged. Unit Managers must give assetGroupTitle. Returns the Qualys message and the IPs sent.',
    input: AddAssetInputSchema,
    handler: async (ctx, input: AddAssetInput) => {
      const { message } = await qualysSimple(ctx, {
        action: 'addAsset',
        method: 'POST',
        path: '/api/2.0/fo/asset/ip/',
        params: { action: 'add' },
        form: {
          ips: input.ips,
          enable_vm: input.enableVm ? '1' : '0',
          enable_pc: flag(input.enablePc),
          comment: input.comment,
          ag_title: input.assetGroupTitle,
        },
      });
      return { message, ips: input.ips };
    },
  },
};

/** Text values of an element that can repeat. */
function toTexts(value: unknown): string[] {
  const values = Array.isArray(value) ? value : value === undefined ? [] : [value];
  return values.map(text).filter((v): v is string => v !== undefined);
}
