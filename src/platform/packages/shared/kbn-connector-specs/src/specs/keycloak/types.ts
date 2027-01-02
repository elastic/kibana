/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

/** Size of the columns where Keycloak keeps IDs, names, event fields and required actions. */
const MAX_TEXT_LENGTH = 255;
const MAX_CREDENTIAL_ID_LENGTH = 36;
/** Keycloak reads an offset as a 32-bit integer. */
const MAX_OFFSET = 2_147_483_647;

/** Our own bounds: Keycloak documents none. */
const MAX_LIMIT = 100;
const MAX_EVENT_TYPES = 20;
const MAX_REQUIRED_ACTIONS = 50;

const DEFAULT_USER_LIMIT = 20;
const DEFAULT_GROUP_LIMIT = 100;
const DEFAULT_EVENT_LIMIT = 50;

/** An ID goes into the path of a request, where `.` and `..` would lead to another route. */
const pathId = (maxLength: number) =>
  z
    .string()
    .min(1)
    .max(maxLength)
    .refine((value) => value !== '.' && value !== '..', { message: 'Must not be . or ..' });

const userId = () =>
  pathId(MAX_TEXT_LENGTH).describe(
    'ID of the user: id in the result of listUsers. A username does not work.'
  );

const userFilter = (description: string) =>
  z.string().trim().min(1).max(MAX_TEXT_LENGTH).optional().describe(description);

const eventFilter = (description: string) =>
  z.string().min(1).max(MAX_TEXT_LENGTH).optional().describe(description);

const eventDate = (description: string) =>
  z.iso
    .datetime({ offset: true })
    .max(40)
    .optional()
    .describe(`${description} ISO 8601 with a time zone, for example 2026-12-27T08:00:00Z.`);

const page = (defaultLimit: number) => ({
  offset: z
    .int()
    .min(0)
    .max(MAX_OFFSET)
    .optional()
    .describe('How many items to skip, to read the next page. Default 0.'),
  limit: z
    .int()
    .min(1)
    .max(MAX_LIMIT)
    .default(defaultLimit)
    .describe(`How many items to return, 1 to ${MAX_LIMIT}. Default ${defaultLimit}.`),
});

export const ListUsersInputSchema = lazySchema(() =>
  z
    .object({
      username: userFilter(
        'Whole username, in upper or lower case. Give exactly one of username, email or search.'
      ),
      email: userFilter(
        'Whole email address, in upper or lower case. Give exactly one of username, email or search.'
      ),
      search: userFilter(
        'Start of the username, first name, last name or email address. Use * as a wildcard, for example *martin*. Give exactly one of username, email or search.'
      ),
      ...page(DEFAULT_USER_LIMIT),
    })
    .strict()
    .refine(
      ({ username, email, search }) =>
        [username, email, search].filter((value) => value !== undefined).length === 1,
      { message: 'Give exactly one of username, email or search.' }
    )
);
export type ListUsersInput = z.infer<typeof ListUsersInputSchema>;

export const UserIdInputSchema = lazySchema(() => z.object({ userId: userId() }).strict());
export type UserIdInput = z.infer<typeof UserIdInputSchema>;

export const GetUserGroupsInputSchema = lazySchema(() =>
  z.object({ userId: userId(), ...page(DEFAULT_GROUP_LIMIT) }).strict()
);
export type GetUserGroupsInput = z.infer<typeof GetUserGroupsInputSchema>;

export const SearchEventsInputSchema = lazySchema(() =>
  z
    .object({
      userId: eventFilter(
        'Return only the events of this user: id in the result of listUsers. A username finds nothing.'
      ),
      clientId: eventFilter(
        'Return only the events of this application: its client ID in Keycloak, for example account-console.'
      ),
      ipAddress: eventFilter('Return only the events from this IP address.'),
      types: z
        .array(z.string().min(1).max(MAX_TEXT_LENGTH).describe('Event type.'))
        .min(1)
        .max(MAX_EVENT_TYPES)
        .optional()
        .describe(
          `Return only the events of these types, 1 to ${MAX_EVENT_TYPES}, for example LOGIN, LOGIN_ERROR, LOGOUT, UPDATE_CREDENTIAL or USER_DISABLED_BY_TEMPORARY_LOCKOUT. Keycloak answers HTTP 500 to a type that it does not know.`
        ),
      dateFrom: eventDate('Return only the events at or after this time.'),
      dateTo: eventDate('Return only the events at or before this time.'),
      ...page(DEFAULT_EVENT_LIMIT),
    })
    .strict()
);
export type SearchEventsInput = z.infer<typeof SearchEventsInputSchema>;

export const RevokeSessionInputSchema = lazySchema(() =>
  z
    .object({
      sessionId: pathId(MAX_TEXT_LENGTH).describe(
        'ID of the session: id in the result of listUserSessions, or sessionId in an event.'
      ),
    })
    .strict()
);
export type RevokeSessionInput = z.infer<typeof RevokeSessionInputSchema>;

export const DeleteUserCredentialInputSchema = lazySchema(() =>
  z
    .object({
      userId: userId(),
      credentialId: pathId(MAX_CREDENTIAL_ID_LENGTH).describe(
        'ID of the credential: id in the result of listUserCredentials.'
      ),
    })
    .strict()
);
export type DeleteUserCredentialInput = z.infer<typeof DeleteUserCredentialInputSchema>;

export const SetRequiredActionsInputSchema = lazySchema(() =>
  z
    .object({
      userId: userId(),
      requiredActions: z
        .array(z.string().min(1).max(MAX_TEXT_LENGTH).describe('Name of a required action.'))
        .max(MAX_REQUIRED_ACTIONS)
        .describe(
          `The whole new list, 0 to ${MAX_REQUIRED_ACTIONS} names. An empty list removes them all. Common names: UPDATE_PASSWORD, CONFIGURE_TOTP, CONFIGURE_RECOVERY_AUTHN_CODES, webauthn-register, webauthn-register-passwordless, VERIFY_EMAIL, UPDATE_PROFILE and TERMS_AND_CONDITIONS.`
        ),
    })
    .strict()
);
export type SetRequiredActionsInput = z.infer<typeof SetRequiredActionsInputSchema>;
