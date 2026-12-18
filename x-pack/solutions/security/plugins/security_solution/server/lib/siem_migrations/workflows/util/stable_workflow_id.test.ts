/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { StableWorkflowIdError, getStableWorkflowId } from './stable_workflow_id';

describe('getStableWorkflowId', () => {
  it('should build the id from vendor, space and story name', () => {
    expect(
      getStableWorkflowId({ vendor: 'tines', spaceId: 'default', storyName: 'Analyze IP Address' })
    ).toBe('tines-default-analyze-ip-address');
  });

  it('should return the same id for the same story every time', () => {
    const params = {
      vendor: 'tines',
      spaceId: 'default',
      storyName: 'Analyze IP Address',
    } as const;
    expect(getStableWorkflowId(params)).toBe(getStableWorkflowId(params));
  });

  it('should slugify a space id that contains underscores', () => {
    expect(getStableWorkflowId({ vendor: 'tines', spaceId: 'soc_team', storyName: 'Triage' })).toBe(
      'tines-soc-team-triage'
    );
  });

  it('should append the guid when asked to disambiguate a slug collision', () => {
    expect(
      getStableWorkflowId({
        vendor: 'tines',
        spaceId: 'default',
        storyName: 'Triage',
        guid: 'AbC123',
        withGuid: true,
      })
    ).toBe('tines-default-triage-abc123');
  });

  it('should fall back to the guid when the story name has no slug characters', () => {
    expect(
      getStableWorkflowId({
        vendor: 'tines',
        spaceId: 'default',
        storyName: '分析',
        guid: 'abc123',
      })
    ).toBe('tines-default-abc123');
  });

  it('should stay within the workflow id length limit', () => {
    expect(
      getStableWorkflowId({ vendor: 'tines', spaceId: 'default', storyName: 'a'.repeat(600) })
        .length
    ).toBeLessThanOrEqual(255);
  });

  it('should reject a story name that cannot form a slug when no guid is available', () => {
    expect(() =>
      getStableWorkflowId({ vendor: 'tines', spaceId: 'default', storyName: '分析' })
    ).toThrow(StableWorkflowIdError);
  });
});
