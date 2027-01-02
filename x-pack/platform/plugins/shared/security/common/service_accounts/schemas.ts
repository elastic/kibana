/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SERVICE_ACCOUNT_ID_MAX_LENGTH } from '@kbn/core-security-common';
import {
  isValidUserProfileAvatarInitials,
  USER_AVATAR_MAX_INITIALS_CODE_UNITS,
} from '@kbn/user-profile-components/server';
import { lazySchema, z } from '@kbn/zod';

import {
  SERVICE_ACCOUNT_COLOR_MAX_LENGTH,
  SERVICE_ACCOUNT_COLOR_REGEX,
  SERVICE_ACCOUNT_DESCRIPTION_MAX_LENGTH,
  SERVICE_ACCOUNT_NAME_MAX_LENGTH,
  SERVICE_ACCOUNT_NAME_REGEX,
} from './constants';
import type { ServiceAccountRoleLimits } from './constants';

// The same bound Core holds a binding's account to, so an ID the API accepts can always be bound.
export const serviceAccountIdSchema = lazySchema(() =>
  z.string().max(SERVICE_ACCOUNT_ID_MAX_LENGTH)
);

/**
 * Validates the name a caller asks for. Beyond the create parameters it is also what a refused
 * create checks before naming the account in its audit event, so a rejected name never reaches the
 * log as received.
 */
export const serviceAccountNameSchema = z
  .string()
  .min(1)
  .max(SERVICE_ACCOUNT_NAME_MAX_LENGTH)
  .regex(
    SERVICE_ACCOUNT_NAME_REGEX,
    'must begin with a letter or digit and may contain only letters, digits, hyphens and underscores'
  );

/**
 * The cap applies to the raw input, before the trim, so the body limit on the route covers every
 * valid description. A blank description becomes `undefined`. UIAM refuses an empty string and
 * Elasticsearch accepts one, so Kibana never sends one to either backend.
 */
export const serviceAccountDescriptionSchema = z
  .string()
  .max(SERVICE_ACCOUNT_DESCRIPTION_MAX_LENGTH, { abort: true })
  // `.max()` counts code points; the route body cap and the UI `maxLength` assume UTF-16 code units.
  .refine((description) => description.length <= SERVICE_ACCOUNT_DESCRIPTION_MAX_LENGTH, {
    message: `Too big: expected string to have <=${SERVICE_ACCOUNT_DESCRIPTION_MAX_LENGTH} characters`,
  })
  .trim()
  .transform((description) => (description === '' ? undefined : description));

/**
 * The initials of an account's avatar: at most two visible characters, so an emoji counts as one.
 * Both backends get the same rule from Kibana. The cap on the raw input comes before the trim, so
 * the body limit on the route covers every valid value. Blank initials become `undefined`, because
 * UIAM refuses an empty string.
 */
export const serviceAccountInitialsSchema = lazySchema(() =>
  z
    .string()
    .max(USER_AVATAR_MAX_INITIALS_CODE_UNITS, { abort: true })
    .trim()
    .refine(isValidUserProfileAvatarInitials, { message: 'must be at most 2 characters' })
    .transform((initials) => (initials === '' ? undefined : initials))
);

/**
 * The color of an account's avatar, as a hex color such as `#1a2b3c` or `#abc`. The cap on the raw
 * input comes before the trim, as it does for the initials. A blank color becomes `undefined`, so
 * a cleared form field is not sent to either backend, and UIAM, which refuses an empty string, is
 * never asked to store one.
 */
export const serviceAccountColorSchema = lazySchema(() =>
  z
    .string()
    .max(SERVICE_ACCOUNT_COLOR_MAX_LENGTH, { abort: true })
    .trim()
    .refine((color) => color === '' || SERVICE_ACCOUNT_COLOR_REGEX.test(color), {
      message: 'must be a hex color such as #1a2b3c or #abc',
    })
    .transform((color) => (color === '' ? undefined : color))
);

/**
 * The role list an account is created with, held to one backend's `limits`. What Kibana reads
 * back from a backend is bounded by that backend's own limits too, but validated separately,
 * since accounts can be written there without Kibana.
 *
 * Duplicate roles are dropped first, keeping first occurrences in order, so that the limit counts
 * distinct roles on every entry point. Both backends count duplicates against their own cap before
 * dropping them, so without this a list within the limit could still be refused.
 */
export const getServiceAccountRolesSchema = ({
  maxRoles,
  maxRoleNameLength,
}: ServiceAccountRoleLimits) =>
  z.preprocess(
    // Only touches what is already an array: anything else is left for the schema to describe.
    (roles) => (Array.isArray(roles) ? Array.from(new Set(roles)) : roles),
    z.array(z.string().min(1).max(maxRoleNameLength)).min(1).max(maxRoles)
  );

/**
 * Parameters for creating a service account, with roles held to `limits`. Validated in two
 * places: the route body, and again inside the backend, since callers of the server contract never
 * pass through the route. Both use the backend's own limits.
 *
 * `roles` is required and non-empty. There is no "derive them from the creator" default: see
 * `CreateServiceAccountParams` in `@kbn/core-security-common`.
 */
export const getCreateServiceAccountParamsSchema = (limits: ServiceAccountRoleLimits) =>
  z.object({
    name: serviceAccountNameSchema,
    description: serviceAccountDescriptionSchema.optional(),
    initials: serviceAccountInitialsSchema.optional(),
    color: serviceAccountColorSchema.optional(),
    roles: getServiceAccountRolesSchema(limits),
  });
