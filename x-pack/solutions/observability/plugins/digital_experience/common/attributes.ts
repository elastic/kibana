/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { attributeField } from './otel_data';

/**
 * Where an application's own attributes are stored: `elastic.attributes.<key>` for what it passes
 * to EDOT Browser's `setAttributes()`, and `elastic.user.attributes.<key>` for the `attributes` of
 * `setUser()`.
 */
export const CUSTOM_ATTRIBUTES_PREFIX = 'elastic.attributes.';
export const USER_ATTRIBUTES_PREFIX = 'elastic.user.attributes.';

export const ATTRIBUTE_NAMESPACES = ['custom', 'user'] as const;
export type AttributeNamespace = (typeof ATTRIBUTE_NAMESPACES)[number];

/** The stored field of each namespace's attributes: its prefix under `attributes.`. */
export const ATTRIBUTE_NAMESPACE_FIELD_PREFIXES: Readonly<Record<AttributeNamespace, string>> = {
  custom: attributeField(CUSTOM_ATTRIBUTES_PREFIX),
  user: attributeField(USER_ATTRIBUTES_PREFIX),
};

/** The most attributes, and the most values of each, the attributes route lists. */
export const DEFAULT_ATTRIBUTES = 20;
export const MAX_ATTRIBUTES = 50;
export const DEFAULT_ATTRIBUTE_VALUES = 5;
export const MAX_ATTRIBUTE_VALUES = 20;

export interface ApplicationAttributeValue {
  value: string;
  /** The sessions in which the attribute has this value. */
  sessions: number;
}

/** An attribute the application sets on its telemetry, and how its sessions have it. */
export interface ApplicationAttribute {
  /** The name the application gave it, without the prefix: `brand` for `elastic.attributes.brand`. */
  key: string;
  namespace: AttributeNamespace;
  /** The stored field, which a filter or a breakdown reads it from. */
  field: string;
  /** The sessions that have the attribute. */
  sessions: number;
  /** Its most frequent values, by sessions. */
  values: ApplicationAttributeValue[];
}

export interface ApplicationAttributesResponse {
  serviceName: string;
  /** The attributes of the most sessions first. */
  attributes: ApplicationAttribute[];
}
