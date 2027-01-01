/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 1000;

const UserIdSchema = lazySchema(() =>
  z
    .guid()
    .max(36)
    .describe(
      'Unique ID (UUID) of the Identity user, for example "a3e5bab3-9104-49cb-b4a8-3b6d3e5d0c11", as returned in `ID` by searchUsers.'
    )
);

/** Role IDs are UUIDs, written with hyphens or underscores. */
const RoleIdSchema = lazySchema(() =>
  z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{1,64}$/, 'Role IDs contain only letters, digits, "_" and "-".')
    .max(64)
    .describe('Unique ID of the role, as returned in `ID` by listRoles.')
);

/** Searches are placed inside a quoted SQL-like string: a quote or backslash would end it. */
const SearchTextSchema = lazySchema(() =>
  z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(
      /^[^'\\\u0000-\u001f]+$/,
      'The search cannot contain quotes, backslashes or control characters.'
    )
);

const PageSchema = lazySchema(() =>
  z
    .number()
    .int()
    .min(1)
    .max(100_000)
    .optional()
    .describe(
      'Page number, starting at 1 (default 1). Pass `nextPage` from the previous result to read the next page.'
    )
);

const PageSizeSchema = lazySchema(() =>
  z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .optional()
    .describe(`Page size, 1 to ${MAX_PAGE_SIZE} (default ${DEFAULT_PAGE_SIZE}).`)
);

export const UserIdInputSchema = lazySchema(() => z.object({ userId: UserIdSchema }));
export type UserIdInput = z.infer<typeof UserIdInputSchema>;

export const SearchUsersInputSchema = lazySchema(() =>
  z.object({
    search: SearchTextSchema.optional().describe(
      'Text matched anywhere in the user name, display name or email address, for example "jsmith". Omit to list all users.'
    ),
    page: PageSchema,
    pageSize: PageSizeSchema,
  })
);
export type SearchUsersInput = z.infer<typeof SearchUsersInputSchema>;

export const ListRolesInputSchema = lazySchema(() =>
  z.object({
    search: SearchTextSchema.optional().describe(
      'Text matched anywhere in the role name, for example "Restricted".'
    ),
    page: PageSchema,
    pageSize: PageSizeSchema,
  })
);
export type ListRolesInput = z.infer<typeof ListRolesInputSchema>;

export const UserRoleInputSchema = lazySchema(() =>
  z.object({ userId: UserIdSchema, roleId: RoleIdSchema })
);
export type UserRoleInput = z.infer<typeof UserRoleInputSchema>;

export const RoleIdInputSchema = lazySchema(() => z.object({ roleId: RoleIdSchema }));
export type RoleIdInput = z.infer<typeof RoleIdInputSchema>;
