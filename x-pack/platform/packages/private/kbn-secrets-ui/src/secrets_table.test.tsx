/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import type { SecretMetadata } from '@kbn/secrets';
import type { UserProfile } from '@kbn/user-profile-components';
import { SecretsTable } from './secrets_table';
import { createSecretsApiMock, createSecretsUiWrapper } from './test_helpers';

const createSecret = (changes: Partial<SecretMetadata> & Pick<SecretMetadata, 'name'>) => ({
  createdBy: null,
  createdAt: '2026-11-30T10:00:00.000Z',
  updatedBy: null,
  updatedAt: '2026-11-30T10:00:00.000Z',
  ...changes,
});

const JANE_PROFILE_ID = 'u_jane_0';
const ALEX_PROFILE_ID = 'u_alex_0';

const jane: UserProfile = {
  uid: JANE_PROFILE_ID,
  enabled: true,
  user: { username: 'jdoe', full_name: 'Jane Doe' },
  data: {},
};

const alex: UserProfile = {
  uid: ALEX_PROFILE_ID,
  enabled: true,
  user: { username: 'asmith', full_name: 'Alex Smith' },
  data: {},
};

const githubToken = createSecret({
  name: 'github_token',
  description: 'Used by the CI workflows',
  createdBy: ALEX_PROFILE_ID,
  updatedBy: JANE_PROFILE_ID,
});
const slackToken = createSecret({ name: 'slack_token', description: 'Posts to the chat' });

const renderTable = ({
  secrets = [githubToken, slackToken],
  userProfiles = [jane, alex],
  dateFormat,
}: { secrets?: SecretMetadata[]; userProfiles?: UserProfile[]; dateFormat?: string } = {}) => {
  const { Wrapper, bulkGet } = createSecretsUiWrapper({
    api: createSecretsApiMock(),
    userProfiles,
    dateFormat,
  });
  const onCreate = jest.fn();
  const onEdit = jest.fn();
  const onDelete = jest.fn();
  render(
    <SecretsTable secrets={secrets} onCreate={onCreate} onEdit={onEdit} onDelete={onDelete} />,
    {
      wrapper: Wrapper,
    }
  );
  return { bulkGet, onCreate, onEdit, onDelete };
};

const getRowNames = () =>
  screen
    .getAllByTestId('secretEditAction')
    .map((button) => button.closest('tr')?.textContent ?? '');

describe('SecretsTable', () => {
  it('lists the name and the description of each secret, sorted by name', () => {
    renderTable({ secrets: [slackToken, githubToken] });

    const rows = getRowNames();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('github_token');
    expect(rows[0]).toContain('Used by the CI workflows');
    expect(rows[1]).toContain('slack_token');
  });

  it('shows when the secret was last updated in the date format of the user', async () => {
    renderTable({ secrets: [slackToken], dateFormat: 'YYYY/MM/DD' });

    await userEvent.hover(screen.getByTestId('secretUpdatedAt'));

    expect(await screen.findByRole('tooltip')).toHaveTextContent('2026/11/30');
  });

  describe('the authors', () => {
    it('shows who created the secret and who updated it last', async () => {
      renderTable({ secrets: [githubToken] });

      const row = screen.getByRole('row', { name: /github_token/ });
      expect(await within(row).findByText('Alex Smith')).toBeInTheDocument();
      expect(within(row).getByText('Jane Doe')).toBeInTheDocument();
    });

    it('shows a dash for a change without a profile, such as one made with an API key', () => {
      renderTable({ secrets: [slackToken] });

      expect(screen.getAllByText('—')).toHaveLength(2);
    });

    it('does not look up profiles when no secret has an author', () => {
      const { bulkGet } = renderTable({ secrets: [slackToken] });

      expect(bulkGet).not.toHaveBeenCalled();
    });

    it('looks up the creators as well as the last editors', async () => {
      const { bulkGet } = renderTable({ secrets: [githubToken] });

      await screen.findByText('Alex Smith');
      expect(bulkGet).toHaveBeenCalledWith({
        uids: new Set([ALEX_PROFILE_ID, JANE_PROFILE_ID]),
        dataPath: 'avatar',
      });
    });

    it('says so when the profile of an author cannot be found', async () => {
      renderTable({ secrets: [githubToken], userProfiles: [] });

      expect(await screen.findAllByText('Unknown user')).toHaveLength(2);
    });
  });

  describe('search', () => {
    it('matches the name and the description', async () => {
      renderTable();
      const search = screen.getByTestId('secretsSearch');

      await userEvent.type(search, 'github');
      expect(getRowNames()).toHaveLength(1);
      expect(getRowNames()[0]).toContain('github_token');

      await userEvent.clear(search);
      await userEvent.type(search, 'chat');
      expect(getRowNames()).toHaveLength(1);
      expect(getRowNames()[0]).toContain('slack_token');
    });

    it('does not match what the table does not show, such as the id of a profile', async () => {
      renderTable();

      await userEvent.type(screen.getByTestId('secretsSearch'), JANE_PROFILE_ID);

      expect(screen.queryByTestId('secretEditAction')).not.toBeInTheDocument();
    });
  });

  describe('actions', () => {
    it('creates a secret', async () => {
      const { onCreate } = renderTable();

      await userEvent.click(screen.getByTestId('secretCreateButton'));

      expect(onCreate).toHaveBeenCalledTimes(1);
    });

    it('edits the secret of the row', async () => {
      const { onEdit } = renderTable();
      const row = screen.getByRole('row', { name: /slack_token/ });

      await userEvent.click(within(row).getByTestId('secretEditAction'));

      expect(onEdit).toHaveBeenCalledWith(slackToken, expect.anything());
    });

    it('deletes the secret of the row', async () => {
      const { onDelete } = renderTable();
      const row = screen.getByRole('row', { name: /github_token/ });

      await userEvent.click(within(row).getByTestId('secretDeleteAction'));

      expect(onDelete).toHaveBeenCalledWith(githubToken, expect.anything());
    });
  });
});
