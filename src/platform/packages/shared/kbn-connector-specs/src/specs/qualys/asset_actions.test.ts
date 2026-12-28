/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  answer,
  expectInputs,
  httpError,
  listOutput,
  mockCtx,
  runAction,
  sentRequests,
  simpleError,
  simpleReturn,
} from './test_helpers';

const WARNING =
  '<WARNING><CODE>1980</CODE><TEXT>1 record limit exceeded.</TEXT><URL><![CDATA[https://qualysapi.qualys.com/api/6.0/fo/asset/host/vm/detection/?action=list&truncation_limit=1&id_min=1002]]></URL></WARNING>';

describe('listHostDetections', () => {
  const page = listOutput(
    'HOST_LIST_VM_DETECTION_OUTPUT',
    `<HOST_LIST><HOST><ID>1001</ID><IP>10.0.0.5</IP><TRACKING_METHOD>IP</TRACKING_METHOD><OS><![CDATA[Windows 10]]></OS><DNS><![CDATA[ws5.corp]]></DNS>
      <DETECTION_LIST><DETECTION><QID>38170</QID><TYPE>Confirmed</TYPE><SEVERITY>4</SEVERITY><STATUS>Active</STATUS>
      <FIRST_FOUND_DATETIME>2026-11-01T00:00:00Z</FIRST_FOUND_DATETIME><LAST_FOUND_DATETIME>2026-12-01T00:00:00Z</LAST_FOUND_DATETIME>
      <QDS severity="HIGH">72</QDS></DETECTION></DETECTION_LIST></HOST></HOST_LIST>${WARNING}`
  );

  it('maps hosts and detections and returns the next page cursor', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(answer(page));
    const result = await runAction('listHostDetections', ctx, { truncationLimit: 1 });
    expect(result).toEqual({
      hosts: [
        {
          id: '1001',
          ip: '10.0.0.5',
          dns: 'ws5.corp',
          netbios: undefined,
          os: 'Windows 10',
          trackingMethod: 'IP',
          detections: [
            {
              qid: '38170',
              type: 'Confirmed',
              severity: 4,
              status: 'Active',
              firstFoundDatetime: '2026-11-01T00:00:00Z',
              lastFoundDatetime: '2026-12-01T00:00:00Z',
              qds: 72,
            },
          ],
        },
      ],
      truncated: true,
      nextIdMin: '1002',
    });
  });

  it('sends the filters as Qualys query parameters', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(listOutput('HOST_LIST_VM_DETECTION_OUTPUT', ''))
    );
    const result = await runAction('listHostDetections', ctx, {
      ips: '10.0.0.1-10.0.0.9',
      qids: '38170,68518-68522',
      status: ['New', 'Re-Opened'],
      severities: '4-5',
      showQds: true,
      tagSetInclude: 'Prod,DMZ',
      tagSetBy: 'name',
      idMin: '1002',
    });
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'GET',
      url: 'https://qualysapi.qualys.com/api/6.0/fo/asset/host/vm/detection/',
      params: {
        action: 'list',
        truncation_limit: '100',
        ips: '10.0.0.1-10.0.0.9',
        qids: '38170,68518-68522',
        status: 'New,Re-Opened',
        severities: '4-5',
        show_qds: '1',
        use_tags: '1',
        tag_set_by: 'name',
        tag_set_include: 'Prod,DMZ',
        id_min: '1002',
      },
    });
    expect(result).toEqual({ hosts: [], truncated: false });
  });

  it('sends no tag or QDS parameters when they are not asked for', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(listOutput('HOST_LIST_VM_DETECTION_OUTPUT', ''))
    );
    await runAction('listHostDetections', ctx, { tagSetBy: 'name', showQds: false });
    expect(sentRequests(ctx)[0].params).toEqual({
      action: 'list',
      truncation_limit: '100',
      show_results: '0',
    });
  });

  it('checks its inputs', () => {
    expectInputs('listHostDetections', [
      [{}, true],
      [{ truncationLimit: 1000 }, true],
      [{ truncationLimit: 1001 }, false],
      [{ truncationLimit: 0 }, false],
      [{ qids: '38170;1' }, false],
      [{ severities: '6' }, false],
      [{ status: ['Closed'] }, false],
      [{ idMin: ' ' }, false],
      [{ ips: 'x'.repeat(2001) }, false],
    ]);
  });
});

