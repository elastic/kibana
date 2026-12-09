/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IdentityEvent, IdentityMember, IdentitySignal } from '../../../../common/identity';
import { STATUS_KIND } from './constants';

export interface SeriesOwner {
  event: IdentityEvent;
  member: IdentityMember;
}

const isSameSeries = (member: IdentityMember, { group_hash: groupHash }: IdentitySignal): boolean =>
  member.group_hash === groupHash;

/** An event that is not inactive still holds its series: it is open, pending or of a status not classified. */
const isHolding = ({ status }: IdentityEvent): boolean => STATUS_KIND[status] !== 'inactive';

const compareStrings = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

/**
 * Orders owners: an event that holds the series (not inactive) first, then the latest `last_seen`,
 * then the newest event, then `event_id`.
 */
const compareOwners = (a: SeriesOwner, b: SeriesOwner): number => {
  if (isHolding(a.event) !== isHolding(b.event)) {
    return isHolding(a.event) ? -1 : 1;
  }
  if (a.member.last_seen !== b.member.last_seen) {
    return b.member.last_seen - a.member.last_seen;
  }
  if (a.event.created_at !== b.event.created_at) {
    return b.event.created_at - a.event.created_at;
  }
  return compareStrings(a.event.event_id, b.event.event_id);
};

/**
 * The event that holds the signal's series now. A series can be a member of several events, such as
 * a closed one it left and the one it moved to; the order of `compareOwners` picks one, whatever
 * the order of `events`.
 */
export const findSeriesOwner = ({
  signal,
  events,
}: {
  signal: IdentitySignal;
  events: readonly IdentityEvent[];
}): SeriesOwner | undefined => {
  const owners = events.flatMap((event): SeriesOwner[] => {
    const [member] = event.members
      .filter((candidate) => isSameSeries(candidate, signal))
      .sort((a, b) => b.last_seen - a.last_seen);
    return member ? [{ event, member }] : [];
  });

  return owners.sort(compareOwners)[0];
};
