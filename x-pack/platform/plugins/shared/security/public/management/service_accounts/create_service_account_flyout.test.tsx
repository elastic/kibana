/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

import { renderWithI18n } from '@kbn/test-jest-helpers';
import { getUserAvatarColor } from '@kbn/user-profile-components';

import { CreateServiceAccountFlyout } from './create_service_account_flyout';
import { getServiceAccountAvatarInitials } from './service_account_avatar';
import { SERVICE_ACCOUNT_COLOR_REGEX } from '../../../common/service_accounts/constants';

const account = { id: 'account-id', name: 'workflow-runner', roles: ['workflow_reader'] };
// What the form shows for a name until the person edits a field, computed as the form computes it.
const derivedFor = (name: string) => ({
  initials: getServiceAccountAvatarInitials(name),
  color: getUserAvatarColor({ username: name }),
});
const httpError = (status?: number) =>
  Object.assign(new Error('Request failed'), {
    name: 'HttpFetchError',
    request: {},
    response: status ? { status } : undefined,
    body: { message: 'Backend unavailable' },
  });

const renderFlyout = async (error: Error) => {
  const create = jest.fn().mockRejectedValueOnce(error).mockResolvedValue(account);
  const onError = jest.fn();
  const onCreated = jest.fn();
  const onClose = jest.fn();
  renderWithI18n(
    <EuiProvider>
      <CreateServiceAccountFlyout
        isServerless={false}
        serviceAccountsAPIClient={{ create }}
        rolesAPIClient={{
          getRoles: jest.fn().mockResolvedValue([
            {
              name: 'workflow_reader',
              elasticsearch: { cluster: [], indices: [], run_as: [] },
              kibana: [],
              metadata: {},
            },
          ]),
        }}
        onClose={onClose}
        onCreated={onCreated}
        onError={onError}
      />
    </EuiProvider>
  );
  const roles = screen.getByRole('combobox', { name: 'Set privileges' });
  await waitFor(() => expect(roles).toBeEnabled());
  fireEvent.change(screen.getByTestId('serviceAccountNameInput'), {
    target: { value: account.name },
  });
  fireEvent.change(screen.getByTestId('createServiceAccountDescription'), {
    target: { value: 'Reads investigation events.' },
  });
  fireEvent.click(roles);
  fireEvent.click(await screen.findByTestId('roleOption-workflow_reader'));
  fireEvent.keyDown(roles, { key: 'Escape' });
  await act(async () => {
    fireEvent.click(screen.getByTestId('createServiceAccountSubmit'));
  });
  return { create, onError, onCreated, onClose };
};

