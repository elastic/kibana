/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { attributeField, resourceAttributeField } from '../otel_data';
import { SOURCE_SESSION_ID_FIELD } from '../otel_source_fields';

/**
 * Who an event is counted as: the person that `setUser()` names (`user.id`), else a visitor the SDK
 * recognises across sessions (an anonymous id), else only its session. The kinds are in the order
 * they are tried, the most lasting first.
 */
export const IDENTITY_KINDS = ['user', 'anonymous', 'session'] as const;

export type IdentityKind = (typeof IDENTITY_KINDS)[number];

/** What an event says about who it is of; a blank value says nothing. */
export interface IdentityValues {
  userId?: string | null;
  anonymousId?: string | null;
  sessionId: string;
}

export interface Identity {
  id: string;
  kind: IdentityKind;
}

const present = (value: string | null | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

/** The most lasting identity an event has: `user.id`, else the anonymous id, else the session id. */
export const resolveIdentity = ({ userId, anonymousId, sessionId }: IdentityValues): Identity => {
  const user = present(userId);
  if (user !== undefined) {
    return { id: user, kind: 'user' };
  }
  const anonymous = present(anonymousId);
  if (anonymous !== undefined) {
    return { id: anonymous, kind: 'anonymous' };
  }
  return { id: sessionId, kind: 'session' };
};

/**
 * The share of the identities that are a person or a recognised visitor, not just a session:
 * how far a count of identities can be read as a count of people. `0` without any.
 */
export const identifiedShare = (counts: Readonly<Record<IdentityKind, number>>): number => {
  const total = counts.user + counts.anonymous + counts.session;
  return total > 0 ? (counts.user + counts.anonymous) / total : 0;
};

/** What `identityEvals` reads the anonymous id from, once the SDK sends one. */
export interface IdentityEvalsOptions {
  /** The stored name of the field that holds the anonymous id. */
  anonymousIdField?: string;
}

const SOURCE_USER_ID_FIELDS = [attributeField('user.id'), resourceAttributeField('user.id')];

/**
 * The ES|QL that gives each event its `identity` and `identity_kind` (`resolveIdentity`), after
 * which a query counts, groups or samples by `identity`. Each event is resolved on its own, so an
 * event from before `setUser()` is of its session while a later one is of the user: a query that
 * counts a person once takes the identity of the session's events that have one.
 */
export const identityEvals = ({ anonymousIdField }: IdentityEvalsOptions = {}): string[] => {
  const user = `COALESCE(${SOURCE_USER_ID_FIELDS.map((field) => `TRIM(TO_STRING(${field}))`).join(
    ', '
  )})`;
  const anonymous = anonymousIdField ? `TRIM(TO_STRING(${anonymousIdField}))` : 'null';
  return [
    `| EVAL identity_user = ${user}, identity_anonymous = ${anonymous}`,
    `| EVAL identity_user = CASE(identity_user == "", null, identity_user),
          identity_anonymous = CASE(identity_anonymous == "", null, identity_anonymous)`,
    `| EVAL identity_kind = CASE(
          identity_user IS NOT NULL, "user",
          identity_anonymous IS NOT NULL, "anonymous",
          "session"
        ),
        identity = COALESCE(identity_user, identity_anonymous, TO_STRING(${SOURCE_SESSION_ID_FIELD}))`,
  ];
};
