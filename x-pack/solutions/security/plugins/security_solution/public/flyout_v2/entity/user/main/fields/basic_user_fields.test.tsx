/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { TestProviders } from '../../../../../common/mock';
import { getEmptyValue } from '../../../../../common/components/empty_value';
import type { UserItem } from '../../../../../../common/search_strategy';
import type { ObservedEntityData } from '../../../shared/components/observed_entity/types';
import { mockObservedUser } from '../../mocks';
import { basicUserFields } from './basic_user_fields';

const emptyUserData: ObservedEntityData<UserItem> = {
  ...mockObservedUser,
  details: {},
  firstSeen: { isLoading: false, date: undefined },
  lastSeen: { isLoading: false, date: null },
};

const getRow = (label: string) => {
  const row = basicUserFields.find((field) => field.label === label);
  if (!row) throw new Error(`No row with label ${label}`);
  return row;
};

describe('basicUserFields', () => {
  it('maps each value row to its ECS field and reads the user and host details', () => {
    expect(
      basicUserFields
        .filter((row) => row.getValues)
        .map((row) => [row.field, row.getValues?.(mockObservedUser)])
    ).toEqual([
      ['user.id', ['1234', '321']],
      ['user.domain', ['test domain', 'another test domain']],
      ['host.os.name', ['testOs']],
      ['host.os.family', ['testFamily']],
      ['host.ip', ['10.0.0.1', '127.0.0.1']],
    ]);
  });

  it('returns undefined values when user or host details are missing', () => {
    basicUserFields
      .filter((row) => row.getValues)
      .forEach((row) => expect(row.getValues?.(emptyUserData)).toBeUndefined());

    const hostWithoutOs = { ...mockObservedUser, details: { host: { ip: ['10.0.0.1'] } } };
    expect(getRow('Operating system').getValues?.(hostWithoutOs)).toBeUndefined();
    expect(getRow('Family').getValues?.(hostWithoutOs)).toBeUndefined();
  });

  it.each(['First seen', 'Last seen'])('renders the %s date when present', (label) => {
    const { container } = render(<>{getRow(label).render?.(mockObservedUser)}</>, {
      wrapper: TestProviders,
    });

    expect(container).toHaveTextContent('Feb 23, 2023');
  });

  it.each(['First seen', 'Last seen'])('renders an empty value when %s is missing', (label) => {
    const { container } = render(<>{getRow(label).render?.(emptyUserData)}</>, {
      wrapper: TestProviders,
    });

    expect(container).toHaveTextContent(getEmptyValue());
  });
});