describe('CreateServiceAccountFlyout errors', () => {
  jest.setTimeout(30_000);

  it.each([
    ['forbidden request', httpError(403)],
    ['not found', httpError(404)],
    ['too many requests', httpError(429)],
    ['server error', httpError(500)],
    ['unavailable backend', httpError(503)],
    ['HTTP fetch error without a response', httpError()],
    ['network error', new Error('fetch failed')],
  ])('reports %s through onError and keeps the form ready for retry', async (_, error) => {
    const { create, onError, onCreated, onClose } = await renderFlyout(error);

    await waitFor(() =>
      expect(onError).toHaveBeenCalledWith(error, 'Unable to create "workflow-runner"')
    );
    expect(onError).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Please address the highlighted errors.')).not.toBeInTheDocument();
    expect(screen.getByTestId('serviceAccountNameInput')).toHaveValue(account.name);
    expect(screen.getByTestId('createServiceAccountDescription')).toHaveValue(
      'Reads investigation events.'
    );
    expect(screen.getByTestId('serviceAccountRolesSelector')).toHaveTextContent('workflow_reader');
    expect(screen.getByTestId('createServiceAccountSubmit')).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('createServiceAccountSubmit'));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(account));
    expect(create).toHaveBeenCalledTimes(2);
    expect(create).toHaveBeenLastCalledWith({
      name: account.name,
      roles: account.roles,
      description: 'Reads investigation events.',
      ...derivedFor(account.name),
    });
  });

  it.each([400, 409])('keeps an HTTP %s error in the form', async (status) => {
    const { onError, onCreated, onClose } = await renderFlyout(httpError(status));

    expect(await screen.findByText('Backend unavailable')).toBeVisible();
    expect(screen.getByText('Please address the highlighted errors.')).toBeVisible();
    expect(screen.getByTestId('createServiceAccountSubmit')).toBeEnabled();
    expect(onError).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('CreateServiceAccountFlyout avatar', () => {
  jest.setTimeout(30_000);

  const renderForm = async () => {
    const create = jest.fn().mockResolvedValue(account);
    renderWithI18n(
      <EuiProvider>
        <CreateServiceAccountFlyout
          isServerless={false}
          serviceAccountsAPIClient={{ create }}
          rolesAPIClient={{
            getRoles: jest.fn().mockResolvedValue([
              {
                name: 'workflow_reader',
                elasticsearch: { cluster: [], indices: [], run_as: [] },
                kibana: [],
                metadata: {},
              },
            ]),
          }}
          onClose={jest.fn()}
          onCreated={jest.fn()}
          onError={jest.fn()}
        />
      </EuiProvider>
    );
    const roles = screen.getByRole('combobox', { name: 'Set privileges' });
    await waitFor(() => expect(roles).toBeEnabled());
    fireEvent.change(screen.getByTestId('serviceAccountNameInput'), {
      target: { value: 'night-operator' },
    });
    fireEvent.click(roles);
    fireEvent.click(await screen.findByTestId('roleOption-workflow_reader'));
    fireEvent.keyDown(roles, { key: 'Escape' });
    // Lets the roles popover finish closing before a test acts on the form.
    await act(async () => {});
    return { create };
  };

  const type = (testSubj: string, value: string) =>
    fireEvent.change(screen.getByTestId(testSubj), { target: { value } });

  // `EuiColorPicker` appends the test subject to its own, so `getByTestId` cannot match it.
  const colorInput = () =>
    document.querySelector<HTMLInputElement>('input[data-test-subj~="serviceAccountColorInput"]')!;

  const typeColor = async (value: string) => {
    await act(async () => {
      fireEvent.change(colorInput(), { target: { value } });
    });
  };

  const submit = async () => {
    await act(async () => {
      fireEvent.click(screen.getByTestId('createServiceAccountSubmit'));
    });
  };

  const preview = () => screen.getByTestId('serviceAccountAvatarPreview');

  it('sends the typed initials, trimmed, and color', async () => {
    const { create } = await renderForm();

    type('serviceAccountInitialsInput', ' AZ ');
    await typeColor('#1a2b3c');
    await submit();

    expect(create).toHaveBeenCalledWith({
      name: 'night-operator',
      roles: ['workflow_reader'],
      initials: 'AZ',
      color: '#1a2b3c',
    });
  });

  it.each(['🙂', '🙂🙃', '👍🏽'])('accepts %s as initials', async (initials) => {
    const { create } = await renderForm();

    type('serviceAccountInitialsInput', initials);
    await submit();

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ initials }));
  });

  it('accepts a three digit color', async () => {
    const { create } = await renderForm();

    await typeColor('#ABC');
    await submit();

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ color: '#ABC' }));
  });

  describe('defaults from the name', () => {
    const night = derivedFor('night-operator');
    // Names the checks below move between. Their defaults differ, so a field that follows the
    // name visibly changes.
    const alpha = { name: 'alpha', ...derivedFor('alpha') };
    const bravo = { name: 'bravo', ...derivedFor('bravo') };

    it('has defaults that differ between the names these tests use', () => {
      expect(alpha.initials).not.toBe(bravo.initials);
      expect(alpha.color).not.toBe(bravo.color);
    });

    it('fills Initials with capitals, one for each of the first two words of the name', async () => {
      await renderForm();

      // `renderForm` typed `night-operator`.
      expect(screen.getByTestId('serviceAccountInitialsInput')).toHaveValue('NO');
      type('serviceAccountNameInput', 'night_operator');
      expect(screen.getByTestId('serviceAccountInitialsInput')).toHaveValue('NO');
      type('serviceAccountNameInput', 'ops');
      expect(screen.getByTestId('serviceAccountInitialsInput')).toHaveValue('O');
    });

    it('fills Initials and Color with the defaults for the name, as it is typed', async () => {
      await renderForm();

      expect(screen.getByTestId('serviceAccountInitialsInput')).toHaveValue(night.initials);
      expect(colorInput()).toHaveValue(night.color);
    });

    it('leaves both fields empty until there is a name', async () => {
      await renderForm();

      type('serviceAccountNameInput', '   ');

      expect(screen.getByTestId('serviceAccountInitialsInput')).toHaveValue('');
      expect(colorInput()).toHaveValue('');
    });

    it('has no placeholder, since both fields are required and filled', async () => {
      await renderForm();

      expect(screen.getByTestId('serviceAccountInitialsInput')).not.toHaveAttribute('placeholder');
      type('serviceAccountInitialsInput', '');
      await typeColor('');
      expect(screen.getByTestId('serviceAccountInitialsInput')).not.toHaveAttribute('placeholder');
      expect(colorInput().getAttribute('placeholder') ?? '').not.toMatch(/#/);
    });

    it('follows further changes to the name', async () => {
      await renderForm();

      type('serviceAccountNameInput', alpha.name);
      expect(screen.getByTestId('serviceAccountInitialsInput')).toHaveValue(alpha.initials);
      expect(colorInput()).toHaveValue(alpha.color);

      type('serviceAccountNameInput', bravo.name);
      expect(screen.getByTestId('serviceAccountInitialsInput')).toHaveValue(bravo.initials);
      expect(colorInput()).toHaveValue(bravo.color);
    });

    it('stops filling Initials once it is edited, while Color keeps following the name', async () => {
      await renderForm();

      type('serviceAccountInitialsInput', 'AZ');
      type('serviceAccountNameInput', bravo.name);

      expect(screen.getByTestId('serviceAccountInitialsInput')).toHaveValue('AZ');
      expect(colorInput()).toHaveValue(bravo.color);
    });

    it('stops filling Color once it is edited, while Initials keeps following the name', async () => {
      await renderForm();

      await typeColor('#1A2B3C');
      type('serviceAccountNameInput', bravo.name);

      expect(colorInput()).toHaveValue('#1A2B3C');
      expect(screen.getByTestId('serviceAccountInitialsInput')).toHaveValue(bravo.initials);
    });

    describe('Randomize', () => {
      afterEach(() => {
        jest.restoreAllMocks();
      });

      it('sets Color to a valid hex color, and Color stops following the name', async () => {
        jest.spyOn(Math, 'random').mockReturnValue(0.5);
        await renderForm();
        expect(colorInput()).toHaveValue(night.color);

        fireEvent.click(screen.getByTestId('serviceAccountColorRandomize'));

        // `getRandomColor` turns 0.5 into `#7fffff`, which the picker shows in capitals.
        expect(colorInput()).toHaveValue('#7FFFFF');
        expect(colorInput().value).toMatch(SERVICE_ACCOUNT_COLOR_REGEX);
        expect(screen.queryByText('Enter a valid HEX color code.')).not.toBeInTheDocument();

        type('serviceAccountNameInput', bravo.name);
        expect(colorInput()).toHaveValue('#7FFFFF');
      });

      it('leaves Initials following the name', async () => {
        jest.spyOn(Math, 'random').mockReturnValue(0.5);
        await renderForm();

        fireEvent.click(screen.getByTestId('serviceAccountColorRandomize'));
        type('serviceAccountNameInput', bravo.name);

        expect(screen.getByTestId('serviceAccountInitialsInput')).toHaveValue(bravo.initials);
      });

      it('sends the random color', async () => {
        jest.spyOn(Math, 'random').mockReturnValue(0.5);
        const { create } = await renderForm();

        fireEvent.click(screen.getByTestId('serviceAccountColorRandomize'));
        await submit();

        expect(create).toHaveBeenCalledWith({
          name: 'night-operator',
          roles: ['workflow_reader'],
          initials: night.initials,
          color: '#7fffff',
        });
      });

      it('fills Color again after it was cleared', async () => {
        jest.spyOn(Math, 'random').mockReturnValue(0.5);
        await renderForm();

        await typeColor('');
        expect(colorInput()).toHaveValue('');
        fireEvent.click(screen.getByTestId('serviceAccountColorRandomize'));

        expect(colorInput()).toHaveValue('#7FFFFF');
      });
    });

    it('does not fill a field again after the person clears it', async () => {
      await renderForm();

      type('serviceAccountInitialsInput', '');
      await typeColor('');
      type('serviceAccountNameInput', bravo.name);

      expect(screen.getByTestId('serviceAccountInitialsInput')).toHaveValue('');
      expect(colorInput()).toHaveValue('');
    });

    it('sends the values the fields show when they are untouched', async () => {
      const { create } = await renderForm();

      await submit();

      expect(create).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledWith({
        name: 'night-operator',
        roles: ['workflow_reader'],
        ...night,
      });
    });

    it('sends the defaults for the name it was last given', async () => {
      const { create } = await renderForm();

      type('serviceAccountNameInput', bravo.name);
      await submit();

      expect(create).toHaveBeenCalledWith({
        name: bravo.name,
        roles: ['workflow_reader'],
        initials: bravo.initials,
        color: bravo.color,
      });
    });

    it.each([
      ['cleared', ''],
      ['blank', '   '],
    ])('shows `Add initials` and blocks submit when Initials is %s', async (_, value) => {
      const { create } = await renderForm();

      type('serviceAccountInitialsInput', value);
      expect(screen.queryByText('Add initials')).not.toBeInTheDocument();
      fireEvent.blur(screen.getByTestId('serviceAccountInitialsInput'));

      expect(await screen.findByText('Add initials')).toBeVisible();
      expect(screen.getByTestId('createServiceAccountSubmit')).toBeDisabled();
      await submit();
      expect(create).not.toHaveBeenCalled();
    });

    it('shows `Select a color.` and blocks submit when Color is cleared', async () => {
      const { create } = await renderForm();

      await typeColor('');
      expect(screen.queryByText('Select a color.')).not.toBeInTheDocument();
      await act(async () => {
        fireEvent.blur(colorInput());
      });

      expect(await screen.findByText('Select a color.')).toBeVisible();
      expect(screen.getByTestId('createServiceAccountSubmit')).toBeDisabled();
      await submit();
      expect(create).not.toHaveBeenCalled();
    });

    it('shows both required errors when the form is submitted without a blur', async () => {
      const { create } = await renderForm();

      type('serviceAccountInitialsInput', '');
      await typeColor('');
      // The submit button is disabled by now, so submit the way Enter in a field does.
      await act(async () => {
        fireEvent.submit(screen.getByTestId('createServiceAccountFlyout').querySelector('form')!);
      });

      expect(screen.getByText('Add initials')).toBeVisible();
      expect(screen.getByText('Select a color.')).toBeVisible();
      expect(create).not.toHaveBeenCalled();
    });

    it('does not report the empty fields while there is no name', async () => {
      await renderForm();

      type('serviceAccountNameInput', '');
      fireEvent.blur(screen.getByTestId('serviceAccountInitialsInput'));
      await act(async () => {
        fireEvent.blur(colorInput());
      });
      await submit();

      expect(screen.getByTestId('createServiceAccountSubmit')).toBeDisabled();
      expect(screen.queryByText('Add initials')).not.toBeInTheDocument();
      expect(screen.queryByText('Select a color.')).not.toBeInTheDocument();
    });

    it('lets the account be created again once a cleared field is filled', async () => {
      const { create } = await renderForm();

      type('serviceAccountInitialsInput', '');
      await typeColor('');
      expect(screen.getByTestId('createServiceAccountSubmit')).toBeDisabled();
      type('serviceAccountInitialsInput', 'AZ');
      expect(screen.getByTestId('createServiceAccountSubmit')).toBeDisabled();
      await typeColor('#1a2b3c');
      await submit();

      expect(create).toHaveBeenCalledWith({
        name: 'night-operator',
        roles: ['workflow_reader'],
        initials: 'AZ',
        color: '#1a2b3c',
      });
    });

    it('has no button that clears the color', async () => {
      await renderForm();

      await typeColor('#1a2b3c');

      const colorRow = colorInput().closest<HTMLElement>('.euiFormRow')!;
      expect(within(colorRow).queryByRole('button', { name: /clear/i })).not.toBeInTheDocument();
    });

    it('previews the default avatar for a field the person cleared', async () => {
      await renderForm();
      const background = () =>
        window.getComputedStyle(preview().querySelector('[role="img"]')!).backgroundColor;
      const withDefaults = background();

      type('serviceAccountInitialsInput', 'AZ');
      await typeColor('#1a2b3c');
      expect(preview()).toHaveTextContent('AZ');
      expect(background()).toBe('rgb(26, 43, 60)');

      type('serviceAccountInitialsInput', '');
      await typeColor('');
      expect(preview()).toHaveTextContent(night.initials);
      expect(background()).toBe(withDefaults);
    });
  });

  it('gives the avatar fields the gap that form rows have, above and below', async () => {
    await renderForm();

    // jsdom does not compute logical properties, so read the rule Emotion generated for the group.
    const classes = Array.from(screen.getByTestId('serviceAccountAvatarFields').classList);
    const rules = Array.from(document.querySelectorAll('style'))
      .map((style) => style.textContent ?? '')
      .join('\n');
    const groupRule = classes
      .map((className) => new RegExp(`\\.${className}\\{([^}]*)\\}`).exec(rules)?.[1] ?? '')
      .join(';');

    // The gap `EuiFormRow`s have between them is `euiTheme.size.base`, 16px.
    expect(groupRule).toMatch(/margin-block:\s*16px/);
  });

  it('marks only the description as optional', async () => {
    await renderForm();

    expect(screen.getAllByText(/\(optional\)/i)).toHaveLength(1);
    expect(screen.getByText('Description (optional)')).toBeInTheDocument();
    expect(screen.getByText('Initials')).toBeInTheDocument();
    expect(screen.getByText('Color')).toBeInTheDocument();
  });

  it('refuses initials of more than two characters, and shows why after the field is left', async () => {
    const { create } = await renderForm();

    type('serviceAccountInitialsInput', 'ABC');
    expect(screen.queryByText('Enter no more than 2 characters.')).not.toBeInTheDocument();
    fireEvent.blur(screen.getByTestId('serviceAccountInitialsInput'));

    expect(await screen.findByText('Enter no more than 2 characters.')).toBeVisible();
    expect(screen.getByTestId('createServiceAccountSubmit')).toBeDisabled();
    await submit();
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a color that is not a hex color, and shows why after the field is left', async () => {
    const { create } = await renderForm();

    await typeColor('#12');
    expect(screen.queryByText('Enter a valid HEX color code.')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.blur(colorInput());
    });

    expect(await screen.findByText('Enter a valid HEX color code.')).toBeVisible();
    expect(screen.getByTestId('createServiceAccountSubmit')).toBeDisabled();
    await submit();
    expect(create).not.toHaveBeenCalled();
  });

  it('lets the account be created again once the entry is corrected', async () => {
    const { create } = await renderForm();

    type('serviceAccountInitialsInput', 'ABC');
    await typeColor('red');
    expect(screen.getByTestId('createServiceAccountSubmit')).toBeDisabled();
    type('serviceAccountInitialsInput', 'AB');
    expect(screen.getByTestId('createServiceAccountSubmit')).toBeDisabled();
    await typeColor('#ff0000');
    await submit();

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ initials: 'AB', color: '#ff0000' })
    );
  });

  it('previews the typed initials and, until they are typed, the ones derived from the name', async () => {
    await renderForm();

    expect(preview()).toHaveTextContent('NO');
    type('serviceAccountInitialsInput', 'AZ');
    expect(preview()).toHaveTextContent('AZ');
  });

  it('previews the default for initials that cannot be saved', async () => {
    await renderForm();

    type('serviceAccountInitialsInput', 'ABC');

    expect(preview()).not.toHaveTextContent('ABC');
    expect(preview()).toHaveTextContent('NO');
  });

  it('previews the typed color', async () => {
    await renderForm();
    const background = () =>
      window.getComputedStyle(preview().querySelector('[role="img"]')!).backgroundColor;
    const derived = background();

    await typeColor('#1a2b3c');
    expect(background()).toBe('rgb(26, 43, 60)');

    await typeColor('#12');
    expect(background()).toBe(derived);
  });
});
