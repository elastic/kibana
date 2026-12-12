/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getServiceGroupAriaLabel,
  getServiceGroupBoxAriaLabel,
  getServiceGroupCountLabel,
  getServiceGroupMemberCountLabel,
} from './service_group_labels';

describe('service group labels', () => {
  it('counts the services of a group', () => {
    expect(getServiceGroupMemberCountLabel(1)).toBe('1 service');
    expect(getServiceGroupMemberCountLabel(3)).toBe('3 services');
  });

  it('tells how many services of a group match the filters when they hide some', () => {
    expect(getServiceGroupCountLabel({ matchedCount: 17, memberCount: 335 })).toBe(
      '17 of 335 services'
    );
    expect(getServiceGroupCountLabel({ matchedCount: 1, memberCount: 1 })).toBe('1 of 1 service');
  });

  it('only counts the services of a group when the filters hide none', () => {
    expect(getServiceGroupCountLabel({ memberCount: 3 })).toBe('3 services');
  });

  it('names a closed group', () => {
    expect(getServiceGroupAriaLabel({ groupName: 'shop', memberCount: 2 })).toBe(
      'Service group: shop, 2 services'
    );
  });

  it('names a closed group with how many of its services match the filters', () => {
    expect(
      getServiceGroupAriaLabel({ groupName: 'shop', memberCount: 335, matchedCount: 17 })
    ).toBe('Service group: shop, 17 of 335 services');
  });

  it('names the box of an open group with how many of its services match the filters', () => {
    expect(
      getServiceGroupBoxAriaLabel({ groupName: 'shop', memberCount: 335, matchedCount: 17 })
    ).toBe(
      'Open service group: shop, 17 of 335 services. Press Enter or Escape to close the group.'
    );
  });

  it('names the box of an open group and tells how to close it', () => {
    expect(getServiceGroupBoxAriaLabel({ groupName: 'shop', memberCount: 2 })).toBe(
      'Open service group: shop, 2 services. Press Enter or Escape to close the group.'
    );
  });
});
