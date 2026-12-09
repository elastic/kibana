/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const WINDOW = 'for a time range (from and to)';
const OFFSET_PAGE = 'One page per call: pass offset plus limit for the next page.';

export const ACTION_DESCRIPTIONS = {
  listDestinationLists:
    'List the destination lists of the organization: id, name, access (block, allow, ...), isGlobal and meta.destinationCount. Give name to find a list by its exact name (case-insensitive; the connector reads the pages and returns count, pagesScanned and complete) or destinationListId to read one list. Use the id with listDestinations, addDestination or removeDestination.',
  listDestinations:
    'List the entries of one destination list, one page (up to 100) per call: id, destination, type (domain, url or ipv4), comment and createdAt. meta.total is the entry count. The ids are what removeDestination accepts as destinationIds.',
  addDestination:
    'Add 1 to 500 destinations (domain, URL or IPv4 address) to a destination list, with an optional comment, for example to block a domain through a block list. Values already on the list are returned in alreadyPresent and not sent again. On a list with more than 10,000 entries, a value beyond the first 10,000 is not detected as already present. A list takes effect through the access rules that reference it. Undo with removeDestination.',
  removeDestination:
    'Remove destinations from a destination list. Give destinations (the values; the connector finds their entry ids by reading the list) or destinationIds (from listDestinations). Returns removedIds and, for values not on the list, notFound; fails when none of the values is on the list. On a list with more than 10,000 entries, pass destinationIds instead. Undo with addDestination.',
  createDestinationList:
    'Create an empty destination list with a name and an access type. When a list with that name and access type exists, returns it with alreadyExists true instead of creating a second one; a list with that name and another access type fails the action. When there are more than 10,000 destination lists, a list with the same name beyond the first 10,000 is not detected as already existing. A new list has no effect until an access rule references it. Returns the list id for addDestination.',
  deleteDestinationList:
    'Delete a destination list and all its entries. It cannot be undone. Returns destinationListId and the Secure Access status.',
  disconnectVpnUser:
    'End the active remote-access VPN sessions of 1 to 500 users given by email; the users can connect again. partialFailure true (HTTP 207) means some users failed: failed.usernames lists them. Confirm with listVpnSessions.',
  listVpnSessions: `List active remote-access VPN sessions (sessionId, username, deviceName, publicIp, loginTime, profileName), optionally only for given user emails. An empty list for a user after disconnectVpnUser shows the user is disconnected. ${OFFSET_PAGE}`,
  revokeDeviceTrust:
    'Revoke the certificates of one zero trust device of a user and remove the device from Secure Access. Needs userId and deviceId (from listDeviceCertificates). The device must enroll again to reconnect.',
  listDeviceCertificates:
    "List a zero trust user's enrolled devices and their certificates (devices[].deviceId, devices[].certificates[].status: active, expired or revoked). Gives the deviceId for revokeDeviceTrust.",
  listActivity: `List activity events of one type (dns, proxy or firewall) ${WINDOW}, newest first; Secure Access keeps 90 days. Optional filters: domains and threats (dns, proxy), urls (proxy), ip, identityIds, verdict, categories. ${OFFSET_PAGE}`,
  listTopThreats: `List the top threats (threat, threattype, count) in DNS and web traffic ${WINDOW}, highest first. ${OFFSET_PAGE}`,
  listTopDestinations: `List destinations by request volume (domain, count, counts, categories, rank) ${WINDOW}, highest first. ${OFFSET_PAGE}`,
  listTopIdentities: `List identities by request volume (identity, requests, counts, rank) ${WINDOW}, highest first. ${OFFSET_PAGE}`,
  listTopCategories: `List content and security categories by request volume (category id, label and type, count, rank) ${WINDOW}.`,
  getSummary: `Get aggregate counts ${WINDOW}: requests, requestsallowed, requestsblocked, domains, identities, categories, applications and files.`,
  listUsers: `List the identities known to Secure Access reports (id, label, type, deleted), optionally by search text and identity type. Use the id as identityIds in the report actions. ${OFFSET_PAGE}`,
  listAccessPolicies: `List access rules (ruleId, ruleName, ruleAction, ruleIsEnabled, ruleIsDefault, rulePriority, modifiedAt), optionally by rule name; count is the total. Read-only: shows which rules exist. ${OFFSET_PAGE}`,
  getDomainIntel:
    "Get a domain's verdict and risk: categorization.status (-1 malicious, 1 safe, 0 undetermined), security and content categories with labels, and risk.risk_score (0 to 100) with its indicators.",
  getIpIntel:
    'Get passive DNS records for an IP address (pdns: names, types, first and last seen, categories) and, for IPv4, its AS data (asn). When the AS lookup fails, asn is null and asnError says why; the passive DNS result is still returned.',
  getUrlIntel:
    "Rate a URL by its hostname: returns host and categorization (status -1 malicious, 1 safe, 0 undetermined, with security and content categories). The URL's path and query are not rated.",
} as const;
