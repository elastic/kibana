/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { i18n as I18n } from '@kbn/i18n';

import type { VISIBLE_PLATFORM_OPTIONS, EXTENDED_PLATFORM_OPTIONS } from './use_platform';

describe('platform options', () => {
  it('keeps the aarch64 and x86_64 labels apart in a translated locale', () => {
    // Labels are translated at module load, so set the locale in an isolated registry before loading the module.
    jest.isolateModules(() => {
      const { i18n }: { i18n: typeof I18n } = jest.requireActual('@kbn/i18n');
      // The x86_64 labels as the shipped zh-CN translations have them.
      i18n.init({
        locale: 'zh-CN',
        messages: {
          'xpack.fleet.enrollmentInstructions.platformButtons.linux': 'Linux x86_64',
          'xpack.fleet.enrollmentInstructions.platformButtons.mac': 'MacOS x86_64',
          'xpack.fleet.enrollmentInstructions.platformButtons.linux.deb': 'DEB x86_64',
          'xpack.fleet.enrollmentInstructions.platformButtons.linux.rpm': 'RPM x86_64',
        },
      });
      const {
        VISIBLE_PLATFORM_OPTIONS: visibleOptions,
        EXTENDED_PLATFORM_OPTIONS: extendedOptions,
      }: {
        VISIBLE_PLATFORM_OPTIONS: typeof VISIBLE_PLATFORM_OPTIONS;
        EXTENDED_PLATFORM_OPTIONS: typeof EXTENDED_PLATFORM_OPTIONS;
      } = jest.requireActual('./use_platform');

      const labels = Object.fromEntries(
        [...visibleOptions, ...extendedOptions].map(({ id, label }) => [id, label])
      );
      expect(labels).toEqual(
        expect.objectContaining({
          linux_aarch64: 'Linux aarch64',
          mac_aarch64: 'MacOS aarch64',
          deb_aarch64: 'DEB aarch64',
          rpm_aarch64: 'RPM aarch64',
          linux_x86_64: 'Linux x86_64',
          mac_x86_64: 'MacOS x86_64',
          deb_x86_64: 'DEB x86_64',
          rpm_x86_64: 'RPM x86_64',
        })
      );
    });
  });
});
