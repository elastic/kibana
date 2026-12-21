/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { registerServiceAccountDecorations } from './use_service_account_decorations';
import type {
  ServiceAccountDirectory,
  WorkflowServiceAccount,
} from '../../../../entities/service_accounts';
import {
  createMockMonacoEditor,
  createMockMonacoModel,
} from '../../../../shared/test_utils/mock_monaco';

const account: WorkflowServiceAccount = {
  id: 'account-a',
  name: 'Demo reader',
  roles: ['viewer'],
  enabled: true,
  assumable: true,
};
const yaml = 'settings:\n  run_as: account-a\nsteps: []';
const setup = (value = yaml) => {
  const mocks = createMockMonacoEditor(value, {
    onDidChangeModel: jest.fn(() => ({ dispose: jest.fn() })),
  });
  mocks.model.getVersionId = jest.fn(() => 1);
  const directory: jest.Mocked<ServiceAccountDirectory> = {
    isEnabled: jest.fn(() => true),
    get: jest.fn().mockResolvedValue(account),
    lookup: jest.fn().mockResolvedValue({ status: 'found', account }),
    list: jest.fn(),
  };
  return { ...mocks, directory };
};

describe('service account editor badge', () => {
  it('decorates the resolved ID without changing YAML', async () => {
    const { editor, model, decorationsCollection, directory } = setup();
    const registration = registerServiceAccountDecorations(editor, directory);
    await Promise.resolve();
    expect(directory.get).toHaveBeenCalledWith('account-a');
    expect(decorationsCollection.set).toHaveBeenCalledWith([
      expect.objectContaining({
        options: expect.objectContaining({
          before: expect.objectContaining({
            content: '✓ Demo reader',
            inlineClassName: 'service-account-name-badge',
          }),
        }),
      }),
    ]);
    expect(model.getValue()).toBe(yaml);
    registration.dispose();
  });

  it.each([
    '# settings:\n#   run_as: account-a',
    'steps:\n  - with:\n      run_as: account-a',
    'settings:\n  run_as: |-\n\n',
    'settings:\n  run_as: >-\n\n',
  ])('ignores comments, non-workflow settings, and empty block scalars', async (value) => {
    const { editor, directory, decorationsCollection } = setup(value);
    const registration = registerServiceAccountDecorations(editor, directory);
    await Promise.resolve();
    expect(directory.get).not.toHaveBeenCalled();
    expect(decorationsCollection.set).not.toHaveBeenCalled();
    registration.dispose();
  });

  it.each([
    ['a literal block', 'settings:\n  run_as: |-\n    account-a\nsteps: []', 'account-a'],
    ['a folded block', 'settings:\n  run_as: >-\n    account-a\nsteps: []', 'account-a'],
    [
      'a quoted value that spans lines',
      'settings:\n  run_as: "account\n    -a"\nsteps: []',
      'account -a',
    ],
  ])('decorates %s from the start of the value, like connector badges', async (_, value, id) => {
    const { editor, directory, decorationsCollection } = setup(value);
    const registration = registerServiceAccountDecorations(editor, directory);
    await Promise.resolve();
    expect(directory.get).toHaveBeenCalledWith(id);
    expect(decorationsCollection.set).toHaveBeenCalledWith([
      expect.objectContaining({
        range: expect.objectContaining({ startLineNumber: 2, startColumn: 11 }),
        options: expect.objectContaining({
          before: expect.objectContaining({ content: '✓ Demo reader' }),
        }),
      }),
    ]);
    registration.dispose();
  });

  it.each([
    ['its full name', { fullName: 'Demo Reader (Alpha)' }, '✓ Demo Reader (Alpha)'],
    ['its name when it has no full name', {}, '✓ Demo reader'],
    [
      'its full name when it has no name',
      { name: undefined, fullName: 'Night Runner' },
      '✓ Night Runner',
    ],
    ['its ID when it has neither', { name: undefined }, '✓ account-a'],
    ['a full name on one line', { fullName: 'Demo\n\tReader' }, '✓ Demo  Reader'],
    [
      'a full name of the longest length it shows',
      { fullName: 'a'.repeat(32) },
      `✓ ${'a'.repeat(32)}`,
    ],
    [
      'a longer full name cut short, so the badge cannot wrap the line',
      { fullName: 'a'.repeat(100) },
      `✓ ${'a'.repeat(31)}…`,
    ],
    [
      'a long full name cut by characters, not code units',
      { fullName: '😀'.repeat(40) },
      `✓ ${'😀'.repeat(31)}…`,
    ],
  ])('labels the badge with %s', async (_, overrides, content) => {
    const { editor, decorationsCollection, directory } = setup();
    directory.get.mockResolvedValue({ ...account, ...overrides });
    const registration = registerServiceAccountDecorations(editor, directory);
    await Promise.resolve();
    expect(decorationsCollection.set).toHaveBeenCalledWith([
      expect.objectContaining({
        options: expect.objectContaining({ before: expect.objectContaining({ content }) }),
      }),
    ]);
    registration.dispose();
  });

  it.each([{ enabled: false }, { assumable: false }])(
    'does not mark an unavailable account as connected',
    async (flags) => {
      const { editor, decorationsCollection, directory } = setup();
      directory.get.mockResolvedValue({ ...account, ...flags });
      const registration = registerServiceAccountDecorations(editor, directory);
      await Promise.resolve();
      expect(decorationsCollection.set).toHaveBeenCalledWith([
        expect.objectContaining({
          options: expect.objectContaining({
            before: expect.objectContaining({
              content: '○ Demo reader',
              inlineClassName: 'service-account-name-badge-unavailable',
            }),
          }),
        }),
      ]);
      registration.dispose();
    }
  );

  it.each([
    'settings:\n  run_as: ',
    'settings: { run_as: , timezone: UTC }',
    'settings:\n  run_as: ""',
  ])('shows an empty-value prompt without changing YAML: %s', async (value) => {
    const { editor, model, decorationsCollection, directory } = setup(value);
    const registration = registerServiceAccountDecorations(editor, directory);
    expect(decorationsCollection.set).toHaveBeenCalledWith([
      expect.objectContaining({
        options: expect.objectContaining({
          before: expect.objectContaining({ content: 'Select service account' }),
        }),
      }),
    ]);
    expect(directory.get).not.toHaveBeenCalled();
    expect(model.getValue()).toBe(value);
    registration.dispose();
  });

  it.each(['disabled', 'readOnly'])('does not show an empty-value prompt when %s', (mode) => {
    const { editor, decorationsCollection, directory } = setup('settings:\n  run_as: ');
    directory.isEnabled.mockReturnValue(mode !== 'disabled');
    jest.mocked(editor.getOption).mockReturnValue(mode === 'readOnly');
    const registration = registerServiceAccountDecorations(editor, directory);
    expect(decorationsCollection.set).not.toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          options: expect.objectContaining({
            before: expect.objectContaining({ content: 'Select service account' }),
          }),
        }),
      ])
    );
    expect(directory.get).not.toHaveBeenCalled();
    registration.dispose();
  });

  it('leaves a raw ID when the directory is inaccessible', async () => {
    const { editor, decorationsCollection, directory } = setup();
    directory.get.mockResolvedValue(null);
    const registration = registerServiceAccountDecorations(editor, directory);
    await Promise.resolve();
    expect(decorationsCollection.set).toHaveBeenCalledWith([]);
    registration.dispose();
  });

  it('ignores a lookup that finishes after the editor switched documents', async () => {
    const { editor, decorationsCollection, directory } = setup();
    let resolveAccount: (value: WorkflowServiceAccount) => void = () => {};
    directory.get.mockReturnValue(
      new Promise((resolve) => {
        resolveAccount = resolve;
      })
    );
    const registration = registerServiceAccountDecorations(editor, directory);
    jest
      .mocked(editor.getModel)
      .mockReturnValue(createMockMonacoModel('settings:\n  run_as: account-b'));
    resolveAccount(account);
    await Promise.resolve();
    expect(decorationsCollection.set).not.toHaveBeenCalled();
    registration.dispose();
  });

  it('disposes listeners and ignores an outstanding lookup after unmount', async () => {
    const { editor, decorationsCollection, directory } = setup();
    let resolveAccount: (value: WorkflowServiceAccount) => void = () => {};
    directory.get.mockReturnValue(
      new Promise((resolve) => {
        resolveAccount = resolve;
      })
    );
    const registration = registerServiceAccountDecorations(editor, directory);
    registration.dispose();
    resolveAccount(account);
    await Promise.resolve();
    expect(decorationsCollection.set).not.toHaveBeenCalled();
    expect(
      jest.mocked(editor.onDidChangeModelContent).mock.results[0].value.dispose
    ).toHaveBeenCalled();
    expect(jest.mocked(editor.onDidChangeModel).mock.results[0].value.dispose).toHaveBeenCalled();
  });
});
