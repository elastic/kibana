/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The optional settings of an indices profile, which a project may not support. */
export type IndicesProfileField = 'oneExtraCopy' | 'prewarm' | 'pinned';

/** Whether to show each field. */
export type ProfileFieldFlags = Readonly<Record<IndicesProfileField, boolean>>;

/**
 * Hardcoded until the project's restrictions say which fields it supports. A hidden field isn't
 * shown in the form or on the details page, and isn't sent on save, so Elasticsearch applies its
 * default.
 */
export const PROFILE_FIELD_FLAGS: ProfileFieldFlags = {
  oneExtraCopy: false,
  prewarm: true,
  pinned: true,
};

/**
 * Pinned needs prewarm, so a project that doesn't support prewarm doesn't support pinned either,
 * whatever its own flag says.
 */
export const resolveProfileFieldFlags = (flags: ProfileFieldFlags): ProfileFieldFlags => ({
  ...flags,
  pinned: flags.pinned && flags.prewarm,
});

export const hasVisibleProfileFields = (flags: ProfileFieldFlags): boolean =>
  Object.values(flags).some(Boolean);

/** What Elasticsearch applies to an indices profile that leaves a field out. */
export const INDICES_FIELD_DEFAULTS = { prewarm: true, pinned: true } as const;
