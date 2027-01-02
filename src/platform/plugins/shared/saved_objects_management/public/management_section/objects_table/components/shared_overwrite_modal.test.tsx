/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { mountWithIntl } from '@kbn/test-jest-helpers';
import { findTestSubject } from '@elastic/eui/es/test';
import type { FailedImportConflict } from '../../../lib/resolve_import_errors';
import type { SharedOverwriteModalProps } from './shared_overwrite_modal';
import { SharedOverwriteModal } from './shared_overwrite_modal';

const conflict = (id: string, title?: string): FailedImportConflict => ({
  obj: { type: 'index-pattern', id, meta: { title } },
  error: { type: 'conflict' },
});

describe('SharedOverwriteModal', () => {
  const onFinish = jest.fn();
  const allowedTypes = [
    {
      name: 'index-pattern',
      namespaceType: 'multiple' as const,
      hidden: false,
      displayName: 'data view',
    },
  ];

  const render = (conflicts: FailedImportConflict[]) => {
    const props: SharedOverwriteModalProps = { conflicts, onFinish, allowedTypes };
    return mountWithIntl(<SharedOverwriteModal {...props} />);
  };

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('warns that overwriting one object affects every space it is shared to', () => {
    const wrapper = render([conflict('1', 'logs-*')]);
    const modal = findTestSubject(wrapper, 'importSavedObjectsSharedOverwriteModal');

    expect(modal.text()).toContain('Overwrite shared object?');
    expect(modal.text()).toContain(
      'This object has been shared to other spaces. Overwriting it will affect all spaces where it was shared.'
    );
    expect(modal.find('li').map((item) => item.text())).toEqual(['logs-* (data view)']);
    expect(findTestSubject(wrapper, 'confirmModalCancelButton').text()).toBe('Skip this object');
  });

  it('uses the plural wording and lists at most 10 objects', () => {
    const conflicts = Array.from({ length: 12 }, (_, index) => conflict(`${index}`, `dv-${index}`));
    const wrapper = render(conflicts);
    const modal = findTestSubject(wrapper, 'importSavedObjectsSharedOverwriteModal');

    expect(modal.text()).toContain('Overwrite 12 shared objects?');
    expect(modal.text()).toContain(
      'These objects have been shared to other spaces. Overwriting them will affect all spaces where they were shared.'
    );
    expect(modal.find('li')).toHaveLength(10);
    expect(modal.text()).toContain('And 2 more objects.');
    expect(findTestSubject(wrapper, 'confirmModalCancelButton').text()).toBe('Skip these objects');
  });

  it('calls onFinish(true) when Overwrite is clicked', () => {
    const wrapper = render([conflict('1', 'logs-*')]);

    findTestSubject(wrapper, 'confirmModalConfirmButton').simulate('click');
    expect(onFinish).toHaveBeenCalledWith(true);
  });

  it('calls onFinish(false) when Skip is clicked', () => {
    const wrapper = render([conflict('1', 'logs-*')]);

    findTestSubject(wrapper, 'confirmModalCancelButton').simulate('click');
    expect(onFinish).toHaveBeenCalledWith(false);
  });
});
