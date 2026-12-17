/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { z, lazySchema } from '@kbn/zod/v4';
import {
  DEVICE_TECHNOLOGY_KINDS,
  ENRICH_REPORT_CORE_MAX_TECHNOLOGIES,
  TECHNOLOGY_KINDS,
  type TechnologyKind,
} from '../../../common/threat_intel';
import type { ArticleContext } from './article_context';

// An unknown or oddly cased kind becomes host_software, the answer that can never lead to a skip,
// so one slip does not fail the whole enrichment.
const normalizeTechnologyKind = (value: string): TechnologyKind => {
  const kind = value.trim().toLowerCase();
  return TECHNOLOGY_KINDS.find((known) => known === kind) ?? 'host_software';
};

export const technologySchema = lazySchema(() =>
  z.object({
    // Every field is tolerant: the prompt tells the model not to infer a vendor, so a null or
    // missing value must not fail the whole core call.
    vendor: z
      .string()
      .nullish()
      .transform((value) => (value ?? '').trim().slice(0, 2_048)),
    product: z
      .string()
      .nullish()
      .transform((value) => (value ?? '').trim().slice(0, 2_048)),
    kind: z
      .string()
      .nullish()
      .transform((value) => normalizeTechnologyKind(value ?? '')),
    platforms: z
      .array(z.string())
      .nullish()
      .transform((values) =>
        [
          ...new Set((values ?? []).map((value) => value.slice(0, 64).trim()).filter(Boolean)),
        ].slice(0, 10)
      ),
    evidence_quote: z
      .string()
      .nullish()
      .transform((value) => (value ?? '').slice(0, 1_000)),
  })
);

const comparableText = (value: string): string =>
  value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

const MIN_EVIDENCE_QUOTE_LENGTH = 6;
const MIN_PRODUCT_LENGTH = 3;

const wordsOf = (value: string): string =>
  (value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');

// A product made only of these words names no product, so it cannot back a skip.
const GENERIC_DEVICE_WORDS = new Set([
  'plc',
  'rtu',
  'hmi',
  'scada',
  'ics',
  'ot',
  'iot',
  'router',
  'firewall',
  'switch',
  'gateway',
  'vpn',
  'appliance',
  'controller',
  'device',
  'server',
  'sensor',
  'camera',
  'modem',
  'access',
  'point',
  'wireless',
  'industrial',
  'network',
  'remote',
  'terminal',
  'unit',
  'edge',
  'smart',
  'programmable',
  'logic',
  'security',
]);

const isGenericDeviceName = (productWords: string): boolean =>
  productWords.split(' ').every((word) => GENERIC_DEVICE_WORDS.has(word));

const isDeviceKind = (kind: TechnologyKind): boolean =>
  DEVICE_TECHNOLOGY_KINDS.some((deviceKind) => deviceKind === kind);

export type ReportTechnologies = Array<z.infer<typeof technologySchema>>;

/** A stored entry. `demoted_from` is the model's own label, kept when the check rewrote `kind`. */
export type StoredTechnology = ReportTechnologies[number] & { demoted_from?: TechnologyKind };
export type StoredTechnologies = StoredTechnology[];

/**
 * Only a device entry can make Hunt skip a report, so a device entry must be backed by the report:
 * the quote appears in it and names the product as whole words, and the product is more than a
 * vendor name or category words. A device entry that fails is demoted to `host_software`, not
 * removed: it stays in the list as something that can only block a skip, so a wrong label can
 * never leave a list of devices behind. The model's own label is kept as `demoted_from`, so a
 * reader can tell why a device-sounding entry did not count. Repeated vendor and product pairs are kept once,
 * preferring a non-device label. A non-device entry the model leaves out is not caught here:
 * a reader that skips on "devices only" has to cover that itself.
 */
const checkTechnologies = (
  technologies: ReportTechnologies,
  { title, text }: { title?: string; text: string },
  logger: Logger
): StoredTechnologies => {
  const source = comparableText(`${title ?? ''} ${text}`);
  const isSupportedDevice = ({
    vendor,
    product,
    evidence_quote: quote,
  }: ReportTechnologies[number]) => {
    const productWords = wordsOf(product);
    const vendorWords = new Set(wordsOf(vendor).split(' '));
    const ownWords = productWords.split(' ').filter((word) => !vendorWords.has(word));
    const comparableQuote = comparableText(quote);
    return (
      productWords !== '' &&
      ownWords.length > 0 &&
      !isGenericDeviceName(ownWords.join(' ')) &&
      comparableText(product).length >= MIN_PRODUCT_LENGTH &&
      comparableQuote.length >= MIN_EVIDENCE_QUOTE_LENGTH &&
      source.includes(comparableQuote) &&
      ` ${wordsOf(quote)} `.includes(` ${productWords} `)
    );
  };
  let demoted = 0;
  const checked = technologies.map((technology): StoredTechnology => {
    if (!isDeviceKind(technology.kind) || isSupportedDevice(technology)) {
      return technology;
    }
    demoted += 1;
    return { ...technology, kind: 'host_software', demoted_from: technology.kind };
  });
  if (demoted > 0) {
    logger.warn(
      `enrich_report_core demoted ${demoted} device technologies the report does not support to host_software`
    );
  }
  // When entries for the same pair disagree the non-device one wins, because that is the label
  // that can never lead to a skip.
  const byPair = new Map<string, StoredTechnology>();
  for (const technology of checked) {
    const pair = `${wordsOf(technology.vendor)}|${wordsOf(technology.product)}`;
    const existing = byPair.get(pair);
    if (!existing || (isDeviceKind(existing.kind) && !isDeviceKind(technology.kind))) {
      byPair.set(pair, technology);
    }
  }
  return [...byPair.values()];
};

/**
 * Only when the list is over the cap, non-device entries go first, so the cut drops devices:
 * dropping a device is always the safe direction. A list within the cap keeps the model's order.
 */
const nonDevicesBeforeCap = (technologies: StoredTechnologies): StoredTechnologies =>
  technologies.length <= ENRICH_REPORT_CORE_MAX_TECHNOLOGIES
    ? technologies
    : [
        ...technologies.filter(({ kind }) => !isDeviceKind(kind)),
        ...technologies.filter(({ kind }) => isDeviceKind(kind)),
      ];

const capTechnologies = (technologies: StoredTechnologies, logger: Logger): StoredTechnologies => {
  if (technologies.length <= ENRICH_REPORT_CORE_MAX_TECHNOLOGIES) {
    return technologies;
  }
  logger.warn(
    `enrich_report_core returned ${technologies.length} technologies; keeping the first ${ENRICH_REPORT_CORE_MAX_TECHNOLOGIES}`
  );
  return technologies.slice(0, ENRICH_REPORT_CORE_MAX_TECHNOLOGIES);
};

/**
 * What enrich stores as `extracted.technologies`. Null means not assessed: the model left the
 * field out, or it read only part of the article and so cannot say "none named". An empty list
 * means assessed and none named. Every other case goes through the evidence check, the dedupe
 * and the cap.
 */
export const extractTechnologies = (
  raw: ReportTechnologies | null | undefined,
  source: { title?: string; text: string },
  mode: ArticleContext['mode'],
  logger: Logger
): StoredTechnologies | null => {
  if (!raw || mode !== 'full') {
    return null;
  }
  return capTechnologies(nonDevicesBeforeCap(checkTechnologies(raw, source, logger)), logger);
};