describe('listVulnerabilities', () => {
  it('maps vulnerabilities and builds the QID list', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(
        listOutput(
          'KNOWLEDGE_BASE_VULN_LIST_OUTPUT',
          `<VULN_LIST><VULN><QID>730917</QID><VULN_TYPE>Vulnerability</VULN_TYPE><SEVERITY_LEVEL>5</SEVERITY_LEVEL>
          <TITLE><![CDATA[PAN-OS GlobalProtect Command Injection]]></TITLE><CATEGORY>Firewall</CATEGORY><PATCHABLE>1</PATCHABLE>
          <CVE_LIST><CVE><ID><![CDATA[CVE-2024-3400]]></ID></CVE></CVE_LIST><CVSS><BASE source="service">10</BASE></CVSS>
          <CVSS_V3><BASE>10.0</BASE></CVSS_V3></VULN><VULN><QID>730918</QID><PATCHABLE>0</PATCHABLE></VULN></VULN_LIST>`
        )
      )
    );
    const result = await runAction('listVulnerabilities', ctx, { ids: '730917-730918' });
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'POST',
      url: 'https://qualysapi.qualys.com/api/4.0/fo/knowledge_base/vuln/',
      params: { action: 'list' },
      data: 'ids=730917-730918&details=Basic',
    });
    expect(result.qidList).toBe('730917,730918');
    expect((result.vulnerabilities as unknown[])[0]).toEqual({
      qid: '730917',
      title: 'PAN-OS GlobalProtect Command Injection',
      vulnType: 'Vulnerability',
      severityLevel: 5,
      category: 'Firewall',
      patchable: true,
      cveIds: ['CVE-2024-3400'],
      cvssBase: 10,
      cvss3Base: 10,
      diagnosis: undefined,
      solution: undefined,
    });
    expect((result.vulnerabilities as Array<{ patchable: boolean }>)[1].patchable).toBe(false);
  });

  it('lists the QIDs and ranges of a details None answer', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(
        listOutput(
          'KNOWLEDGE_BASE_VULN_LIST_OUTPUT',
          '<ID_SET><ID>38919</ID><ID>38921</ID><ID_RANGE>38923-38925</ID_RANGE></ID_SET>'
        )
      )
    );
    const result = await runAction('listVulnerabilities', ctx, {
      ids: '38919-38925',
      details: 'None',
    });
    expect(result).toEqual({
      vulnerabilities: [{ qid: '38919' }, { qid: '38921' }],
      qidList: '38919,38921,38923-38925',
    });
  });

  it('needs a filter, because Qualys would return the whole KnowledgeBase', () => {
    expectInputs('listVulnerabilities', [
      [{}, false],
      [{ details: 'All' }, false],
      [{ ids: '38170' }, true],
      [{ idMin: '1', idMax: '100' }, true],
      [{ cve: 'CVE-2024-3400' }, false],
      [{ ids: '1', details: 'Full' }, false],
    ]);
  });
});

describe('listAssetHosts', () => {
  it('maps hosts with tags, sends show_tags by default and pages with id_min', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(
        listOutput(
          'HOST_LIST_OUTPUT',
          `<HOST_LIST><HOST><ID>1001</ID><IP>10.0.0.5</IP><TRACKING_METHOD>IP</TRACKING_METHOD><NETWORK_ID>0</NETWORK_ID>
          <NETBIOS><![CDATA[WS5]]></NETBIOS><TAGS><TAG><TAG_ID>7</TAG_ID><NAME><![CDATA[Prod]]></NAME></TAG></TAGS>
          <ASSET_GROUP_IDS>11,12</ASSET_GROUP_IDS></HOST></HOST_LIST>${WARNING}`
        )
      )
    );
    const result = await runAction('listAssetHosts', ctx, {
      ips: '10.0.0.5',
      details: 'Basic/AGs',
    });
    expect(sentRequests(ctx)[0]).toMatchObject({
      url: 'https://qualysapi.qualys.com/api/6.0/fo/asset/host/',
      params: {
        action: 'list',
        truncation_limit: '100',
        details: 'Basic/AGs',
        show_tags: '1',
        ips: '10.0.0.5',
      },
    });
    expect(result).toEqual({
      hosts: [
        {
          id: '1001',
          ip: '10.0.0.5',
          dns: undefined,
          netbios: 'WS5',
          os: undefined,
          trackingMethod: 'IP',
          networkId: '0',
          tags: [{ id: '7', name: 'Prod' }],
          assetGroupIds: '11,12',
        },
      ],
      truncated: true,
      nextIdMin: '1002',
    });
  });

  it('lists the host IDs and ranges of a details None answer and keeps the page cursor', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(
        listOutput(
          'HOST_LIST_OUTPUT',
          `<ID_SET><ID>425474634</ID><ID_RANGE>425483476-425483478</ID_RANGE></ID_SET>${WARNING}`
        )
      )
    );
    const result = await runAction('listAssetHosts', ctx, {
      ips: '10.50.4.150-10.50.4.160',
      details: 'None',
    });
    expect(sentRequests(ctx)[0].params).toMatchObject({ details: 'None' });
    expect(result).toEqual({
      hosts: [{ id: '425474634' }],
      hostIds: '425474634,425483476-425483478',
      truncated: true,
      nextIdMin: '1002',
    });
  });

  it('leaves show_tags out when showTags is false', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(answer(listOutput('HOST_LIST_OUTPUT', '')));
    await runAction('listAssetHosts', ctx, { showTags: false });
    expect(sentRequests(ctx)[0].params).toEqual({
      action: 'list',
      truncation_limit: '100',
      details: 'Basic',
    });
  });

  it('fails with the Qualys code of an invalid parameter answered with HTTP 200', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(simpleError('1905', 'parameter ids has invalid value'))
    );
    await expect(runAction('listAssetHosts', ctx, { ids: '1' })).rejects.toThrow(
      'listAssetHosts failed: Qualys error 1905: parameter ids has invalid value'
    );
  });
});

