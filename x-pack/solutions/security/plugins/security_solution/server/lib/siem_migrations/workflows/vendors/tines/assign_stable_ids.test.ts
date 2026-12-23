/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TinesStoryExport } from '../../../../../../common/siem_migrations/model/vendor/workflows/tines.gen';
import { StableWorkflowIdError } from '../../util/stable_workflow_id';
import { assignStableWorkflowIds } from './assign_stable_ids';

const agent = (name: string) => ({
  type: 'Agents::HTTPRequestAgent',
  name,
  guid: `${name}-guid`,
});

const story = (
  name: string,
  guid?: string,
  extra: Partial<TinesStoryExport> = {}
): TinesStoryExport => ({
  name,
  ...(guid != null ? { guid } : {}),
  agents: [agent(name)],
  ...extra,
});

describe('assignStableWorkflowIds', () => {
  const spaceId = 'default';

  it('stores each embedded sub-story as its own item without nesting it on the parent', () => {
    const child = story('MISP query', 'child-guid');
    const parent = story('Receive alert', 'parent-guid', { send_to_stories: [child] });

    const assigned = assignStableWorkflowIds([parent], { spaceId, existing: [] });

    expect(assigned).toEqual([
      {
        story: expect.not.objectContaining({ send_to_stories: expect.anything() }),
        stableId: 'tines-default-receive-alert',
      },
      { story: child, stableId: 'tines-default-misp-query' },
    ]);
    expect(assigned[0].story.name).toBe('Receive alert');
    expect(assigned[0].story.guid).toBe('parent-guid');
  });

  it('reuses the id already stored for the same Tines guid', () => {
    const uploaded = story('Renamed triage', 'story-guid');
    const assigned = assignStableWorkflowIds([uploaded], {
      spaceId,
      existing: [{ originalWorkflowId: 'tines-default-triage', guid: 'story-guid' }],
    });

    expect(assigned).toEqual([{ story: uploaded, stableId: 'tines-default-triage' }]);
  });

  it('appends the guid when another story in the space already owns the slug', () => {
    const incoming = story('Triage', 'guid-b');
    const assigned = assignStableWorkflowIds([incoming], {
      spaceId,
      existing: [{ originalWorkflowId: 'tines-default-triage', guid: 'guid-a' }],
    });

    expect(assigned).toEqual([{ story: incoming, stableId: 'tines-default-triage-guid-b' }]);
  });

  it('keeps a renamed story id occupied so a different story cannot take it', () => {
    const renamed = story('Investigate', 'guid-a');
    const other = story('Triage', 'guid-b');
    const assigned = assignStableWorkflowIds([renamed, other], {
      spaceId,
      existing: [{ originalWorkflowId: 'tines-default-triage', guid: 'guid-a' }],
    });

    expect(assigned).toEqual([
      { story: renamed, stableId: 'tines-default-triage' },
      { story: other, stableId: 'tines-default-triage-guid-b' },
    ]);
  });

  it('rejects a guid suffix that collides with another story id', () => {
    expect(() =>
      assignStableWorkflowIds(
        [story('Triage guid-b', 'guid-c'), story('Triage', 'guid-a'), story('Triage', 'guid-b')],
        { spaceId, existing: [] }
      )
    ).toThrow(StableWorkflowIdError);
  });

  it('keeps the guid suffix when the story name already fills the id', () => {
    const storyName = 'a'.repeat(241);
    const first = story(storyName, 'guid-a');
    const second = story(storyName, 'guid-b');

    const assigned = assignStableWorkflowIds([first, second], { spaceId, existing: [] });

    expect(assigned).toHaveLength(2);
    expect(assigned[0]?.stableId).not.toBe(assigned[1]?.stableId);
    expect(assigned[1]?.stableId.endsWith('-guid-b')).toBe(true);
  });

  it('keeps one item when the same guid is uploaded twice and uses the last copy', () => {
    const first = story('Triage', 'guid-a', { description: 'first' });
    const last = story('Triage', 'guid-a', { description: 'last' });

    expect(assignStableWorkflowIds([first, last], { spaceId, existing: [] })).toEqual([
      { story: last, stableId: 'tines-default-triage' },
    ]);
  });

  it('rejects a slug collision when the incoming story has no guid', () => {
    expect(() =>
      assignStableWorkflowIds([story('Triage')], {
        spaceId,
        existing: [{ originalWorkflowId: 'tines-default-triage', guid: 'guid-a' }],
      })
    ).toThrow(StableWorkflowIdError);
  });

  it('rejects two guid-less stories that share a slug in one upload', () => {
    expect(() =>
      assignStableWorkflowIds([story('Triage'), story('Triage')], { spaceId, existing: [] })
    ).toThrow(StableWorkflowIdError);
  });
});
