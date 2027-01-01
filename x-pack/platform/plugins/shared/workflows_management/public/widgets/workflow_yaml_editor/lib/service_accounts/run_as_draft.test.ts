/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPickerPermissions, getRunAsDraft } from './run_as_draft';

describe('Run as draft', () => {
  it('replaces only the reference to an aliased scalar', () => {
    const yaml = 'name: &mode owner\nsettings:\n  run_as: *mode # keep\n';
    const draft = getRunAsDraft(yaml);
    expect(draft).toMatchObject({ mode: 'owner', broken: false });
    expect(draft.withRunAs('kibana/other')).toBe(yaml.replace('*mode', '"kibana/other"'));
  });

  it.each(['settings: { run_as: *missing }', 'name: &mode [owner]\nsettings: { run_as: *mode }'])(
    'rejects unresolved and non-scalar aliases in %s',
    (yaml) => expect(getRunAsDraft(yaml).broken).toBe(true)
  );

  it('reports disabled accounts even when the user also lacks bind permission', () => {
    expect(getPickerPermissions(undefined, undefined, false, false, true)?.service_account).toEqual(
      {
        allowed: false,
      }
    );
    expect(getPickerPermissions(undefined, undefined, true, false, true)?.service_account).toEqual({
      allowed: false,
      reason: 'needs_bind_permission',
    });
  });
});
