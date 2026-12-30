/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { selectTarget, type TargetSelectionEntity } from './target_selection';

describe('selectTarget', () => {
  it('prefers AD over Okta', () => {
    const entities: TargetSelectionEntity[] = [
      { entityId: 'user-okta', namespace: 'okta' },
      { entityId: 'user-ad', namespace: 'active_directory' },
    ];
    expect(selectTarget(entities).entityId).toBe('user-ad');
  });

  it('prefers Okta over Entra', () => {
    const entities: TargetSelectionEntity[] = [
      { entityId: 'user-entra', namespace: 'entra_id' },
      { entityId: 'user-okta', namespace: 'okta' },
    ];
    expect(selectTarget(entities).entityId).toBe('user-okta');
  });

  it('prefers Entra over an unknown namespace', () => {
    const entities: TargetSelectionEntity[] = [
      { entityId: 'user-github', namespace: 'github' },
      { entityId: 'user-entra', namespace: 'entra_id' },
    ];
    expect(selectTarget(entities).entityId).toBe('user-entra');
  });

  it('uses alphabetical entity.id as the tiebreaker in one namespace', () => {
    const entities: TargetSelectionEntity[] = [
      { entityId: 'z-user@okta', namespace: 'okta' },
      { entityId: 'a-user@okta', namespace: 'okta' },
    ];
    expect(selectTarget(entities).entityId).toBe('a-user@okta');
  });

  it('falls back to alphabetical entity.id when no known namespace is present', () => {
    const entities: TargetSelectionEntity[] = [
      { entityId: 'z-user@github', namespace: 'github' },
      { entityId: 'a-user@slack', namespace: 'slack' },
    ];
    expect(selectTarget(entities).entityId).toBe('a-user@slack');
  });

  it('does not treat a substring of a known namespace as a match', () => {
    const entities: TargetSelectionEntity[] = [
      { entityId: 'user-1', namespace: 'not_okta' },
      { entityId: 'user-2', namespace: 'active_directory_custom' },
    ];
    expect(selectTarget(entities).entityId).toBe('user-1');
  });

  it('picks Active Directory over windows/system for the SID bridge', () => {
    const entities: TargetSelectionEntity[] = [
      { entityId: 'user-windows', namespace: 'windows' },
      { entityId: 'user-ad', namespace: 'active_directory' },
      { entityId: 'user-system', namespace: 'system' },
    ];
    expect(selectTarget(entities).entityId).toBe('user-ad');
  });

  it('picks Entra over m365_defender and microsoft_365', () => {
    const entities: TargetSelectionEntity[] = [
      { entityId: 'user-defender', namespace: 'm365_defender' },
      { entityId: 'user-m365', namespace: 'microsoft_365' },
      { entityId: 'user-entra', namespace: 'entra_id' },
    ];
    expect(selectTarget(entities).entityId).toBe('user-entra');
  });

  it('picks Active Directory over crowdstrike', () => {
    const entities: TargetSelectionEntity[] = [
      { entityId: 'user-cs', namespace: 'crowdstrike' },
      { entityId: 'user-ad', namespace: 'active_directory' },
    ];
    expect(selectTarget(entities).entityId).toBe('user-ad');
  });

  describe('current id preference', () => {
    const CURRENT_ID = 'user:00u7qwer5tyui6opas7d@okta';

    // Each of these sorts before `user:00u…` alphabetically, so without the preference it would win.
    it.each([
      'user:_svc.deploy@corp.com@okta',
      'user:00abc@corp.com@okta',
      'user:000123@corp.com@okta',
      'user:-ops@corp.com@okta',
      'user:john.doe@corp.com@okta',
      'user:1password@corp.com@okta',
    ])('prefers the current id over the stale %s', (staleId) => {
      const entities: TargetSelectionEntity[] = [
        { entityId: staleId, namespace: 'okta', isCurrentId: false },
        { entityId: CURRENT_ID, namespace: 'okta', isCurrentId: true },
      ];
      expect(selectTarget(entities).entityId).toBe(CURRENT_ID);
    });

    it('falls back to alphabetical when no candidate is current', () => {
      const entities: TargetSelectionEntity[] = [
        { entityId: 'user:b@okta', namespace: 'okta', isCurrentId: false },
        { entityId: 'user:a@okta', namespace: 'okta', isCurrentId: false },
      ];
      expect(selectTarget(entities).entityId).toBe('user:a@okta');
    });

    it('falls back to alphabetical when every candidate is current', () => {
      const entities: TargetSelectionEntity[] = [
        { entityId: 'user:b@okta', namespace: 'okta', isCurrentId: true },
        { entityId: 'user:a@okta', namespace: 'okta', isCurrentId: true },
      ];
      expect(selectTarget(entities).entityId).toBe('user:a@okta');
    });

    it('falls back to alphabetical when isCurrentId is unset', () => {
      const entities: TargetSelectionEntity[] = [
        { entityId: 'user:b@okta', namespace: 'okta' },
        { entityId: 'user:a@okta', namespace: 'okta' },
      ];
      expect(selectTarget(entities).entityId).toBe('user:a@okta');
    });

    it('prefers a current id over an entity whose flag is unset', () => {
      const entities: TargetSelectionEntity[] = [
        { entityId: 'user:a@okta', namespace: 'okta' },
        { entityId: 'user:b@okta', namespace: 'okta', isCurrentId: true },
      ];
      expect(selectTarget(entities).entityId).toBe('user:b@okta');
    });

    it('falls back to alphabetical when one candidate is not current and the other is unset', () => {
      const entities: TargetSelectionEntity[] = [
        { entityId: 'user:b@okta', namespace: 'okta', isCurrentId: false },
        { entityId: 'user:a@okta', namespace: 'okta' },
      ];
      expect(selectTarget(entities).entityId).toBe('user:a@okta');
    });

    it('lets namespace priority win over the current id', () => {
      const entities: TargetSelectionEntity[] = [
        { entityId: 'user:okta-current', namespace: 'okta', isCurrentId: true },
        { entityId: 'user:ad', namespace: 'active_directory', isCurrentId: false },
      ];
      expect(selectTarget(entities).entityId).toBe('user:ad');
    });

    it('ignores the flag when no priority namespace is present', () => {
      const entities: TargetSelectionEntity[] = [
        { entityId: 'user:b@local', namespace: 'local', isCurrentId: true },
        { entityId: 'user:a@local', namespace: 'local', isCurrentId: false },
      ];
      expect(selectTarget(entities).entityId).toBe('user:a@local');
    });
  });
});
