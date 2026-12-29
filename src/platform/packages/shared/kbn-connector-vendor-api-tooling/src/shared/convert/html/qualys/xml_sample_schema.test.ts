/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { mergeSampleShapes, xmlSampleShapeOf, xmlSchemaOf } from './xml_sample_schema';

const schemaOf = (...samples: string[]) => {
  const merged = mergeSampleShapes(samples.flatMap((sample) => xmlSampleShapeOf(sample) ?? []));
  return merged && xmlSchemaOf(merged);
};

describe('xmlSampleShapeOf', () => {
  it('names the root element and keeps the prolog out of the structure', () => {
    const shape = xmlSampleShapeOf(
      '<?xml version="1.0" encoding="UTF-8" ?><!DOCTYPE OUT SYSTEM "https://host/out.dtd"><OUT><A>1</A></OUT>'
    );

    expect(shape?.rootName).toBe('OUT');
  });

  it('is undefined for a document that is cut short or elided', () => {
    expect(xmlSampleShapeOf('<OUT><RESPONSE><A>1</A>')).toBeUndefined();
    expect(xmlSampleShapeOf('<OUT><A>1</A> ... </B></OUT>')).toBeUndefined();
    expect(xmlSampleShapeOf('...')).toBeUndefined();
  });
});

describe('xmlSchemaOf', () => {
  it('types elements that only hold text as strings', () => {
    expect(schemaOf('<OUT><A>1</A><B/></OUT>')).toEqual({
      type: 'object',
      xml: { name: 'OUT' },
      properties: { A: { type: 'string' }, B: { type: 'string' } },
    });
  });

  it('keeps the text of an element that also has attributes', () => {
    expect(schemaOf('<OUT><IP network_id="0">10.0.0.1</IP></OUT>')).toMatchObject({
      properties: { IP: { type: 'string' } },
    });
  });

  it('describes attributes as attribute properties', () => {
    expect(schemaOf('<OUT><A id="1" kind="x"/></OUT>')).toMatchObject({
      properties: {
        A: {
          type: 'object',
          properties: {
            id: { type: 'string', xml: { attribute: true } },
            kind: { type: 'string', xml: { attribute: true } },
          },
        },
      },
    });
  });

  it('describes an element an example repeats as a list', () => {
    expect(schemaOf('<OUT><ITEM><N>1</N></ITEM><ITEM><N>2</N></ITEM></OUT>')).toMatchObject({
      properties: { ITEM: { type: 'array', items: { type: 'object' } } },
    });
  });

  it.each(['SCAN_LIST', 'IP_SET'])('describes what is under %s as a list of one', (list) => {
    expect(schemaOf(`<OUT><${list}><SCAN><N>1</N></SCAN></${list}></OUT>`)).toMatchObject({
      properties: { [list]: { properties: { SCAN: { type: 'array' } } } },
    });
  });

  it('leaves an element that is not under a list a single one', () => {
    expect(schemaOf('<OUT><RESPONSE><TEXT>ok</TEXT></RESPONSE></OUT>')).toMatchObject({
      properties: { RESPONSE: { type: 'object', properties: { TEXT: { type: 'string' } } } },
    });
  });

  it('merges what the examples of a document each show', () => {
    expect(
      schemaOf(
        '<OUT><A>1</A><B><C/></B></OUT>',
        '<OUT><B><D>1</D></B><E/></OUT>',
        '<OTHER><X/></OTHER>'
      )
    ).toEqual({
      type: 'object',
      xml: { name: 'OUT' },
      properties: {
        A: { type: 'string' },
        B: { type: 'object', properties: { C: { type: 'string' }, D: { type: 'string' } } },
        E: { type: 'string' },
      },
    });
  });

  it('takes an element an example leaves empty for the object another fills', () => {
    expect(schemaOf('<OUT><B/></OUT>', '<OUT><B><C>1</C></B></OUT>')).toMatchObject({
      properties: { B: { type: 'object' } },
    });
  });
});
