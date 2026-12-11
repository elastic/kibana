/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Cloud Connector test subjects
export const AWS_CLOUD_CONNECTOR_SUPER_SELECT_TEST_SUBJ = 'aws-cloud-connector-super-select';
export const AZURE_CLOUD_CONNECTOR_SUPER_SELECT_TEST_SUBJ = 'azure-cloud-connector-super-select';
export const GCP_CLOUD_CONNECTOR_SUPER_SELECT_TEST_SUBJ = 'gcp-cloud-connector-super-select';
export const CLOUD_CONNECTOR_NAME_INPUT_TEST_SUBJ = 'cloudConnectorNameInput';
export const CLOUD_CONNECTOR_EDIT_ICON_TEST_SUBJ = 'cloudConnectorEditIcon';
export const CLOUD_CONNECTOR_TEMPLATE_GENERATION_ERROR_CALLOUT_TEST_SUBJ =
  'cloudConnectorTemplateGenerationErrorCallout';
export const CLOUD_CONNECTOR_TEMPLATE_UP_TO_DATE_CALLOUT_TEST_SUBJ =
  'cloudConnectorTemplateUpToDateCallout';
export const getCloudConnectorEditIconTestSubj = (connectorId: string) =>
  `${CLOUD_CONNECTOR_EDIT_ICON_TEST_SUBJ}-${connectorId}`;

// Azure-specific test subjects
export const AZURE_CLOUD_CONNECTOR_SETUP_INSTRUCTIONS_TEST_SUBJ =
  'launchCloudConnectorArmAccordianInstructions';
export const AZURE_LAUNCH_CLOUD_CONNECTOR_ARM_TEMPLATE_TEST_SUBJ =
  'azureLaunchCloudConnectorArmTemplate';

export const AZURE_INPUT_FIELDS_TEST_SUBJECTS = {
  TENANT_ID: 'textInput-tenant-id',
  CLIENT_ID: 'textInput-client-id',
  CLIENT_SECRET: 'passwordInput-client-secret',
  CLIENT_CERTIFICATE_PATH: 'cloudSetupAzureClientCertificatePath',
  CLIENT_CERTIFICATE_PASSWORD: 'passwordInput-client-certificate-password',
  CLOUD_CONNECTOR_ID: 'cloudSetupAzureCloudConnectorId',
};

// GCP-specific test subjects
export const GCP_CLOUD_CONNECTOR_SETUP_INSTRUCTIONS_TEST_SUBJ =
  'launchCloudConnectorGcpAccordianInstructions';
export const GCP_LAUNCH_CLOUD_CONNECTOR_CLOUD_SHELL_TEST_SUBJ = 'gcpLaunchCloudConnectorCloudShell';

export const GCP_INPUT_FIELDS_TEST_SUBJECTS = {
  SERVICE_ACCOUNT: 'gcpCredentialsServiceAccountInput',
  AUDIENCE: 'gcpCredentialsAudienceInput',
  CLOUD_CONNECTOR_ID: 'gcpCredentialsCloudConnectorIdInput',
};

export const CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS = {
  CALLOUT: 'cloudConnectorIacCheckCallout',
  UPDATE_STACK_BUTTON: 'cloudConnectorIacCheckUpdateStackButton',
  WAITING_FOR_REPORT: 'cloudConnectorIacCheckWaitingForReport',
  REPORT_UNWATCHED: 'cloudConnectorIacCheckReportUnwatched',
  STOP_WAITING_BUTTON: 'cloudConnectorIacCheckStopWaitingButton',
  UPDATED_CALLOUT: 'cloudConnectorIacCheckUpdatedCallout',
  IAC_CHECK_TEMPLATE_ERROR_CALLOUT: 'cloudConnectorIacCheckTemplateErrorCallout',
};

export const CLOUD_CONNECTOR_POLICIES_FLYOUT_TEST_SUBJECTS = {
  FLYOUT: 'cloudConnectorPoliciesFlyout',
  CLOSE_BUTTON: 'cloudConnectorPoliciesFlyoutCloseButton',
  TITLE: 'cloudConnectorPoliciesFlyoutTitle',
  IDENTIFIER_TEXT: 'cloudConnectorIdentifierText',
  COPY_IDENTIFIER_BUTTON: 'cloudConnectorCopyIdentifier',
  NAME_INPUT: 'cloudConnectorNameInput',
  SAVE_NAME_BUTTON: 'cloudConnectorSaveNameButton',
  USAGE_COUNT_TEXT: 'cloudConnectorUsageCountText',
  POLICIES_TABLE: 'cloudConnectorPoliciesTable',
  POLICY_LINK: 'cloudConnectorPolicyLink',
  EMPTY_STATE: 'cloudConnectorPoliciesEmptyState',
  ERROR_STATE: 'cloudConnectorPoliciesErrorState',
  DELETE_CONNECTOR_BUTTON: 'cloudConnectorDeleteButton',
  FOOTER_SAVE_BUTTON: 'cloudConnectorFooterSaveButton',
  DELETE_CONFIRM_MODAL: 'cloudConnectorDeleteConfirmModal',
  DELETE_MODAL_CALLOUT: 'cloudConnectorDeleteModalCallout',
  IAC_SECTION: 'cloudConnectorIacSection',
  IAC_DEPLOYMENT_ID_INPUT: 'cloudConnectorIacDeploymentIdInput',
  IAC_VIEW_STACK_LINK: 'cloudConnectorIacViewStackLink',
  IAC_UPGRADE_CALLOUT: 'cloudConnectorIacUpgradeCallout',
  IAC_UPDATE_STACK_BUTTON: 'cloudConnectorIacUpdateStackButton',
  IAC_REDEPLOY_BUTTON: 'cloudConnectorIacRedeployButton',
  IAC_LAUNCH_BUTTON: 'cloudConnectorIacLaunchButton',
  IAC_TEMPLATE_ERROR_CALLOUT: 'cloudConnectorIacTemplateErrorCallout',
};
