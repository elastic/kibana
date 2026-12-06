/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const PAGE =
  'Returns items and paging (offset, limit, count, pages); one page per call. A large limit with expanded true returns a large result, so prefer a small limit.';
const STAGED =
  'The change is staged in FMC: nothing reaches a firewall until deployToDevices runs.';

export const ACTION_DESCRIPTIONS = {
  listDevices: `List the devices FMC manages: id and name; model, software version and policies with expanded true. Use it as asset context or to find device ids. ${PAGE}`,
  listDeployableDevices: `List the FMC-managed devices with staged (undeployed) changes. With expanded true each item has device (id, name), version (pass it unchanged to deployToDevices), canBeDeployed and isDeploying. An empty list means nothing is staged. ${PAGE}`,
  getPendingChanges: `List the staged changes of one device: the changed entity (entityName, entityType, entityUUID), the change (ADD, UPDATE or DELETE) and who made it. filter works only with expanded true. ${PAGE}`,
  getDeploymentStatus:
    'Read one FMC task, such as the deployment task from deployToDevices: id, taskType, status, message and subTasks, as FMC returns them. FMC documents no list of status values; a status that is not final means the deployment is still running.',
  listAccessPolicies: `List FMC access control policies: id and name, the full policy with expanded true. Optionally filter by exact name. Use the id with getAccessRules or createAccessRule. ${PAGE}`,
  getAccessRules: `List the access rules of one access control policy. With expanded true each rule has its action, enabled state, networks and zones. ${PAGE}`,
  listSecurityZones: `List FMC security zones: id and name, interfaceMode with expanded true. Use the ids as zone ids of createAccessRule. ${PAGE}`,
  getNetworkGroup:
    'Read one FMC network group by id: id, name, member objects (id, type, name) and literal members (type, value). Use it before and after a membership change.',
  getNetworkObject:
    'Read one FMC network object by type (host, network, range or fqdn) and id: id, name, type, value, and dnsResolution for fqdn.',
  createNetworkObject: `Create an FMC network object: host (one IP), network (CIDR), range (start-end) or fqdn (domain name). Returns the new object's id, name, type and value. A duplicate name of the same type fails with FMC's error and nothing is created. ${STAGED}`,
  addToNetworkGroup: `Add one member to an FMC network group: a network object (objectId with objectType) or a literal IP or CIDR (literalValue). The connector reads the group and writes it back whole and returns the members FMC wrote. FMC has no version check, and a read right after a write can still show the old members, so a change made in between or just before can be lost: wait until getNetworkGroup shows a change before the next change to the same group. If the member is already present nothing is written and alreadyMember is true; an address and its /32 or /128 form are the same literal. The group acts only if an access rule uses it. ${STAGED}`,
  removeFromNetworkGroup: `Remove one member (objectId or literalValue) from an FMC network group. The connector reads the group and writes it back whole, like addToNetworkGroup, so a change made in between or just before can be lost. If the member is not in the group nothing is written and removed is false; an address and its /32 or /128 form are the same literal. It fails without writing when the group would be left empty. The object itself is not deleted. ${STAGED}`,
  createAccessRule: `Create an access rule in an FMC access control policy, for example a BLOCK rule whose source or destination is a network group. Order matters: use section mandatory or insertBefore to place a block above broader allow rules. Returns the rule id, name, action and metadata.ruleIndex. logBegin or logEnd need sendEventsToFMC true; FMC rejects logEnd true with action BLOCK. ${STAGED}`,
  deployToDevices:
    'Deploy all staged FMC changes to the given devices. This reaches live firewalls and can interrupt traffic. version must be the value listDeployableDevices returned; a stale version is rejected. forceDeploy and ignoreWarning default to false. Returns the deployment request with the task id in metadata.task.id: follow it with getDeploymentStatus.',
} as const;
