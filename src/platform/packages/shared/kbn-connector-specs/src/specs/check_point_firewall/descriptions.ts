/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const STAGED = 'The change is staged until publishSession and installPolicy run.';
const PAGE = 'Returns one page with from, to and total; raise offset to read the next page.';
const TASK = 'Returns a task-id at once; poll showTask for the result.';

export const ACTION_DESCRIPTIONS = {
  blockIp: `Block an IPv4 or IPv6 address or a CIDR subnet: creates a new host object (a network object for a CIDR) as a member of a block group that a drop rule already uses. Fails when an object with that name already exists; add an existing object with updateGroupMembers. ${STAGED} Returns the new object. Reverse with unblockIp.`,
  unblockIp: `Remove the object of an address or CIDR subnet from the block group; the object itself is kept (deleteHost removes a host). ${STAGED} Returns the group with its members.`,
  updateGroupMembers: `Add members to or remove members from a network group, given by exactly one of name or uid; the members are names or UIDs of existing objects; one of the two per call. ${STAGED} Returns the group with its members.`,
  addNetwork: `Create a network object from a name, a subnet address and a mask length or subnet mask, for use in rules and groups. ${STAGED} Returns the object.`,
  deleteHost: `Delete a host object by name or UID, for example the one blockIp created. ${STAGED} discardSession undoes it before publish.`,
  showGroup:
    'Read one network group by name or UID with its members, for example to check a block group after blockIp, unblockIp or updateGroupMembers.',
  showHost: 'Read one host object by name or UID with its addresses.',
  showNetwork: 'Read one network object by name or UID with its subnet and mask.',
  addAccessRule: `Create an access rule on a policy layer at a position, with sources, destinations, services and an action (default Drop). ${STAGED} Returns the rule. Remove with deleteAccessRule.`,
  setAccessRule: `Change an access rule found by layer and name: enable or disable it, change its action, rename it or change its comments. ${STAGED} Returns the rule.`,
  deleteAccessRule: `Delete an access rule found by layer and name. ${STAGED} discardSession undoes it before publish.`,
  showAccessRulebase: `List the rules of an access layer, nested under their sections; filter finds a rule by name. ${PAGE}`,
  addThreatIndicator: `Create a threat indicator with one observable so Anti-Bot and Anti-Virus act on it. ${TASK} ${STAGED}`,
  deleteThreatIndicator: `Delete a threat indicator by name. ${STAGED} discardSession undoes it before publish.`,
  listThreatIndicators: `List threat indicators; filter checks whether an indicator name or IOC is present. ${PAGE}`,
  publishSession: `Publish the staged changes of the session so every administrator sees them; required before installPolicy. ${TASK}`,
  discardSession:
    'Discard every unpublished change of the session; it cannot be undone. Returns number-of-discarded-changes. A uid discards another session, which drops the edits of that administrator.',
  installPolicy: `Install a policy package on the named gateways, which changes live traffic enforcement. Run publishSession first. ${TASK}`,
  verifyPolicy: `Verify the access policy of a policy package before installPolicy; changes nothing. ${TASK}`,
  showTask:
    'Read the status and progress of an asynchronous task by task-id. Status is in progress, succeeded, succeeded with warnings, partially succeeded or failed.',
  listGateways: `List the gateways and servers of the domain, sorted by name; use the names as installPolicy targets. ${PAGE}`,
} as const;
