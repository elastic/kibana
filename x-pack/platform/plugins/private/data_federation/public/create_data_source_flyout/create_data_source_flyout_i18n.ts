/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

/** Localized strings for the create / edit data source flyout. */
export const createDataSourceFlyoutStrings = {
  createTitle: () =>
    i18n.translate('xpack.dataFederation.createFlyout.title', {
      defaultMessage: 'Connect external data source',
    }),

  createDescription: () =>
    i18n.translate('xpack.dataFederation.createFlyout.createDescription', {
      defaultMessage:
        'Define where your external data is stored and how Elasticsearch connects to it.',
    }),

  editTitle: () =>
    i18n.translate('xpack.dataFederation.createFlyout.editTitle', {
      defaultMessage: 'Edit data source',
    }),

  nameRequired: () =>
    i18n.translate('xpack.dataFederation.createFlyout.nameRequired', {
      defaultMessage: 'Name is required.',
    }),

  nameAlreadyExists: () =>
    i18n.translate('xpack.dataFederation.createFlyout.nameAlreadyExists', {
      defaultMessage: 'A data source with this name already exists.',
    }),

  typeLabel: () =>
    i18n.translate('xpack.dataFederation.createFlyout.typeLabel', {
      defaultMessage: 'Data source type',
    }),

  typeAriaLabel: () =>
    i18n.translate('xpack.dataFederation.createFlyout.typeAriaLabel', {
      defaultMessage: 'Data source type',
    }),

  nameLabel: () =>
    i18n.translate('xpack.dataFederation.createFlyout.nameLabel', {
      defaultMessage: 'Name',
    }),

  nameDescription: () =>
    i18n.translate('xpack.dataFederation.createFlyout.nameDescription', {
      defaultMessage:
        'Unique name for use in datasets. All lowercase, dash, underscore, and numbers are supported.',
    }),

  descriptionLabel: () =>
    i18n.translate('xpack.dataFederation.createFlyout.descriptionLabel', {
      defaultMessage: 'Description (optional)',
    }),

  descriptionDescription: () =>
    i18n.translate('xpack.dataFederation.createFlyout.descriptionDescription', {
      defaultMessage: 'A brief description to identify this data source.',
    }),

  cancelButton: () =>
    i18n.translate('xpack.dataFederation.createFlyout.cancelButton', {
      defaultMessage: 'Cancel',
    }),

  connectButton: () =>
    i18n.translate('xpack.dataFederation.createFlyout.connectButton', {
      defaultMessage: 'Connect',
    }),

  saveButton: () =>
    i18n.translate('xpack.dataFederation.createFlyout.saveButton', {
      defaultMessage: 'Save',
    }),

  learnMore: () =>
    i18n.translate('xpack.dataFederation.createFlyout.learnMore', {
      defaultMessage: 'Learn more',
    }),

  s3PermissionsCalloutTitle: () =>
    i18n.translate('xpack.dataFederation.createFlyout.s3.permissionsCalloutTitle', {
      defaultMessage: 'Grant access to the data you plan to query',
    }),

  s3PermissionsCalloutDescription: () =>
    i18n.translate('xpack.dataFederation.createFlyout.s3.permissionsCalloutDescription', {
      defaultMessage:
        "The template creates the role but doesn't give it access to your data. Add permissions for the buckets you plan to create datasets from, so Elasticsearch can read them.",
    }),

  testConnectionButton: () =>
    i18n.translate('xpack.dataFederation.createFlyout.testConnectionButton', {
      defaultMessage: 'Test connection',
    }),

  testConnectionSuccessTitle: () =>
    i18n.translate('xpack.dataFederation.createFlyout.testConnectionSuccessTitle', {
      defaultMessage: 'Connection successful',
    }),

  testConnectionSuccessMessage: () =>
    i18n.translate('xpack.dataFederation.createFlyout.testConnectionSuccessMessage', {
      defaultMessage: 'Elasticsearch can reach this data source with the current settings.',
    }),

  testConnectionErrorTitle: () =>
    i18n.translate('xpack.dataFederation.createFlyout.testConnectionErrorTitle', {
      defaultMessage: 'Connection failed',
    }),

  testConnectionErrorMessage: () =>
    i18n.translate('xpack.dataFederation.createFlyout.testConnectionErrorMessage', {
      defaultMessage:
        'Elasticsearch could not connect to this data source. Check your settings and try again.',
    }),

  testConnectionValidationTitle: () =>
    i18n.translate('xpack.dataFederation.createFlyout.testConnectionValidationTitle', {
      defaultMessage: 'Fill in the required fields to test the connection',
    }),

  connectErrorTitle: () =>
    i18n.translate('xpack.dataFederation.createFlyout.connectErrorTitle', {
      defaultMessage: 'Could not connect the data source',
    }),

  saveErrorTitle: () =>
    i18n.translate('xpack.dataFederation.createFlyout.saveErrorTitle', {
      defaultMessage: 'Could not save the data source',
    }),
};
