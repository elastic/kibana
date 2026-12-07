/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { PAGE_SIZE_DEFAULT } from './constants';

const PAGE = `One page per call, ${PAGE_SIZE_DEFAULT} records unless limit is set; page with offset and limit.`;
const PENDING = 'The change is pending until deployUrlLists runs.';

export const ACTION_DESCRIPTIONS = {
  listAlerts: `Search Netskope alerts in a time range, optionally of one alertType (policy, dlp, malware, uba, Compromised Credential, watchlist) and with a Netskope query. Returns result (alert records with _id, alert_type, user, app, timestamp) and status. ${PAGE}`,
  listIncidents: `Search Netskope incidents (DLP and others) in a time range (default the last 24 hours), optionally by severity, status or matched policy. Each record has object_id (the incident id), policy, rule, severity, status, assignee, file and user. ${PAGE}`,
  updateIncident:
    'Change one field of a Netskope incident: status (new, in_progress, resolved), severity (Low, Medium, High) or assignee (an email or None). oldValue must be the current value from listIncidents; when it differs, Netskope finds no incident and the update fails. user is the email address of the Netskope user making the change.',
  listEvents: `Search Netskope events of one eventType in a time range (audit and infrastructure default to the last 24 hours): page, application or network (optional query), audit (filter with auditType; no query) or infrastructure. Returns result and status. ${PAGE}`,
  listUrlLists:
    'List Netskope policy URL lists (all, or pending 1 for lists with undeployed changes) with id, name, data.urls, data.type and pending, or read one list by listId.',
  appendToUrlList: `Add URLs to an existing Netskope URL list, keeping its entries. Returns the list with id, name, data.urls and pending. ${PENDING}`,
  updateUrlList: `Replace ALL entries of a Netskope URL list with the URLs given (the way to remove an entry); at least one URL, so a list can't be emptied. Read the current entries with listUrlLists first. Returns the list. ${PENDING}`,
  deployUrlLists:
    'Deploy ALL pending Netskope URL list changes of the tenant (edits and deletions), including pending changes by other administrators; one list alone cannot be deployed. Returns all URL lists.',
  deleteUrlList: `Delete a Netskope URL list by listId. Returns listId and deleted. ${PENDING}`,
  listScimUsers:
    'List Netskope SCIM users (id, userName, emails, active), optionally with a SCIM filter. The id is the SCIM user id. Page with startIndex and count; Netskope can return more than count, and the connector keeps the first count. totalResults is the total. On a tenant with many users the answer can exceed the response size limit of the platform and fail; narrow it with filter.',
  updateScimGroupMembership:
    'Add a user to or remove a user from a Netskope SCIM group. Reads the group, writes back the whole member list and reads the group again to confirm the change. The read and the write are not atomic, so a concurrent change to the group can be lost. Returns outcome added, removed, alreadyMember, notMember or pending (Netskope accepted the change but the group does not show it yet, with a message; run the action again to check), and memberCount.',
} as const;
