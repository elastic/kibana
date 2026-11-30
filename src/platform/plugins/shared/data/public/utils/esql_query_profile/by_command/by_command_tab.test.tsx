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
import { setQueryProfileHeat, useQueryProfileHeat } from './query_profile_heat_store';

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

    /** What an editor would read, written where the test can see it. */
    const SharedHeat = () => {
      const shared = useQueryProfileHeat();
      return <div data-test-subj="sharedHeat">{JSON.stringify(shared)}</div>;
    };

    const renderTab = (editorQuery?: string) =>
      render(
        <EuiProvider>
          <I18nProvider>
            <ByCommandTab heat={heat} editorQuery={editorQuery} />
            <SharedHeat />
          </I18nProvider>
        </EuiProvider>
      );

    afterEach(() => act(() => setQueryProfileHeat(undefined)));

    it('is not offered when the query is not the one in the editor', () => {
      renderTab();

      expect(screen.queryByTestId('esqlQueryProfileShowOnQuery')).not.toBeInTheDocument();
    });

    it('shares the commands that took time, and takes them back', async () => {
      renderTab(query);

      await userEvent.click(screen.getByTestId('esqlQueryProfileShowOnQuery'));

      expect(JSON.parse(screen.getByTestId('sharedHeat').textContent ?? '')).toEqual({
        query,
        commands: [
          { start: 0, end: 9, share: 0.6, level: 'hot', label: '60%', operators: ['LuceneSource'] },
        ],
      });
      expect(screen.getByTestId('esqlQueryProfileShowOnQuery')).toHaveTextContent('Hide on query');

      await userEvent.click(screen.getByTestId('esqlQueryProfileShowOnQuery'));

      expect(screen.getByTestId('sharedHeat')).toBeEmptyDOMElement();
      expect(screen.getByTestId('esqlQueryProfileShowOnQuery')).toHaveTextContent('Show on query');
    });

    it('updates the shares on the editor when the profile of the shown query is taken again', async () => {
      const view = (queryHeat: QueryHeat) => (
        <EuiProvider>
          <I18nProvider>
            <ByCommandTab heat={queryHeat} editorQuery={query} />
            <SharedHeat />
          </I18nProvider>
        </EuiProvider>
      );
      const { rerender } = render(view(heat));
      await userEvent.click(screen.getByTestId('esqlQueryProfileShowOnQuery'));

      const next: QueryHeat = {
        ...heat,
        commands: [{ ...heat.commands[0], share: 0.9, operators: ['Other'] }, heat.commands[1]],
      };
      rerender(view(next));

      expect(JSON.parse(screen.getByTestId('sharedHeat').textContent ?? '')).toEqual({
        query,
        commands: [
          { start: 0, end: 9, share: 0.9, level: 'hot', label: '90%', operators: ['Other'] },
        ],
      });
    });

    it('does not put shares on the editor for a profile that was not shown', () => {
      const { rerender } = render(
        <EuiProvider>
          <I18nProvider>
            <ByCommandTab heat={heat} editorQuery={query} />
            <SharedHeat />
          </I18nProvider>
        </EuiProvider>
      );

      rerender(
        <EuiProvider>
          <I18nProvider>
            <ByCommandTab heat={{ ...heat }} editorQuery={query} />
            <SharedHeat />
          </I18nProvider>
        </EuiProvider>
      );

      expect(screen.getByTestId('sharedHeat')).toBeEmptyDOMElement();
    });

    it('offers to show it again for another query that was shown on the editor before', async () => {
      setQueryProfileHeat({ query: 'FROM other', commands: [] });
      renderTab(query);

      expect(screen.getByTestId('esqlQueryProfileShowOnQuery')).toHaveTextContent('Show on query');
    });
  });
});
