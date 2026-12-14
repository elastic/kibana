/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, CAMPAIGN_ID, httpError, mockClient, parse, REPEAT, run } from './test_helpers';

describe('abuse campaign, report and vendor case actions', () => {
  it('listAbuseCampaigns sends the filters and the sort', async () => {
    const page = { campaigns: [{ campaignId: CAMPAIGN_ID }], pageNumber: 1 };
    mockClient.get.mockResolvedValueOnce({ data: page });
    const input = {
      filter: 'lastReportedTime gte 2026-11-01T00:00:00Z',
      reporter: 'jdoe@example.com',
      threatType: 'Malicious',
      sortField: 'receivedTime',
      sortOrder: 'asc',
    };
    await expect(run('listAbuseCampaigns', input)).resolves.toEqual(page);
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/abusecampaigns`, {
      params: input,
      ...REPEAT,
    });
  });

  it('listAbuseCampaigns rejects Spam Bomb, a threat-only attack type', () => {
    expect(parse('listAbuseCampaigns', { attackType: 'Spam Bomb' }).success).toBe(false);
  });

  it('getAbuseCampaign reads one campaign', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { campaignId: CAMPAIGN_ID } });
    await expect(run('getAbuseCampaign', { campaignId: CAMPAIGN_ID })).resolves.toEqual({
      campaignId: CAMPAIGN_ID,
    });
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/abusecampaigns/${CAMPAIGN_ID}`, {});
  });

  it('submitFalseNegativeReport posts a false-negative report and returns accepted', async () => {
    mockClient.post.mockResolvedValueOnce({ status: 202, data: '' });
    await expect(
      run('submitFalseNegativeReport', {
        recipientEmail: 'jdoe@example.com',
        senderEmail: 'attacker@example.net',
        subject: 'Urgent invoice',
        receivedDate: '2026-11-30',
        description: 'Invoice fraud from a lookalike domain',
      })
    ).resolves.toEqual({ accepted: true });
    expect(mockClient.post).toHaveBeenCalledWith(`${API}/detection360/reports`, {
      report_type: 'false-negative',
      recipient_email: 'jdoe@example.com',
      sender_email: 'attacker@example.net',
      subject: 'Urgent invoice',
      received_date: '2026-11-30',
      description: 'Invoice fraud from a lookalike domain',
    });
  });

  it('submitFalseNegativeReport needs the addresses and the subject', () => {
    expect(parse('submitFalseNegativeReport', { recipientEmail: 'a@example.com' }).success).toBe(
      false
    );
    expect(
      parse('submitFalseNegativeReport', {
        recipientEmail: 'a@example.com',
        senderEmail: 'b@example.com',
        subject: 'x',
        reportType: 'false-positive',
      }).success
    ).toBe(false);
  });

  it('submitFalseNegativeReport takes receivedDate as YYYY-MM-DD only', () => {
    const report = { recipientEmail: 'a@example.com', senderEmail: 'b@example.com', subject: 'x' };
    expect(
      parse('submitFalseNegativeReport', { ...report, receivedDate: '2026-11-30' }).success
    ).toBe(true);
    for (const receivedDate of ['2026/11/30', '2026-11-30T10:00:00Z', '2026-13-01']) {
      expect(parse('submitFalseNegativeReport', { ...report, receivedDate }).success).toBe(false);
    }
  });

  it('submitFalseNegativeReport throws the platform error of a failed request', async () => {
    mockClient.post.mockRejectedValueOnce(httpError(403));
    await expect(
      run('submitFalseNegativeReport', {
        recipientEmail: 'a@example.com',
        senderEmail: 'b@example.com',
        subject: 'x',
      })
    ).rejects.toThrow('status code 403');
  });

  it('listVendorCases and getVendorCase read the vendor cases', async () => {
    mockClient.get
      .mockResolvedValueOnce({ data: { vendorCases: [{ vendorCaseId: 42 }] } })
      .mockResolvedValueOnce({ data: { vendorCaseId: 42, vendorDomain: 'example.com' } });
    const { vendorCases } = (await run('listVendorCases', {
      filter: 'firstObservedTime gte 2026-11-01T00:00:00Z',
    })) as { vendorCases: Array<{ vendorCaseId: number }> };
    await expect(run('getVendorCase', { caseId: vendorCases[0].vendorCaseId })).resolves.toEqual({
      vendorCaseId: 42,
      vendorDomain: 'example.com',
    });
    expect(mockClient.get.mock.calls.map(([url]) => url)).toEqual([
      `${API}/vendor-cases`,
      `${API}/vendor-cases/42`,
    ]);
  });

  it.each([
    ['listAbuseCampaigns', { filter: 'x'.repeat(513) }],
    ['listAbuseCampaigns', { pageSize: 'ten' }],
    ['getAbuseCampaign', { campaignId: '' }],
    [
      'submitFalseNegativeReport',
      { recipientEmail: 'x'.repeat(513), senderEmail: 'b@example.com', subject: 'x' },
    ],
    [
      'submitFalseNegativeReport',
      { recipientEmail: ' ', senderEmail: 'b@example.com', subject: 'x' },
    ],
    ['listVendorCases', { filter: 'x'.repeat(513) }],
    ['getVendorCase', {}],
    ['getVendorCase', { caseId: 'x'.repeat(129) }],
    ['getVendorCase', { caseId: -1 }],
    ['getVendorCase', { caseId: 4.2 }],
  ])('%s rejects invalid input case %#', (name, input) => {
    expect(parse(name, input).success).toBe(false);
  });
});
