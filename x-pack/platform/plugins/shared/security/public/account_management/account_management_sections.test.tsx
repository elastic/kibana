/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen } from '@testing-library/react';
import React from 'react';

import {
  AccountManagementSections,
  clearAccountManagementSections,
  getAccountManagementSections,
  registerAccountManagementSection,
} from './account_management_sections';

describe('account management sections', () => {
  afterEach(() => {
    clearAccountManagementSections();
  });

  it('returns sections with the lowest order first', () => {
    registerAccountManagementSection({
      id: 'later',
      order: 10,
      render: () => <div>Later</div>,
    });
    registerAccountManagementSection({
      id: 'earlier',
      order: 1,
      render: () => <div>Earlier</div>,
    });

    expect(getAccountManagementSections().map((section) => section.id)).toEqual([
      'earlier',
      'later',
    ]);
  });

  it('keeps registration order when sections share an order', () => {
    registerAccountManagementSection({
      id: 'first',
      render: () => null,
    });
    registerAccountManagementSection({
      id: 'second',
      render: () => null,
    });

    expect(getAccountManagementSections().map((section) => section.id)).toEqual([
      'first',
      'second',
    ]);
  });

  it('rejects a duplicate id', () => {
    registerAccountManagementSection({
      id: 'notifications',
      render: () => null,
    });

    expect(() =>
      registerAccountManagementSection({
        id: 'notifications',
        render: () => null,
      })
    ).toThrow('Account settings section [notifications] is already registered');
  });

  it('renders nothing when no sections are registered', () => {
    const { container } = render(<AccountManagementSections />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders each registered section', () => {
    registerAccountManagementSection({
      id: 'notifications',
      render: () => <div>Notification settings</div>,
    });

    render(<AccountManagementSections />);

    expect(screen.getByText('Notification settings')).toBeInTheDocument();
  });
});
