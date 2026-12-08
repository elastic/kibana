/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  isAccepted,
  type LegacyOwnedService,
  type LegacyOwnershipStatus,
  type LegacyTeam,
  type OwnershipStatus,
  type ServiceOwnerResponse,
  type ServiceOwners,
  type Team,
} from '../../common/ownership';

const legacyStatus = (status: OwnershipStatus): LegacyOwnershipStatus =>
  isAccepted(status) ? 'confirmed' : 'suggested';

/**
 * A team as the older routes say it: accepted is `confirmed`, and what was dismissed is left out,
 * so the pages built before Teams and Services keep working on the same records.
 */
export const toLegacyTeam = (team: Team): LegacyTeam => ({
  ...team,
  status: legacyStatus(team.status),
  services: team.services
    .filter((owned) => owned.status !== 'dismissed')
    .map((owned): LegacyOwnedService => ({ ...owned, status: legacyStatus(owned.status) })),
});

export const toLegacyOwners = ({ service, owners }: ServiceOwners): ServiceOwnerResponse => ({
  service,
  owners: owners
    .filter((owner) => owner.status !== 'dismissed')
    .map((owner) => ({ ...owner, status: legacyStatus(owner.status) })),
});
