/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { Fragment } from 'react';

import type { AccountManagementSection } from '@kbn/security-plugin-types-public';

const sections: AccountManagementSection[] = [];

/** Adds a block of settings to `/security/account`. The same id cannot be registered twice. */
export const registerAccountManagementSection = (section: AccountManagementSection): void => {
  if (sections.some((existing) => existing.id === section.id)) {
    throw new Error(`Account settings section [${section.id}] is already registered`);
  }
  sections.push(section);
};

/** Registered sections, lowest `order` first. Equal orders keep registration order. */
export const getAccountManagementSections = (): AccountManagementSection[] =>
  sections
    .map((section, index) => ({ section, index }))
    .sort((a, b) => (a.section.order ?? 0) - (b.section.order ?? 0) || a.index - b.index)
    .map(({ section }) => section);

/** Drops every registered section. Tests use this between cases. */
export const clearAccountManagementSections = (): void => {
  sections.length = 0;
};

/** Renders sections other plugins registered for the user settings page. */
export const AccountManagementSections: FunctionComponent = () => {
  const registered = getAccountManagementSections();
  if (registered.length === 0) {
    return null;
  }

  return (
    <>
      {registered.map((section) => (
        <Fragment key={section.id}>{section.render()}</Fragment>
      ))}
    </>
  );
};
