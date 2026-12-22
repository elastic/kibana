/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import {
  SettingsSaveBarProvider,
  useSaveBarSection,
  type SaveBarSection,
} from './settings_save_bar';

const Section = (props: SaveBarSection) => {
  const { isFailed } = useSaveBarSection(props);
  return <div data-test-subj={`section-${props.id}`}>{isFailed ? 'failed' : 'ok'}</div>;
};

const renderBar = (sections: SaveBarSection[]) =>
  render(
    <I18nProvider>
      <EuiProvider>
        <SettingsSaveBarProvider>
          {sections.map((section) => (
            <Section key={section.id} {...section} />
          ))}
        </SettingsSaveBarProvider>
      </EuiProvider>
    </I18nProvider>
  );

const section = (overrides: Partial<SaveBarSection> & Pick<SaveBarSection, 'id' | 'order'>) => ({
  dirtyCount: 0,
  canSave: true,
  save: jest.fn().mockResolvedValue(true),
  discard: jest.fn(),
  ...overrides,
});

describe('SettingsSaveBar', () => {
  it('stays hidden while nothing has unsaved changes', () => {
    renderBar([section({ id: 'a', order: 1 })]);

    expect(screen.queryByTestId('contextAiIndexSettingsSaveBar')).not.toBeInTheDocument();
  });

  it('shows one bar counting the changes of every section', () => {
    renderBar([
      section({ id: 'a', order: 1, dirtyCount: 2 }),
      section({ id: 'b', order: 2, dirtyCount: 1 }),
    ]);

    expect(screen.getAllByTestId('contextAiIndexSettingsSaveBar')).toHaveLength(1);
    expect(screen.getByTestId('contextAiIndexSettingsSaveBarCount')).toHaveTextContent(
      '3 unsaved changes'
    );
  });

  it('saves the sections in order, skipping the ones without changes', async () => {
    const calls: string[] = [];
    const save = (id: string) => jest.fn(async () => (calls.push(id), true));
    renderBar([
      section({ id: 'run_settings', order: 2, dirtyCount: 1, save: save('run_settings') }),
      section({ id: 'clean', order: 1, save: save('clean') }),
      section({ id: 'content', order: 0, dirtyCount: 1, save: save('content') }),
    ]);

    await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

    await waitFor(() => expect(calls).toEqual(['content', 'run_settings']));
  });

  it('stops at the first section that fails and marks it, leaving the rest unsaved', async () => {
    const second = jest.fn().mockResolvedValue(true);
    renderBar([
      section({ id: 'content', order: 1, dirtyCount: 1, save: jest.fn().mockResolvedValue(false) }),
      section({ id: 'run_settings', order: 2, dirtyCount: 1, save: second }),
    ]);

    await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

    await waitFor(() => expect(screen.getByTestId('section-content')).toHaveTextContent('failed'));
    expect(second).not.toHaveBeenCalled();
    expect(screen.getByTestId('section-run_settings')).toHaveTextContent('ok');
  });

  it('discards every section with changes', async () => {
    const discardA = jest.fn();
    const discardB = jest.fn();
    renderBar([
      section({ id: 'a', order: 1, dirtyCount: 1, discard: discardA }),
      section({ id: 'b', order: 2, dirtyCount: 1, discard: discardB }),
    ]);

    await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarDiscard'));

    expect(discardA).toHaveBeenCalled();
    expect(discardB).toHaveBeenCalled();
  });

  it('disables Save while a section cannot be saved', () => {
    renderBar([section({ id: 'a', order: 1, dirtyCount: 1, canSave: false })]);

    expect(screen.getByTestId('contextAiIndexSettingsSaveBarSave')).toBeDisabled();
  });
});
