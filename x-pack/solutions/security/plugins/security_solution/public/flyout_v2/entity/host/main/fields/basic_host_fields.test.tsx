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
import type { HostItem } from '../../../../../../common/search_strategy';
import type { ObservedEntityData } from '../../../shared/components/observed_entity/types';
import { mockObservedHostData } from '../../../shared/mocks';
import { basicHostFields } from './basic_host_fields';

const emptyHostData: ObservedEntityData<HostItem> = {
  ...mockObservedHostData,
  details: {},
  firstSeen: { isLoading: false, date: undefined },
  lastSeen: { isLoading: false, date: null },
};

const getRow = (label: string) => {
  const row = basicHostFields.find((field) => field.label === label);
  if (!row) throw new Error(`No row with label ${label}`);
  return row;
};

describe('basicHostFields', () => {
  it('maps each value row to its ECS field and reads the host details', () => {
    expect(
      basicHostFields
        .filter((row) => row.getValues)
        .map((row) => [row.field, row.getValues?.(mockObservedHostData)])
    ).toEqual([
      ['host.id', ['host-id']],
      ['host.ip', ['host-ip']],
      ['host.mac', ['host-mac']],
      ['host.os.platform', ['host-platform']],
      ['host.os.name', ['os-name']],
      ['host.os.family', ['host-family']],
      ['host.os.version', ['host-version']],
      ['host.architecture', ['host-architecture']],
    ]);
  });

  it('returns undefined values when host or host.os are missing', () => {
    basicHostFields
      .filter((row) => row.getValues)
      .forEach((row) => expect(row.getValues?.(emptyHostData)).toBeUndefined());

    const noOs = { ...mockObservedHostData, details: { host: { id: ['host-id'] } } };
    expect(getRow('Platform').getValues?.(noOs)).toBeUndefined();
    expect(getRow('Operating system').getValues?.(noOs)).toBeUndefined();
  });

  it.each(['First seen', 'Last seen'])('renders the %s date when present', (label) => {
    const { container } = render(<>{getRow(label).render?.(mockObservedHostData)}</>, {
      wrapper: TestProviders,
    });

    expect(container).toHaveTextContent('Feb 23, 2023');
  });

  it.each(['First seen', 'Last seen'])('renders an empty value when %s is missing', (label) => {
    const { container } = render(<>{getRow(label).render?.(emptyHostData)}</>, {
      wrapper: TestProviders,
    });

    expect(container).toHaveTextContent(getEmptyValue());
  });

  it('renders IP addresses as network details links', () => {
    const { getByText } = render(<>{getRow('IP addresses').renderField?.('10.0.0.1')}</>, {
      wrapper: TestProviders,
    });

    expect(getByText('10.0.0.1')).toBeInTheDocument();
  });
});
