/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ticketActions } from './ticket_actions';
import {
  answering,
  itopObject,
  NOTHING_FOUND,
  run,
  sentOperation,
  VENDOR_REFUSALS,
} from './test_helpers';

const SEARCH_FIELDS =
  'id,ref,title,status,operational_status,priority,impact,urgency,org_id,org_name,team_id_friendlyname,agent_id_friendlyname,start_date,last_update';
const TICKET_FIELDS = `${SEARCH_FIELDS},description,origin,caller_id,caller_id_friendlyname,team_id,agent_id,service_id,service_name,servicesubcategory_id,servicesubcategory_name,resolution_date,close_date,resolution_code,solution,pending_reason,functionalcis_list,public_log,private_log`;
const WRITE_FIELDS =
  'id,ref,title,status,operational_status,priority,team_id_friendlyname,agent_id_friendlyname';

// The answers of iTop 3.3.0-1 and 3.2.3-3 to these operations.
const FOUND_INCIDENT = {
  id: '8',
  ref: 'I-000013',
  title: 'Alert I',
  status: 'new',
  priority: '4',
  impact: '1',
  urgency: '4',
  org_id: '3',
  org_name: 'Demo',
  team_id_friendlyname: '',
  agent_id_friendlyname: ' ',
  start_date: '2026-12-27 21:48:20',
  last_update: '2026-12-27 21:48:20',
};
const INCIDENT = {
  ...FOUND_INCIDENT,
  description: '<p>x</p>',
  operational_status: 'ongoing',
  origin: 'phone',
  caller_id: '0',
  resolution_code: 'assistance',
  solution: '',
  functionalcis_list: [
    {
      functionalci_id: '1',
      functionalci_name: 'Server1',
      impact: '',
      impact_code: 'manual',
      friendlyname: 'Server1 / I-000013',
      functionalci_id_friendlyname: 'Server1',
      functionalci_id_finalclass_recall: 'Server',
      functionalci_id_obsolescence_flag: '',
    },
  ],
  public_log: { entries: [] },
  private_log: { entries: [] },
};
const USER_REQUEST = {
  id: '3',
  ref: 'R-000003',
  title: 'Alert K',
  description: '<p>x</p>',
  status: 'new',
  operational_status: 'ongoing',
  request_type: 'incident',
};

const found = (total: number, objects: object) => ({
  code: 0,
  message: `Found: ${total}`,
  objects,
});
const changed = (itopClass: string, fields: { id: string }, message = 'updated') => ({
  code: 0,
  message: null,
  objects: itopObject(itopClass, fields, message),
});
const incident12 = { class: 'Incident', ticketId: '12' };

