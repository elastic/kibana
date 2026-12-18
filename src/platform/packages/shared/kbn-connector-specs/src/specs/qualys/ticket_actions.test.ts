/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { answer, expectInputs, mockCtx, runAction, sentRequests } from './test_helpers';

const ticketList = (inner: string) =>
  `<?xml version="1.0" encoding="UTF-8" ?><REMEDIATION_TICKETS><HEADER><USER_LOGIN>api_user</USER_LOGIN></HEADER>${inner}</REMEDIATION_TICKETS>`;

const TICKET = `<TICKET><NUMBER>000123</NUMBER><DUE_DATETIME>2026-12-31T00:00:00Z</DUE_DATETIME><CURRENT_STATE>OPEN</CURRENT_STATE>
  <ASSIGNEE><NAME>Api User</NAME><LOGIN>api_user</LOGIN></ASSIGNEE><DETECTION><IP>10.50.0.1</IP></DETECTION>
  <VULNINFO><TITLE><![CDATA[OpenSSL]]></TITLE><QID>38170</QID><SEVERITY>4</SEVERITY></VULNINFO></TICKET>`;

describe('listRemediationTickets', () => {
  it('maps the tickets and pages from the ticket after the last one', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(
        ticketList(
          `<TICKET_LIST>${TICKET}</TICKET_LIST><TRUNCATION last="000123">Truncated after 1000 records</TRUNCATION>`
        )
      )
    );
    const result = await runAction('listRemediationTickets', ctx, {
      states: ['OPEN', 'RESOLVED'],
      qids: '38170',
    });
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'GET',
      url: 'https://qualysapi.qualys.com/msp/ticket_list.php',
      params: { states: 'OPEN,RESOLVED', qids: '38170' },
    });
    expect(result).toEqual({
      tickets: [
        {
          number: '000123',
          state: 'OPEN',
          assignee: 'api_user',
          dueDatetime: '2026-12-31T00:00:00Z',
          ip: '10.50.0.1',
          qid: '38170',
          title: 'OpenSSL',
          severity: 4,
        },
      ],
      truncated: true,
      nextSinceTicketNumber: '124',
    });
  });

  it('reports no next page when the list is complete', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(ticketList(`<TICKET_LIST>${TICKET}</TICKET_LIST>`))
    );
    const result = await runAction('listRemediationTickets', ctx, { ticketNumbers: '123' });
    expect(result.truncated).toBe(false);
    expect(result).not.toHaveProperty('nextSinceTicketNumber');
  });

  it('needs a filter and at most 10 QIDs', () => {
    expectInputs('listRemediationTickets', [
      [{}, false],
      [{ states: ['OPEN'] }, true],
      [{ qids: '1,2,3,4,5,6,7,8,9,10' }, true],
      [{ qids: '1,2,3,4,5,6,7,8,9,10,11' }, false],
      [{ states: ['open'] }, false],
      [{ modifiedSinceDatetime: '2026-12-01' }, true],
    ]);
  });
});

const editOutput = (inner: string) =>
  `<?xml version="1.0" encoding="UTF-8" ?><TICKET_EDIT_OUTPUT><HEADER><USER_LOGIN>api_user</USER_LOGIN></HEADER>${inner}</TICKET_EDIT_OUTPUT>`;

