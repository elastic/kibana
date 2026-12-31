/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { resolve } from 'path';
import { ImportResolver } from '@kbn/import-resolver';
import { REPO_ROOT } from '@kbn/repo-info';
import { RepoSourceClassifier } from './repo_source_classifier';

describe('Core package entry points', () => {
  const classifier = new RepoSourceClassifier(ImportResolver.create(REPO_ROOT));
  const classify = (file: string) =>
    classifier.classify(resolve(REPO_ROOT, 'src/core/packages/node/server', file));

  it('keeps implementation exports private without hiding the public API', () => {
    expect(classify('index.ts').visibility).toBe('shared');
    expect(classify('internal.ts').visibility).toBe('private');
    expect(classify('src/node_service.ts').visibility).toBe('private');
  });

  it.each([
    ['browser-hooks/src/use_global_footer.ts', 'private'],
    ['browser-hooks/src/use_has_header_banner.ts', 'private'],
    ['layout/core-chrome-layout/src/layouts/grid/grid_layout.tsx', 'private'],
    ['layout/core-chrome-layout/internal.ts', 'private'],
    ['layout/core-chrome-layout/constants.ts', 'shared'],
  ])('classifies Chrome %s as %s', (file, visibility) => {
    expect(
      classifier.classify(resolve(REPO_ROOT, 'src/core/packages/chrome', file)).visibility
    ).toBe(visibility);
  });

  it('keeps source private even for a contract-only project', () => {
    const notifications = resolve(REPO_ROOT, 'src/core/packages/notifications/browser');
    expect(classifier.classify(resolve(notifications, 'index.ts')).visibility).toBe('shared');
    expect(
      classifier.classify(resolve(notifications, 'src/notifications_contracts.ts')).visibility
    ).toBe('private');
  });

  it.each([
    ['config/server', 'internal.ts'],
    ['http/browser', 'internal.ts'],
    ['notifications/browser-internal', 'index.ts'],
  ])('shares %s test helpers without exposing the service', (pkg, service) => {
    const dir = resolve(REPO_ROOT, 'src/core/packages', pkg);
    expect(classifier.classify(resolve(dir, 'test_helpers.ts'))).toMatchObject({
      visibility: 'shared',
      type: 'tests or mocks',
    });
    expect(classifier.classify(resolve(dir, service)).visibility).toBe('private');
  });

  it.each(['data-streams', 'lifecycle', 'user-storage'])(
    'keeps %s internal mocks private',
    (service) => {
      const file = resolve(REPO_ROOT, 'src/core/packages', service, 'server/internal.mocks.ts');
      expect(classifier.classify(file)).toMatchObject({
        visibility: 'private',
        type: 'tests or mocks',
      });
    }
  );

  it('keeps the mock entry shared when the implementation package is private', () => {
    const dir = resolve(REPO_ROOT, 'src/core/packages/environment/server');
    expect(classifier.classify(resolve(dir, 'index.ts')).visibility).toBe('private');
    expect(classifier.classify(resolve(dir, 'mocks.ts')).visibility).toBe('shared');
  });

  it('classifies the mocks entry as test code', () => {
    expect(classify('mocks.ts')).toMatchObject({ visibility: 'shared', type: 'tests or mocks' });
  });
});
