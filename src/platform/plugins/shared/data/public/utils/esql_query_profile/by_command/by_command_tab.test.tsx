/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { ByCommandTab } from './by_command_tab';
import type { QueryHeat } from './map_operators_to_commands';
import {
  clearQueryProfileHeat,
  setQueryProfileHeat,
  useQueryProfileHeat,
} from './query_profile_heat_store';

describe('ByCommandTab', () => {
  it('shows a command exactly as it was written, including repeated spaces inside a string', () => {
    const text = 'WHERE name == "a  b"';
    render(
      <EuiProvider>
        <I18nProvider>
          <ByCommandTab
            heat={{
              commands: [
                {
                  command: { name: 'WHERE', text, start: 0, end: text.length },
                  share: 0.5,
                  operators: [],
                },
              ],
              unattributedShare: 0,
              unattributedOperators: [],
              hasSubqueries: false,
            }}
          />
        </I18nProvider>
      </EuiProvider>
    );

    // The text matchers of the testing library collapse whitespace, so the raw text is compared.
    expect(screen.getByTestId('esqlQueryProfileCommand').textContent).toContain(text);
    // And the browser has to keep those spaces when it draws the text.
    expect(window.getComputedStyle(screen.getByText(/WHERE name ==/)).whiteSpace).toBe('pre-wrap');
  });

  describe('the time that could not be matched to a command', () => {
    const renderWith = (unattributedOperators: string[]) =>
      render(
        <EuiProvider>
          <I18nProvider>
            <ByCommandTab
              heat={{
                commands: [],
                unattributedShare: 0.71,
                unattributedOperators,
                hasSubqueries: false,
              }}
            />
          </I18nProvider>
        </EuiProvider>
      );

    it('names the operators that took the time', () => {
      renderWith(['LuceneSource', 'Project']);

      expect(screen.getByTestId('esqlQueryProfileUnattributed')).toHaveTextContent(
        '71% of the operator time could not be matched to a command. Operators with unmatched time: LuceneSource, Project.'
      );
    });

    it('names the three slowest and counts the others', () => {
      renderWith(['A', 'B', 'C', 'D', 'E']);

      expect(screen.getByTestId('esqlQueryProfileUnattributed')).toHaveTextContent(
        '71% of the operator time could not be matched to a command. Operators with unmatched time: A, B, C, and 2 more.'
      );
    });

    it('still says it when no operator can be named', () => {
      renderWith([]);

      expect(screen.getByTestId('esqlQueryProfileUnattributed')).toHaveTextContent(
        '71% of the operator time could not be matched to a command.'
      );
    });
  });

  describe('show on query', () => {
    const query = 'FROM logs | STATS c = COUNT(*)';
    const editor = { id: 'tab-a', query };
    const heat: QueryHeat = {
      commands: [
        {
          command: { name: 'FROM', text: 'FROM logs', start: 0, end: 9 },
          share: 0.6,
          operators: ['LuceneSource'],
        },
        {
          command: { name: 'STATS', text: 'STATS c = COUNT(*)', start: 12, end: 30 },
          share: 0,
          operators: [],
        },
      ],
      unattributedShare: 0,
      unattributedOperators: [],
      hasSubqueries: false,
    };

    /** What the editor of the tab would read, written where the test can see it. */
    const SharedHeat = ({ editorId }: { editorId: string }) => {
      const shared = useQueryProfileHeat(editorId);
      return <div data-test-subj={`sharedHeat-${editorId}`}>{JSON.stringify(shared)}</div>;
    };

    const renderTab = (target?: { id: string; query: string }) =>
      render(
        <EuiProvider>
          <I18nProvider>
            <ByCommandTab heat={heat} editor={target} />
            <SharedHeat editorId="tab-a" />
            <SharedHeat editorId="tab-b" />
          </I18nProvider>
        </EuiProvider>
      );

    afterEach(() =>
      act(() => {
        clearQueryProfileHeat('tab-a');
        clearQueryProfileHeat('tab-b');
      })
    );

    it('is not offered when there is no editor with this query', () => {
      renderTab();

      expect(screen.queryByTestId('esqlQueryProfileShowOnQuery')).not.toBeInTheDocument();
    });

    it('shares the commands that took time with that editor only, and takes them back', async () => {
      renderTab(editor);

      await userEvent.click(screen.getByTestId('esqlQueryProfileShowOnQuery'));

      expect(JSON.parse(screen.getByTestId('sharedHeat-tab-a').textContent ?? '')).toEqual({
        query,
        commands: [
          { start: 0, end: 9, share: 0.6, level: 'hot', label: '60%', operators: ['LuceneSource'] },
        ],
      });
      expect(screen.getByTestId('sharedHeat-tab-b')).toBeEmptyDOMElement();
      expect(screen.getByTestId('esqlQueryProfileShowOnQuery')).toHaveTextContent('Hide on query');

      await userEvent.click(screen.getByTestId('esqlQueryProfileShowOnQuery'));

      expect(screen.getByTestId('sharedHeat-tab-a')).toBeEmptyDOMElement();
      expect(screen.getByTestId('esqlQueryProfileShowOnQuery')).toHaveTextContent('Show on query');
    });

    it('offers to show the shares of this query when those of another query are on that editor', () => {
      act(() => setQueryProfileHeat('tab-a', { query: 'FROM other', commands: [] }));

      renderTab(editor);

      expect(screen.getByTestId('esqlQueryProfileShowOnQuery')).toHaveTextContent('Show on query');
    });

    it('does not say Hide for shares that are on the editor of another tab', async () => {
      const { rerender } = renderTab(editor);
      await userEvent.click(screen.getByTestId('esqlQueryProfileShowOnQuery'));

      rerender(
        <EuiProvider>
          <I18nProvider>
            <ByCommandTab heat={heat} editor={{ id: 'tab-b', query }} />
            <SharedHeat editorId="tab-a" />
            <SharedHeat editorId="tab-b" />
          </I18nProvider>
        </EuiProvider>
      );

      expect(screen.getByTestId('esqlQueryProfileShowOnQuery')).toHaveTextContent('Show on query');
    });
  });
});