describe('editRemediationTicket', () => {
  it('returns the changed and the skipped tickets', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(
        editOutput(
          `<CHANGES count="1"><TICKET_NUMBER_LIST><TICKET_NUMBER>000123</TICKET_NUMBER></TICKET_NUMBER_LIST></CHANGES>
          <SKIPPED count="1"><TICKET_LIST><TICKET><NUMBER>000124</NUMBER><REASON>Ticket already in state IGNORED</REASON></TICKET></TICKET_LIST></SKIPPED>`
        )
      )
    );
    const result = await runAction('editRemediationTicket', ctx, {
      ticketNumbers: '123-124',
      changeState: 'IGNORED',
      reopenIgnoredDays: 30,
      addComment: 'Accepted risk',
    });
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'POST',
      url: 'https://qualysapi.qualys.com/msp/ticket_edit.php',
      data: 'ticket_numbers=123-124&change_state=IGNORED&add_comment=Accepted+risk&reopen_ignored_days=30',
    });
    expect(result).toEqual({
      changed: ['000123'],
      changedCount: 1,
      skipped: [{ number: '000124', reason: 'Ticket already in state IGNORED' }],
    });
  });

  it('succeeds when every ticket is already in the state asked for', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(
        editOutput(
          '<SKIPPED><TICKET_LIST><TICKET><NUMBER>000123</NUMBER><REASON>already OPEN</REASON></TICKET></TICKET_LIST></SKIPPED>'
        )
      )
    );
    const result = await runAction('editRemediationTicket', ctx, {
      ticketNumbers: '123',
      changeState: 'OPEN',
    });
    expect(result).toEqual({
      changed: [],
      changedCount: 0,
      skipped: [{ number: '000123', reason: 'already OPEN' }],
    });
  });

  it('fails when Qualys knows none of the tickets', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(answer(editOutput('')));
    await expect(
      runAction('editRemediationTicket', ctx, { ticketNumbers: '999', changeState: 'OPEN' })
    ).rejects.toThrow('editRemediationTicket found none of the tickets 999');
  });

  it('checks its inputs', () => {
    expectInputs('editRemediationTicket', [
      [{ ticketNumbers: '1', changeAssignee: 'jdoe' }, true],
      [{ ticketNumbers: '1' }, false],
      [{ changeState: 'OPEN' }, false],
      [{ ticketNumbers: '1', changeState: 'CLOSED' }, false],
      [{ ticketNumbers: '1', changeState: 'OPEN', reopenIgnoredDays: 30 }, false],
      [{ ticketNumbers: '1', changeState: 'IGNORED', reopenIgnoredDays: 731 }, false],
      [{ ticketNumbers: '1', addComment: 'café' }, false],
      [{ ticketNumbers: '1', addComment: 'x', note: 'y' }, false],
    ]);
  });

  it.each<[string, Record<string, unknown>, string]>([
    [
      'state IGNORED with reopen days',
      { changeState: 'IGNORED', reopenIgnoredDays: 30 },
      'change_state=IGNORED&reopen_ignored_days=30',
    ],
    [
      'state, assignee and comment',
      { changeState: 'RESOLVED', changeAssignee: 'jdoe', addComment: 'Fixed' },
      'change_state=RESOLVED&change_assignee=jdoe&add_comment=Fixed',
    ],
    ['a comment', { addComment: 'Fixed' }, 'add_comment=Fixed'],
    ['an assignee', { changeAssignee: 'jdoe' }, 'change_assignee=jdoe'],
  ])('sends exactly the inputs set: %s', async (_name, input, rest) => {
    const ctx = mockCtx();
    ctx.client.request.mockResolvedValueOnce(
      answer(
        editOutput(
          '<CHANGES count="1"><TICKET_NUMBER_LIST><TICKET_NUMBER>000123</TICKET_NUMBER></TICKET_NUMBER_LIST></CHANGES>'
        )
      )
    );
    const result = await runAction('editRemediationTicket', ctx, {
      ticketNumbers: '123',
      ...input,
    });
    expect(sentRequests(ctx)).toHaveLength(1);
    expect(sentRequests(ctx)[0].data).toBe(`ticket_numbers=123&${rest}`);
    expect(result).toEqual({ changed: ['000123'], changedCount: 1, skipped: [] });
  });

  it('refuses a combination without a change or with reopen days but no IGNORED', () => {
    expectInputs('editRemediationTicket', [
      [{ ticketNumbers: '123' }, false],
      [
        {
          ticketNumbers: '123',
          changeAssignee: 'jdoe',
          addComment: 'Fixed',
          reopenIgnoredDays: 30,
        },
        false,
      ],
    ]);
  });
});
