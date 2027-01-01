/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  checkOwnerExecuteAccess,
  matchesOwnerActivation,
  resolveOwnerActivation,
} from './owner_activation';

const owner = { profile_uid: 'profile', username: 'alice', realm: 'native' };
const params = { workflowUid: 'uid', activationId: 'activation', spaceId: 'default', owner };
const workflow = {
  workflowUid: params.workflowUid,
  spaceId: params.spaceId,
  run_as_activation_id: params.activationId,
  run_as_owner: owner,
  owner_id: owner.profile_uid,
};
const execution = {
  workflowUid: params.workflowUid,
  spaceId: params.spaceId,
  effectiveIdentity: {
    type: 'user',
    mode: 'owner',
    activationId: params.activationId,
    profileUid: owner.profile_uid,
    username: owner.username,
    realm: owner.realm,
  },
} as const;

describe('owner activation', () => {
  it('keeps the binding of a disabled, soft-deleted draft without a parsed definition', () => {
    const draft = { ...workflow, enabled: false, deleted_at: new Date(), definition: undefined };
    expect(resolveOwnerActivation(draft)).toEqual(params);
  });

  it.each([
    { spaceId: '*' },
    { spaceId: undefined },
    { managed: true },
    { owner_id: 'other' },
    { run_as_activation_id: undefined },
    { workflowUid: undefined },
  ])('rejects an unsupported or incomplete binding: %j', (patch) => {
    expect(resolveOwnerActivation({ ...workflow, ...patch })).toBeUndefined();
  });

  it('matches the original execution, not a replacement workflow or another space', () => {
    expect(matchesOwnerActivation(params, execution)).toBe(true);
    expect(matchesOwnerActivation(params, { ...execution, workflowUid: 'other' })).toBe(false);
    expect(matchesOwnerActivation(params, { ...execution, spaceId: 'other' })).toBe(false);
    expect(matchesOwnerActivation(params, { ...execution, effectiveIdentity: undefined })).toBe(
      false
    );
  });

  it.each([
    { mode: 'initiator' },
    { activationId: 'other' },
    { profileUid: 'other' },
    { username: 'other' },
    { realm: 'other' },
  ] as const)('rejects a different execution identity: %j', (patch) => {
    expect(
      matchesOwnerActivation(params, {
        ...execution,
        effectiveIdentity: { ...execution.effectiveIdentity, ...patch },
      })
    ).toBe(false);
  });

  it('distinguishes denial from an unavailable profile check', () => {
    const allowed = { allowed: new Set([owner.profile_uid]), unavailable: new Set<string>() };
    expect(checkOwnerExecuteAccess(workflow, params, allowed)).toBe('valid');
    expect(checkOwnerExecuteAccess(workflow, params, { ...allowed, allowed: new Set() })).toBe(
      'access_denied'
    );
    expect(checkOwnerExecuteAccess(workflow, params, null)).toBe('unavailable');
    expect(
      checkOwnerExecuteAccess(
        {
          owner_id: 'other',
          access_control: { access_mode: 'private', entries: [] },
        },
        params,
        allowed
      )
    ).toBe('access_denied');
  });
});
