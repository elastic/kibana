/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const PAGE = 'Returns one page; pass next back as nextLink to read the following page.';

export const ACTION_DESCRIPTIONS = {
  getUser:
    'Look up one PingOne user by exactly one of userId, username or email (exact match). Returns id, username, email, enabled, lifecycle.status, account.status (OK or LOCKED), account.canAuthenticate, mfaEnabled, population.id and the password state in credentialState.status (OK, NO_PASSWORD, PASSWORD_EXPIRED, PASSWORD_LOCKED_OUT, MUST_CHANGE_PASSWORD or EXTERNAL). When the password state may not be read, credentialState is null and credentialStateError says why. Use it to identify the user behind an alert and to check the user before and after a change.',
  disableUser:
    'Disable a PingOne user so the user can no longer sign on. It does not end existing sessions (revokeUserSessions does). Unlock or force a password change before disabling: PingOne refuses both for a disabled user. Returns userId and enabled. Undo with enableUser.',
  enableUser:
    'Enable a PingOne user so the user can sign on again, for example after a false positive. It does not change an account lock or the password state. Returns userId and enabled.',
  listUserSessions:
    'List the sessions PingOne holds for a user (newest first, expired ones included; PingOne documents at most 10 per user): id, createdAt, activeAt, lastSignOn.at and lastSignOn.remoteIp, browser, device and location. Use it to see where and when a user signed on, and before and after revokeUserSessions.',
  revokeUserSessions:
    'End every session PingOne holds for a user: lists the sessions and deletes each one. Tokens an application already holds can stay valid, so combine it with disableUser. Returns sessionsFound, deletedCount, deletedSessionIds and alreadyGoneSessionIds; a user with no sessions succeeds with 0.',
  forcePasswordChange:
    'Force a PingOne user to set a new password at the next sign-on. The password state becomes MUST_CHANGE_PASSWORD and the current password works until then. It also clears a password lockout, not an administrator account lock. Fails for a disabled user. Returns userId and the password status.',
  unlockUser:
    'Unlock a PingOne user: unlockType password clears a password lockout, account clears an account lock, both (default) does password then account. It does not enable a disabled user, which PingOne refuses. Returns operations (one result per unlock) and account.status; fails if any unlock failed.',
  getUserGroups: `List a PingOne user's group memberships, for example to check the access a user holds: group id, name, isExternal and type, DIRECT (removable with removeUserFromGroup) or INDIRECT (through the group's user filter). ${PAGE}`,
  addUserToGroup:
    "Add a PingOne user to a group as a direct member, for example a quarantine group. The user gets the group's roles and access. The group must be in the user's population or environment-wide. Returns userId and the membership (id, name, type). Undo with removeUserFromGroup.",
  removeUserFromGroup:
    "Remove a PingOne user's direct membership of a group. An INDIRECT membership (through the group's user filter) cannot be removed this way. Returns userId, groupId and removed. Undo with addUserToGroup.",
  listMfaDevices: `List a PingOne user's MFA devices to spot a rogue enrolment: id, type (for example SMS, EMAIL, TOTP, MOBILE, FIDO2), status (ACTIVE or ACTIVATION_REQUIRED), block.status, lock.status, nickname, displayName, phone or email and dates. Remembered browsers are in accessingDevices. ${PAGE}`,
  deleteMfaDevice:
    'Delete one MFA device of a PingOne user, for example a rogue device. It cannot be restored: the user must enrol again. Returns userId, deviceId and deleted.',
  searchAuditActivities: `Search the PingOne audit log of the environment between startTime and endTime, optionally narrowed to one of actorUserId (who acted), resourceId (what was acted on) or actionType (for example USER.ACCESS_ALLOWED). To see what a user did and what was done to the user, run two searches. A 400 asking to narrow the time range means the range is too large. Returns activities with id, recordedAt, correlationId, action, actors, resources and result. ${PAGE}`,
} as const;
