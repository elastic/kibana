/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import type { RuleResponse } from '@kbn/alerting-v2-schemas';
import { registerEpisodeDetailsExtension } from '../../episode_details_extensions';
import type { AlertEpisode } from '../../queries/episodes_query';
import { AlertEpisodeDetailsExtensionsSection } from './episode_details_extensions_section';

const baseEpisode = {
  '@timestamp': '2026-12-17T09:00:00.000Z',
  'episode.id': 'ep-1',
  'episode.status': 'active',
  'rule.id': 'rule-1',
  group_hash: 'g-1',
  series_id: 's-1',
  first_timestamp: '2026-12-17T08:50:00.000Z',
  last_timestamp: '2026-12-17T09:00:00.000Z',
  duration: 600_000,
  triggered_at: '2026-12-17T08:50:00.000Z',
  last_ack_action: null,
  last_assignee_uid: null,
  last_snooze_action: null,
  snoozed_until: null,
  last_tags: [],
  episode_data: '{}',
  severity: null,
  reason: null,
  source: null,
} as unknown as AlertEpisode;

const baseRule = {
  id: 'rule-1',
  kind: 'alert',
  enabled: true,
  metadata: { name: 'Test rule' },
  artifacts: [{ id: 'art-1', type: 'solution.view', data: { service: 'web' } }],
} as unknown as RuleResponse;

describe('AlertEpisodeDetailsExtensionsSection', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  it('rejects blank and duplicate extension ids', () => {
    expect(() => registerEpisodeDetailsExtension({ id: '   ', render: () => null })).toThrow(
      /non-empty/
    );

    cleanups.push(registerEpisodeDetailsExtension({ id: 'ext-dup', render: () => null }));
    expect(() => registerEpisodeDetailsExtension({ id: 'ext-dup', render: () => null })).toThrow(
      /already registered/
    );
  });

  it('renders only extensions whose artifactType and isApplicable match', () => {
    cleanups.push(
      registerEpisodeDetailsExtension({
        id: 'ext-matching',
        artifactType: 'solution.view',
        render: ({ episode, rule, compressed }) => (
          <div data-test-subj="extMatching">
            {episode['episode.id']}:{rule.id}:{String(Boolean(compressed))}
          </div>
        ),
      }),
      registerEpisodeDetailsExtension({
        id: 'ext-wrong-artifact',
        artifactType: 'other.view',
        render: () => <div data-test-subj="extWrongArtifact" />,
      }),
      registerEpisodeDetailsExtension({
        id: 'ext-predicate-false',
        artifactType: 'solution.view',
        isApplicable: () => false,
        render: () => <div data-test-subj="extPredicateFalse" />,
      })
    );

    render(
      <AlertEpisodeDetailsExtensionsSection episode={baseEpisode} rule={baseRule} compressed />
    );

    expect(screen.getByTestId('extMatching')).toHaveTextContent('ep-1:rule-1:true');
    expect(screen.queryByTestId('extWrongArtifact')).toBeNull();
    expect(screen.queryByTestId('extPredicateFalse')).toBeNull();
  });

  it('isolates a throwing extension and retries it on the next episode', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    cleanups.push(() => consoleError.mockRestore());
    cleanups.push(
      registerEpisodeDetailsExtension({
        id: 'ext-recovering',
        render: ({ episode }) => {
          if (episode['episode.id'] === 'ep-1') {
            throw new Error('boom');
          }
          return <div>{episode['episode.id']}</div>;
        },
      }),
      registerEpisodeDetailsExtension({
        id: 'ext-good',
        render: () => <div data-test-subj="extGood">ok</div>,
      })
    );

    const { rerender } = render(
      <AlertEpisodeDetailsExtensionsSection episode={baseEpisode} rule={baseRule} />
    );

    expect(screen.getByTestId('extGood')).toHaveTextContent('ok');

    rerender(
      <AlertEpisodeDetailsExtensionsSection
        episode={{ ...baseEpisode, 'episode.id': 'ep-2' }}
        rule={baseRule}
      />
    );
    expect(screen.getByText('ep-2')).toBeInTheDocument();
  });

  it('isolates a throwing isApplicable predicate in an error boundary', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    cleanups.push(
      registerEpisodeDetailsExtension({
        id: 'ext-bad-predicate',
        isApplicable: () => {
          throw new Error('predicate boom');
        },
        render: () => <div data-test-subj="extNever">never</div>,
      }),
      registerEpisodeDetailsExtension({
        id: 'ext-good-sibling',
        render: () => <div data-test-subj="extGoodSibling">ok</div>,
      })
    );

    render(<AlertEpisodeDetailsExtensionsSection episode={baseEpisode} rule={baseRule} />);

    expect(screen.queryByTestId('extNever')).toBeNull();
    expect(screen.getByTestId('extGoodSibling')).toHaveTextContent('ok');
    consoleError.mockRestore();
  });
});