describe('iTop ticket actions', () => {
  describe('searchTickets', () => {
    const inText = (plain: string, saved = plain) =>
      `(t.ref LIKE '%${plain}%' OR t.title LIKE '%${plain}%' OR t.description LIKE '%${saved}%')`;
    const linkedTo =
      'JOIN lnkFunctionalCIToTicket AS l ON l.ticket_id = t.id WHERE l.functionalci_id';

    it.each([
      [{}, 'SELECT Incident AS t'],
      [{ class: 'UserRequest' }, 'SELECT UserRequest AS t'],
      [{ text: 'I-000013' }, `SELECT Incident AS t WHERE ${inText('I-000013')}`],
      [{ status: ['ongoing'] }, `SELECT Incident AS t WHERE t.operational_status IN ('ongoing')`],
      [
        { status: ['ongoing', 'resolved'] },
        `SELECT Incident AS t WHERE t.operational_status IN ('ongoing','resolved')`,
      ],
      [
        { status: ['ongoing', 'resolved', 'closed'] },
        `SELECT Incident AS t WHERE t.operational_status IN ('ongoing','resolved','closed')`,
      ],
      [{ configurationItemId: '1' }, `SELECT Incident AS t ${linkedTo} = '1'`],
      [
        { text: 'alert-1', status: ['ongoing', 'resolved'] },
        `SELECT Incident AS t WHERE ${inText(
          'alert-1'
        )} AND t.operational_status IN ('ongoing','resolved')`,
      ],
      [
        { text: 'alert-1', configurationItemId: '1' },
        `SELECT Incident AS t JOIN lnkFunctionalCIToTicket AS l ON l.ticket_id = t.id WHERE ${inText(
          'alert-1'
        )} AND l.functionalci_id = '1'`,
      ],
      [
        { status: ['closed'], configurationItemId: '1' },
        `SELECT Incident AS t JOIN lnkFunctionalCIToTicket AS l ON l.ticket_id = t.id WHERE t.operational_status IN ('closed') AND l.functionalci_id = '1'`,
      ],
      [
        { text: 'alert-1', status: ['ongoing', 'resolved'], configurationItemId: '1' },
        `SELECT Incident AS t JOIN lnkFunctionalCIToTicket AS l ON l.ticket_id = t.id WHERE ${inText(
          'alert-1'
        )} AND t.operational_status IN ('ongoing','resolved') AND l.functionalci_id = '1'`,
      ],
      // iTop saves `a < b` as `a &lt; b` in a description, and as it is in a title.
      [
        { text: 'if a < b && "c"' },
        `SELECT Incident AS t WHERE ${inText('if a < b && "c"', 'if a &lt; b &amp;&amp; "c"')}`,
      ],
      [
        { text: "x' OR 1=1 OR title = 'x" },
        `SELECT Incident AS t WHERE ${inText(String.raw`x\' OR 1=1 OR title = \'x`)}`,
      ],
    ])('searches with %j', async (input, key) => {
      const request = answering(found(1, itopObject('Incident', FOUND_INCIDENT)));
      await expect(
        run(ticketActions.searchTickets, request, { class: 'Incident', ...input })
      ).resolves.toEqual({ total: 1, items: [{ class: 'Incident', ...FOUND_INCIDENT }] });
      expect(request).toHaveBeenCalledTimes(1);
      expect(sentOperation(request)).toEqual({
        operation: 'core/get',
        class: 'Incident',
        ...('class' in input && { class: input.class }),
        key,
        output_fields: SEARCH_FIELDS,
        limit: '20',
        page: '1',
      });
    });

    it('asks for one page', async () => {
      const request = answering(NOTHING_FOUND);
      await expect(
        run(ticketActions.searchTickets, request, { class: 'Incident', limit: 2, page: 200 })
      ).resolves.toEqual({ total: 0, items: [] });
      expect(sentOperation(request)).toMatchObject({ limit: '2', page: '200' });
    });
  });

  describe('getTicket', () => {
    // iTop 3.2.3 refuses a field that the class does not have.
    it.each([
      ['Incident', INCIDENT, TICKET_FIELDS],
      ['UserRequest', USER_REQUEST, `${TICKET_FIELDS},request_type`],
    ])('reads the fields of an %s', async (itopClass, fields, outputFields) => {
      const request = answering(found(1, itopObject(itopClass, fields)));
      await expect(
        run(ticketActions.getTicket, request, { class: itopClass, ticketId: fields.id })
      ).resolves.toEqual({ class: itopClass, ...fields });
      expect(request).toHaveBeenCalledTimes(1);
      expect(sentOperation(request)).toEqual({
        operation: 'core/get',
        class: itopClass,
        key: fields.id,
        output_fields: outputFields,
      });
    });

    it('fails when the ticket is not there', async () => {
      await expect(
        run(ticketActions.getTicket, answering(NOTHING_FOUND), { ...incident12, ticketId: '9999' })
      ).rejects.toThrow(
        'iTop found no Incident with ID 9999, or the account has no right to see it.'
      );
    });
  });

  const everyField = {
    title: 'Alert <T> & "q"',
    description: 'Process <unknown> started\nif a < b & c > d\nlast line',
    urgency: 2,
    impact: 1,
    requestType: 'incident',
    callerId: '3',
    serviceId: '6',
    serviceSubcategoryId: '1',
  };
  const everyItopField = {
    title: 'Alert <T> & "q"',
    description: 'Process &lt;unknown&gt; started<br>if a &lt; b &amp; c &gt; d<br>last line',
    urgency: '2',
    impact: '1',
    request_type: 'incident',
    caller_id: '3',
    service_id: '6',
    servicesubcategory_id: '1',
  };

  it.each([
    [
      'only what iTop requires',
      { class: 'Incident', organizationId: '3', title: 'Alert A', description: 'text' },
      { org_id: '3', title: 'Alert A', description: 'text' },
      { id: '1', ref: 'I-000001', status: 'new' },
    ],
    [
      'every field',
      {
        class: 'UserRequest',
        organizationId: '3',
        ...everyField,
        origin: 'monitoring',
        configurationItemIds: ['1', '18'],
      },
      {
        org_id: '3',
        ...everyItopField,
        origin: 'monitoring',
        functionalcis_list: [{ functionalci_id: '1' }, { functionalci_id: '18' }],
      },
      { id: '4', ref: 'R-000004', status: 'new' },
    ],
  ])('creates a ticket with %s', async (_label, input, fields, ticket) => {
    const request = answering(changed(input.class, ticket, 'created'));
    await expect(run(ticketActions.createTicket, request, input)).resolves.toEqual({
      class: input.class,
      ...ticket,
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(sentOperation(request)).toEqual({
      operation: 'core/create',
      comment: 'Elastic',
      class: input.class,
      fields,
      output_fields: WRITE_FIELDS,
    });
  });

  it.each([
    [
      'updateTicket',
      { title: 'Alert A changed 2', urgency: 2, impact: 1 },
      {
        operation: 'core/update',
        fields: { title: 'Alert A changed 2', urgency: '2', impact: '1' },
      },
      { id: '12', title: 'Alert A changed 2', priority: '1' },
    ],
    [
      'updateTicket',
      { ...everyField, teamId: '51', agentId: '32' },
      { operation: 'core/update', fields: { ...everyItopField, team_id: '51', agent_id: '32' } },
      { id: '12', status: 'assigned', agent_id_friendlyname: 'Marguerite Duras' },
    ],
    // A log takes plain text, so its text is not converted.
    [
      'addLogEntry',
      { message: 'Process <unknown>\nline 2', visibility: 'private' },
      {
        operation: 'core/update',
        fields: {
          private_log: { add_item: { message: 'Process <unknown>\nline 2', format: 'text' } },
        },
      },
      { id: '12', status: 'resolved' },
    ],
    [
      'addLogEntry',
      { message: 'Process <unknown>\nline 2', visibility: 'public' },
      {
        operation: 'core/update',
        fields: {
          public_log: { add_item: { message: 'Process <unknown>\nline 2', format: 'text' } },
        },
      },
      { id: '12', status: 'resolved' },
    ],
    [
      'assignTicket',
      { teamId: '51', agentId: '29' },
      {
        operation: 'core/apply_stimulus',
        stimulus: 'ev_assign',
        fields: { team_id: '51', agent_id: '29' },
      },
      {
        id: '12',
        status: 'assigned',
        team_id_friendlyname: 'Helpdesk',
        agent_id_friendlyname: 'Jules Verne',
      },
    ],
    [
      'resolveTicket',
      { solution: 'Killed <unknown>\nif a < b\nend' },
      {
        operation: 'core/apply_stimulus',
        stimulus: 'ev_resolve',
        fields: { solution: 'Killed &lt;unknown&gt;<br>if a &lt; b<br>end' },
      },
      { id: '12', status: 'resolved', operational_status: 'resolved' },
    ],
    [
      'resolveTicket',
      { solution: 'done', resolutionCode: 'other' },
      {
        operation: 'core/apply_stimulus',
        stimulus: 'ev_resolve',
        fields: { solution: 'done', resolution_code: 'other' },
      },
      { id: '12', status: 'resolved', operational_status: 'resolved' },
    ],
    [
      'reopenTicket',
      {},
      { operation: 'core/apply_stimulus', stimulus: 'ev_reopen', fields: {} },
      { id: '12', status: 'assigned', operational_status: 'ongoing' },
    ],
  ])('%s sends only what %j asks for', async (name, input, operation, ticket) => {
    const request = answering(changed('Incident', ticket));
    await expect(run(ticketActions[name], request, { ...incident12, ...input })).resolves.toEqual({
      class: 'Incident',
      ...ticket,
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(sentOperation(request)).toEqual({
      ...operation,
      comment: 'Elastic',
      class: 'Incident',
      key: '12',
      output_fields: WRITE_FIELDS,
    });
  });

  const changes: Array<[string, object]> = [
    ['updateTicket', { title: 'x' }],
    ['addLogEntry', { message: 'x', visibility: 'public' }],
    ['assignTicket', { teamId: '51', agentId: '29' }],
    ['resolveTicket', { solution: 'x' }],
    ['reopenTicket', {}],
  ];
  it.each(changes)('%s never reports a change that iTop did not make', async (name, input) => {
    const change = (body: unknown) =>
      run(ticketActions[name], answering(body), { ...incident12, ...input });
    for (const refusal of VENDOR_REFUSALS) {
      await expect(change(refusal)).rejects.toThrow(refusal.message);
    }
    // The answer of iTop when a change of state does not go through.
    await expect(change({ code: 0, message: null, objects: null })).rejects.toThrow(
      'iTop did not apply the change to Incident 12. Read the ticket before you try again.'
    );
  });

  it('fails when iTop refuses to create the ticket', async () => {
    const unknownClass = { code: 100, message: "Error: Unknown class 'Incident'" };
    await expect(
      run(ticketActions.createTicket, answering(unknownClass), {
        class: 'Incident',
        organizationId: '3',
        title: 'Alert C',
        description: 'text',
      })
    ).rejects.toThrow("iTop refused the request (code 100): Error: Unknown class 'Incident'");
  });

  describe('searchReferenceData', () => {
    it.each([
      [
        { type: 'Organization', nameContains: 'dep' },
        "SELECT Organization WHERE friendlyname LIKE '%dep%'",
        'id,friendlyname,status',
      ],
      [
        { type: 'Person', nameContains: 'verne' },
        "SELECT Person WHERE friendlyname LIKE '%verne%' OR email LIKE '%verne%'",
        'id,friendlyname,email,org_id,org_name',
      ],
      [{ type: 'Team' }, 'SELECT Team', 'id,friendlyname,org_name,persons_list'],
      [
        { type: 'Service', nameContains: "l'accueil" },
        String.raw`SELECT Service WHERE friendlyname LIKE '%l\'accueil%'`,
        'id,friendlyname,organization_name,status',
      ],
      [
        { type: 'ServiceSubcategory', nameContains: 'office' },
        "SELECT ServiceSubcategory WHERE friendlyname LIKE '%office%'",
        'id,friendlyname,service_id,service_name,request_type,status',
      ],
    ])('searches with %j', async (input, key, outputFields) => {
      const request = answering(NOTHING_FOUND);
      await expect(run(ticketActions.searchReferenceData, request, input)).resolves.toEqual({
        total: 0,
        items: [],
      });
      expect(request).toHaveBeenCalledTimes(1);
      expect(sentOperation(request)).toEqual({
        operation: 'core/get',
        class: input.type,
        key,
        output_fields: outputFields,
        limit: '20',
        page: '1',
      });
    });

    it('returns a team with its members', async () => {
      const helpdesk = {
        id: '51',
        friendlyname: 'Helpdesk',
        org_name: 'IT Department',
        persons_list: [
          {
            person_id: '29',
            person_name: 'Verne',
            role_id: '0',
            role_name: '',
            friendlyname: 'Jules Verne / Helpdesk',
            person_id_friendlyname: 'Jules Verne',
            person_id_obsolescence_flag: '',
            role_id_friendlyname: '',
          },
        ],
      };
      const request = answering(found(1, itopObject('Team', helpdesk)));
      await expect(
        run(ticketActions.searchReferenceData, request, { type: 'Team', nameContains: 'help' })
      ).resolves.toEqual({ total: 1, items: [{ class: 'Team', ...helpdesk }] });
    });
  });
});
