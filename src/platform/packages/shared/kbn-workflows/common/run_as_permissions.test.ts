/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  getInitiatorTriggerRestriction,
  getRunAsPermissions,
  isInitiatorSupportedTriggerType,
  isOwner,
} from './run_as_permissions';

const creator = { username: 'alice', realm: 'native', profile_uid: 'u_alice' };
const editor = { username: 'bob', realm: 'native', profile_uid: 'u_bob' };

describe('isOwner', () => {
  it('uses the profile when available on both sides', () => {
    expect(isOwner(creator, { ...editor, profile_uid: creator.profile_uid })).toBe(true);
    expect(isOwner(creator, { ...creator, profile_uid: editor.profile_uid })).toBe(false);
  });

  it('requires both username and realm otherwise', () => {
    const withoutProfile = { username: 'alice', realm: 'native' };
    expect(isOwner(creator, withoutProfile)).toBe(true);
    expect(isOwner(withoutProfile, creator)).toBe(true);
    expect(isOwner(withoutProfile, { ...creator, realm: 'other' })).toBe(false);
    expect(isOwner(withoutProfile, editor)).toBe(false);
    expect(isOwner({ username: 'alice', realm: '' }, { username: 'alice', realm: '' })).toBe(false);
    expect(isOwner(undefined, creator)).toBe(false);
    expect(isOwner(creator, undefined)).toBe(false);
  });
});

