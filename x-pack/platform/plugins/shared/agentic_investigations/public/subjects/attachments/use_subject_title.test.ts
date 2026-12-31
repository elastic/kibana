/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import { loadSlackEmoji } from '@kbn/slack-emoji';
import type { SubjectRowData } from './subject_title';
import { useSubjectTitle } from './use_subject_title';

jest.mock('@kbn/slack-emoji', () => ({
  ...jest.requireActual('@kbn/slack-emoji'),
  loadSlackEmoji: jest.fn(),
}));

const mockLoadSlackEmoji = loadSlackEmoji as jest.MockedFunction<typeof loadSlackEmoji>;
const slackThread: SubjectRowData = {
  type: 'slack_thread',
  id: 'team:T1/channel:C1/thread:1',
  summary: ':cloud-analytics-alert-prod: :large_orange_circle: Kibana ECH migration failed',
};

describe('useSubjectTitle', () => {
  beforeEach(() => {
    mockLoadSlackEmoji.mockReset();
  });

  it('shows the emoji of a Slack thread title once the table loads', async () => {
    mockLoadSlackEmoji.mockResolvedValue(new Map([['large_orange_circle', '🟠']]));

    const { result } = renderHook(() => useSubjectTitle(slackThread));

    // No raw shortcode while the table loads.
    expect(result.current).toBe('Kibana ECH migration failed');
    await waitFor(() => expect(result.current).toBe('🟠 Kibana ECH migration failed'));
  });

  it('keeps the shortcodes dropped when the table cannot load', async () => {
    mockLoadSlackEmoji.mockRejectedValue(new Error('chunk failed'));

    const { result } = renderHook(() => useSubjectTitle(slackThread));

    await waitFor(() => expect(mockLoadSlackEmoji).toHaveBeenCalled());
    expect(result.current).toBe('Kibana ECH migration failed');
  });

  it('leaves other titles alone without loading the table', () => {
    const { result: alert } = renderHook(() =>
      useSubjectTitle({ type: 'alert', id: 'a-1', summary: 'Rule :large_orange_circle:' })
    );
    const { result: plain } = renderHook(() =>
      useSubjectTitle({ ...slackThread, summary: 'Why is checkout slow?' })
    );
    const { result: none } = renderHook(() => useSubjectTitle(undefined));

    expect(alert.current).toBe('Rule :large_orange_circle:');
    expect(plain.current).toBe('Why is checkout slow?');
    expect(none.current).toBe('');
    expect(mockLoadSlackEmoji).not.toHaveBeenCalled();
  });
});
