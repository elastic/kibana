/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const ATO_LICENSE = 'Requires the Abnormal Account Takeover license (403 without it).';
const PAGE = 'Pass nextPageNumber back as pageNumber, with the same filter, for the next page.';

export const ACTION_DESCRIPTIONS = {
  listThreats: `List threat IDs from the Abnormal Threat Log. Give a time window filter (receivedTime or latestTimeRemediated) to page; without one Abnormal returns the top 100 IDs. Narrow with sender, recipient, subject, topic, attack type, vector, strategy, impersonated party, remediation status, source or campaign. Returns threats[].threatId, pageNumber and nextPageNumber; use getThreat for the messages. ${PAGE}`,
  getThreat:
    'Get one Abnormal threat (an email campaign) by threatId: recipientCount and its messages (at most 10) with subject, sender, recipient, received time, attack type, strategy and vector, remediation status and abxMessageIdStr. Use it to triage a threat from listThreats.',
  remediateThreat:
    'Remediate (remove from the mailboxes) or unremediate (restore) every message of an Abnormal threat. Abnormal runs it asynchronously and returns action_id and status_url; check the result with getThreatActionStatus until status is done or error.',
  getThreatActionStatus:
    'Get the state of a remediate or unremediate action on an Abnormal threat, from threatId and the action_id of remediateThreat. Returns status (acknowledged, in_progress, done or error) and a description that explains an error.',
  listCases: `List Abnormal cases (account takeover and grouped incidents) with caseId, description, severity, confidence and first observed, last modified and created times. Give a lastModifiedTime filter to page; without one Abnormal returns the top 100 cases. ${PAGE} ${ATO_LICENSE}`,
  getCase: `Get one Abnormal case by caseId: case_status, severity, affectedEmployee, threatIds, remediation_status, firstObserved and genai_summary. ${ATO_LICENSE}`,
  updateCaseStatus: `Set the status of an Abnormal case: action_required, acknowledge_in_progress, acknowledge_resolved, acknowledge_not_an_attack or remediated_externally (records a remediation done outside Abnormal; Abnormal remediates nothing). resolutionStatus and comment apply only to acknowledge_resolved. Asynchronous: returns actionId for getCaseActionStatus. ${ATO_LICENSE}`,
  getCaseActionStatus: `Get the state of a status change on an Abnormal case, from caseId and the actionId of updateCaseStatus. Returns status (acknowledged, in_progress, done or error) and a description that explains an error. ${ATO_LICENSE}`,
  getCaseAnalysis: `Get the analysis of an Abnormal case by caseId: insights (signal and description) and the event timeline (risk events, sign-ins, mail rules, outbound messages, MFA events). ${ATO_LICENSE}`,
  listAbuseCampaigns: `List campaign IDs of the Abnormal AI Security Mailbox (emails users reported). Filter on a lastReportedTime or receivedTime window (Abnormal default: the last 24 hours of reports), sender, recipient, subject, reporter, attack type or judgement, and sort. Returns campaigns[].campaignId, pageNumber and nextPageNumber; use getAbuseCampaign for one campaign. ${PAGE}`,
  getAbuseCampaign:
    "Get one AI Security Mailbox campaign by campaignId: subject, sender, recipient, messageId, first and last reported time, Abnormal's judgementStatus and attackType.",
  submitFalseNegativeReport:
    'File an Abnormal Detection 360 false negative report for an attack email Abnormal missed: recipient and sender addresses, subject, and optionally the received date and a description. Each call files a new report; Abnormal returns no report ID. Returns accepted.',
  listVendorCases: `List vendor case IDs (suspected vendor and supply-chain email compromise). Give a firstObservedTime or lastModifiedTime filter to page. Returns vendorCases[].vendorCaseId, pageNumber and nextPageNumber; use getVendorCase for one case. ${PAGE}`,
  getVendorCase:
    'Get one Abnormal vendor case by its vendorCaseId: vendorDomain, first observed and last modified time, insights and the timeline of related messages (sender, recipient, subject, how it was marked, threatId).',
} as const;