describe('getRunAsPermissions', () => {
  const input = {
    caller: creator,
    canEdit: true,
    canBind: true,
    workflow: {
      workflowUid: 'uid',
      run_as_owner: creator,
      definition: { triggers: [{ type: 'manual' }] },
    },
  };
  const allowed = { allowed: true };
  const notOwner = { allowed: false, reason: 'not_owner' };

  it('lets the creator select either mode without bind permission when unbound', () => {
    expect(getRunAsPermissions({ ...input, canBind: false })).toEqual({
      owner: allowed,
      initiator: allowed,
      service_account: { allowed: false, reason: 'needs_bind_permission' },
    });
  });

  it('requires unbind permission only for a creator leaving a service account', () => {
    const workflow = {
      ...input.workflow,
      definition: { ...input.workflow.definition, settings: { run_as: 'kibana/scout' } },
    };
    const needsUnbind = { allowed: false, reason: 'needs_unbind_permission' };
    expect(getRunAsPermissions({ ...input, workflow, canBind: false })).toEqual({
      owner: needsUnbind,
      initiator: needsUnbind,
      service_account: { allowed: false, reason: 'needs_bind_permission' },
    });
    expect(getRunAsPermissions({ ...input, workflow })).toEqual({
      owner: allowed,
      initiator: allowed,
      service_account: allowed,
    });
    expect(getRunAsPermissions({ ...input, workflow, caller: editor }).owner).toEqual(notOwner);
  });

  it('lets another editor with bind switch away from owner mode to a service account', () => {
    const workflow = {
      ...input.workflow,
      definition: { ...input.workflow.definition, settings: { run_as: 'owner' } },
    };
    expect(getRunAsPermissions({ ...input, workflow, caller: editor })).toEqual({
      owner: notOwner,
      initiator: notOwner,
      service_account: allowed,
    });
  });

  it.each([creator, editor])('requires edit access even with bind permission (%s)', (caller) => {
    const result = getRunAsPermissions({ ...input, caller, canEdit: false });
    expect(Object.values(result).every(({ allowed: canSelect }) => !canSelect)).toBe(true);
  });

  it.each([undefined, { username: 'alice', realm: 'native' }])(
    'does not grant user modes without a stored owner profile (%s)',
    (owner) => {
      const noProfile = { allowed: false, reason: 'owner_has_no_profile' };
      expect(getRunAsPermissions({ ...input, workflow: { run_as_owner: owner } })).toEqual({
        owner: noProfile,
        initiator: noProfile,
        service_account: allowed,
      });
    }
  );

  it('lets the legacy ACL owner_id opt in when run_as_owner is absent on a non-user-mode workflow', () => {
    const legacy = {
      workflowUid: 'uid',
      owner_id: creator.profile_uid,
      definition: { triggers: [{ type: 'manual' }] },
    };
    expect(getRunAsPermissions({ ...input, workflow: legacy, canBind: false })).toEqual({
      owner: allowed,
      initiator: allowed,
      service_account: { allowed: false, reason: 'needs_bind_permission' },
    });
    expect(getRunAsPermissions({ ...input, workflow: legacy, caller: editor })).toEqual({
      owner: notOwner,
      initiator: notOwner,
      service_account: allowed,
    });
    // Never falls back when the workflow is already in a user mode with missing run_as_owner.
    const corruptOwner = {
      workflowUid: 'uid',
      owner_id: creator.profile_uid,
      definition: { settings: { run_as: 'owner' }, triggers: [{ type: 'manual' }] },
    };
    const noProfile = { allowed: false, reason: 'owner_has_no_profile' };
    expect(getRunAsPermissions({ ...input, workflow: corruptOwner })).toEqual({
      owner: noProfile,
      initiator: noProfile,
      service_account: allowed,
    });
    expect(
      getRunAsPermissions({
        ...input,
        workflow: { workflowUid: 'uid', owner_id: creator.profile_uid, definition: null },
        savedRunAs: 'owner',
      })
    ).toEqual({
      owner: noProfile,
      initiator: noProfile,
      service_account: allowed,
    });
  });

  it('disables user modes with missing_workflow_uid when workflowUid is absent', () => {
    const missingUid = { allowed: false, reason: 'missing_workflow_uid' };
    expect(
      getRunAsPermissions({
        ...input,
        workflow: {
          run_as_owner: creator,
          definition: { triggers: [{ type: 'manual' }] },
        },
      })
    ).toEqual({
      owner: missingUid,
      initiator: missingUid,
      service_account: allowed,
    });
    expect(
      getRunAsPermissions({
        ...input,
        workflow: {
          owner_id: creator.profile_uid,
          definition: { triggers: [{ type: 'manual' }] },
        },
      })
    ).toEqual({
      owner: missingUid,
      initiator: missingUid,
      service_account: allowed,
    });
  });

  it('allows Initiator for a form trigger alongside manual', () => {
    const workflow = {
      ...input.workflow,
      definition: { triggers: [{ type: 'manual' }, { type: 'form' }] },
    };
    expect(getRunAsPermissions({ ...input, workflow })).toEqual({
      owner: allowed,
      initiator: allowed,
      service_account: allowed,
    });
  });

  it.each([
    ['scheduled', 'has_schedule'],
    ['cases.updated', 'has_event_trigger'],
    ['alert', 'has_alert_action'],
  ])('restricts only Initiator for a %s trigger', (type, reason) => {
    const definition = { triggers: [{ type: 'manual' }, { type }] };
    const workflow = { ...input.workflow, definition };
    expect(getRunAsPermissions({ ...input, workflow })).toEqual({
      owner: allowed,
      initiator: { allowed: false, reason },
      service_account: allowed,
    });
    expect(getRunAsPermissions({ ...input, workflow, caller: editor }).initiator).toEqual(notOwner);
  });

  it('classifies trigger compatibility consistently for Initiator', () => {
    expect(isInitiatorSupportedTriggerType('manual')).toBe(true);
    expect(isInitiatorSupportedTriggerType('form')).toBe(true);
    expect(isInitiatorSupportedTriggerType('page')).toBe(false);
    expect(getInitiatorTriggerRestriction([{ type: 'manual' }, { type: 'form' }])).toBeUndefined();
    expect(getInitiatorTriggerRestriction([{ type: 'manual' }, { type: 'page' }])).toBe(
      'has_event_trigger'
    );
    expect(getInitiatorTriggerRestriction([{ type: 'manual' }, null])).toBe('has_event_trigger');
    expect(getInitiatorTriggerRestriction([{ type: 'alert' }, { type: 'scheduled' }])).toBe(
      'has_schedule'
    );
  });
});
