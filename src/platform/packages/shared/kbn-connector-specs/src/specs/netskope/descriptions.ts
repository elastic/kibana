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
  appendToUrlList: `Add URLs to an existing Netskope URL list, keeping its entries. Pass the list's current name and type (data.type) from listUrlLists. Returns the list with id, name, data.urls and pending. ${PENDING}`,
  updateUrlList: `Replace ALL entries of a Netskope URL list with the URLs given (the way to remove an entry); at least one URL, so a list can't be emptied. Read the current entries, name and type (data.type) with listUrlLists first. Returns the list. ${PENDING}`,
  deployUrlLists:
    'Deploy ALL pending Netskope URL list changes of the tenant (edits and deletions), including pending changes by other administrators; one list alone cannot be deployed. Returns all URL lists.',
  deleteUrlList: `Delete a Netskope URL list by listId. Returns listId and deleted. ${PENDING}`,
  listScimUsers:
    'List Netskope SCIM users (id, userName, emails, active), optionally with a SCIM filter. The id is the SCIM user id. Page with startIndex and count; narrow with filter. totalResults is the total. Without count, on a tenant with many users the answer can exceed the response size limit of the platform and fail.',
  updateScimGroupMembership:
    'Add a user to or remove a user from a Netskope SCIM group in one call. Netskope applies the change at once; adding a user who is already in the group, or removing one who is not, succeeds without a change. Returns groupId, userId, operation and ok.',
} as const;