describe('listAssetGroups', () => {
  it('maps groups with their IPs and ranges', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(
        listOutput(
          'ASSET_GROUP_LIST_OUTPUT',
          `<ASSET_GROUP_LIST><ASSET_GROUP><ID>11</ID><TITLE><![CDATA[Lab]]></TITLE>
          <IP_SET><IP>10.50.0.1</IP><IP_RANGE>10.50.1.1-10.50.1.9</IP_RANGE></IP_SET></ASSET_GROUP></ASSET_GROUP_LIST>`
        )
      )
    );
    const result = await runAction('listAssetGroups', ctx, { title: 'Lab' });
    expect(sentRequests(ctx)[0]).toMatchObject({
      url: 'https://qualysapi.qualys.com/api/2.0/fo/asset/group/',
      params: { action: 'list', truncation_limit: '100', title: 'Lab' },
    });
    expect(result).toEqual({
      assetGroups: [
        { id: '11', title: 'Lab', ips: ['10.50.0.1', '10.50.1.1-10.50.1.9'], networkId: undefined },
      ],
      truncated: false,
    });
  });
});

describe('addAsset', () => {
  it('adds the IPs to VM only by default and returns the Qualys text', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(simpleReturn('IPs successfully added to Vulnerability Management'))
    );
    const result = await runAction('addAsset', ctx, { ips: '10.50.0.7', comment: 'lab' });
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'POST',
      url: 'https://qualysapi.qualys.com/api/2.0/fo/asset/ip/',
      params: { action: 'add' },
      data: 'ips=10.50.0.7&enable_vm=1&comment=lab',
    });
    expect(result).toEqual({
      message: 'IPs successfully added to Vulnerability Management',
      ips: '10.50.0.7',
    });
  });

  it('sends enable_vm 0 and enable_pc 1 for Policy Compliance only', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(answer(simpleReturn('ok')));
    await runAction('addAsset', ctx, { ips: '10.50.0.0/24', enableVm: false, enablePc: true });
    expect(sentRequests(ctx)[0].data).toBe('ips=10.50.0.0%2F24&enable_vm=0&enable_pc=1');
  });

  it('checks its inputs', () => {
    expectInputs('addAsset', [
      [{ ips: '10.0.0.1' }, true],
      [{}, false],
      [{ ips: '  ' }, false],
      [{ ips: '10.0.0.1', enableVm: false }, false],
      [{ ips: '10.0.0.1', unknown: 1 }, false],
      [{ ips: 'host.example' }, false],
    ]);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['the IPs only', {}, 'ips=10.50.0.7&enable_vm=1'],
    [
      'Policy Compliance, comment and asset group',
      { enablePc: true, comment: 'lab', assetGroupTitle: 'Lab AG' },
      'ips=10.50.0.7&enable_vm=1&enable_pc=1&comment=lab&ag_title=Lab+AG',
    ],
    [
      'Vulnerability Management and asset group',
      { enableVm: true, assetGroupTitle: 'Lab AG' },
      'ips=10.50.0.7&enable_vm=1&ag_title=Lab+AG',
    ],
    [
      'Vulnerability Management off, Policy Compliance and comment',
      { enableVm: false, enablePc: true, comment: 'lab' },
      'ips=10.50.0.7&enable_vm=0&enable_pc=1&comment=lab',
    ],
    ['a comment', { comment: 'lab' }, 'ips=10.50.0.7&enable_vm=1&comment=lab'],
    ['Policy Compliance', { enablePc: true }, 'ips=10.50.0.7&enable_vm=1&enable_pc=1'],
  ])('sends exactly the inputs set: %s', async (_name, input, data) => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(answer(simpleReturn('IPs successfully added')));
    const result = await runAction('addAsset', ctx, { ips: '10.50.0.7', ...input });
    expect(sentRequests(ctx)).toHaveLength(1);
    expect(sentRequests(ctx)[0].data).toBe(data);
    expect(result).toEqual({ message: 'IPs successfully added', ips: '10.50.0.7' });
  });

  it.each([403, 409])('throws HTTP %i once as the platform error', async (status) => {
    const ctx = mockCtx();
    const error = httpError(status, 'denied');
    ctx.client.request.mockRejectedValueOnce(error);
    await expect(runAction('addAsset', ctx, { ips: '10.50.0.7' })).rejects.toBe(error);
    expect(sentRequests(ctx)).toHaveLength(1);
  });

  it('fails with the Qualys code and text of refused IPs', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(simpleError('1905', 'parameter ag_title is required for a Unit Manager'))
    );
    const error = (await runAction('addAsset', ctx, { ips: '10.50.0.7' }).catch(
      (e: Error) => e
    )) as Error;
    expect(error.message).toBe(
      'addAsset failed: Qualys error 1905: parameter ag_title is required for a Unit Manager'
    );
    expect(error.message).not.toContain('test-password');
  });
});
