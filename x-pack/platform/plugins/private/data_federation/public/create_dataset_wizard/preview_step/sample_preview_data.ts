/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ESQLRow, ESQLSearchResponse } from '@kbn/es-types';

/** Number of rows the preview reads, shared by the query, the sample data and the UI copy. */
export const SAMPLE_PREVIEW_ROW_COUNT = 10;

/**
 * The dataset does not exist until the wizard submits, so the wizard previews fixed sample data
 * shaped like an ES|QL response. It is bundled with the code, so previews work on any cluster.
 */
export const SAMPLE_PREVIEW_QUERY = `FROM kibana_sample_data_ecommerce | LIMIT ${SAMPLE_PREVIEW_ROW_COUNT}`;

/** A wide dataset, so the previews have to cope with many fields. */
export const SAMPLE_PREVIEW_COLUMNS: ESQLSearchResponse['columns'] = [
  { name: 'order_date', type: 'date' },
  { name: 'order_id', type: 'integer' },
  { name: 'customer_full_name', type: 'text' },
  { name: 'customer_gender', type: 'keyword' },
  { name: 'email', type: 'keyword' },
  { name: 'geoip.country_iso_code', type: 'keyword' },
  { name: 'category', type: 'text' },
  { name: 'manufacturer', type: 'text' },
  { name: 'currency', type: 'keyword' },
  { name: 'total_quantity', type: 'integer' },
  { name: 'total_unique_products', type: 'integer' },
  { name: 'taxless_total_price', type: 'double' },
  { name: 'taxful_total_price', type: 'double' },
  { name: 'day_of_week', type: 'keyword' },
  { name: 'type', type: 'keyword' },
  { name: 'customer_first_name', type: 'text' },
  { name: 'customer_last_name', type: 'text' },
  { name: 'customer_id', type: 'keyword' },
  { name: 'customer_phone', type: 'keyword' },
  { name: 'user', type: 'keyword' },
  { name: 'geoip.city_name', type: 'keyword' },
  { name: 'geoip.continent_name', type: 'keyword' },
  { name: 'geoip.region_name', type: 'keyword' },
  { name: 'geoip.location', type: 'geo_point' },
  { name: 'products.product_name', type: 'text' },
  { name: 'products.sku', type: 'keyword' },
  { name: 'products.base_price', type: 'double' },
  { name: 'products.discount_percentage', type: 'double' },
  { name: 'products.quantity', type: 'integer' },
  { name: 'products.tax_amount', type: 'double' },
  { name: 'products.taxful_price', type: 'double' },
  { name: 'products.taxless_price', type: 'double' },
  { name: 'products.min_price', type: 'double' },
  { name: 'products.manufacturer', type: 'text' },
  { name: 'products.category', type: 'keyword' },
  { name: 'products.created_on', type: 'date' },
  { name: 'event.dataset', type: 'keyword' },
  { name: 'event.kind', type: 'keyword' },
  { name: 'sku', type: 'keyword' },
  { name: 'payment_method', type: 'keyword' },
  { name: 'shipping_method', type: 'keyword' },
  { name: 'coupon_code', type: 'keyword' },
  { name: 'is_returning_customer', type: 'boolean' },
  { name: 'client.ip', type: 'ip' },
  { name: 'user_agent', type: 'text' },
  { name: 'device_type', type: 'keyword' },
  { name: 'referrer', type: 'keyword' },
  { name: 'session_id', type: 'keyword' },
  { name: 'utm_source', type: 'keyword' },
  { name: 'loyalty_points', type: 'long' },
];

type Gender = 'MALE' | 'FEMALE';

// One customer per order: [first name, last name, gender, ISO country code, dialing code].
const CUSTOMERS: ReadonlyArray<readonly [string, string, Gender, string, string]> = [
  ['Eddie', 'Underwood', 'MALE', 'EG', '20'],
  ['Mary', 'Bailey', 'FEMALE', 'US', '1'],
  ['Gwen', 'Butler', 'FEMALE', 'GB', '44'],
  ['Diane', 'Chandler', 'FEMALE', 'AE', '971'],
  ['Rabbia', 'Rahman', 'FEMALE', 'AE', '971'],
  ['Stephanie', 'Gibbs', 'FEMALE', 'CO', '57'],
  ['Abd', 'Hubbard', 'MALE', 'MA', '212'],
  ['Wilhemina', 'Mcdonald', 'FEMALE', 'US', '1'],
  ['Sultan', 'Boone', 'MALE', 'AE', '971'],
  ['Pia', 'Walters', 'FEMALE', 'FR', '33'],
];

// Where each customer is located, in the same order: [city, continent, region, latitude, longitude].
const LOCATIONS: ReadonlyArray<readonly [string, string, string, number, number]> = [
  ['Cairo', 'Africa', 'Cairo Governorate', 30.0444, 31.2357],
  ['New York', 'North America', 'New York', 40.7128, -74.006],
  ['London', 'Europe', 'England', 51.5072, -0.1276],
  ['Dubai', 'Asia', 'Dubai', 25.2048, 55.2708],
  ['Abu Dhabi', 'Asia', 'Abu Dhabi', 24.4539, 54.3773],
  ['Bogotá', 'South America', 'Bogota D.C.', 4.711, -74.0721],
  ['Casablanca', 'Africa', 'Casablanca-Settat', 33.5731, -7.5898],
  ['Seattle', 'North America', 'Washington', 47.6062, -122.3321],
  ['Sharjah', 'Asia', 'Sharjah', 25.3463, 55.4209],
  ['Paris', 'Europe', 'Île-de-France', 48.8566, 2.3522],
];

// Product categories in an order, per gender. Each category contributes one product.
const BASKETS: Record<Gender, ReadonlyArray<readonly string[]>> = {
  FEMALE: [
    ["Women's Clothing"],
    ["Women's Shoes"],
    ["Women's Accessories"],
    ["Women's Accessories", "Women's Clothing"],
    ["Women's Clothing", "Women's Shoes"],
    ["Women's Shoes", "Women's Clothing"],
    ["Women's Clothing", "Women's Accessories", "Women's Shoes"],
  ],
  MALE: [
    ["Men's Clothing"],
    ["Men's Shoes"],
    ["Men's Accessories"],
    ["Men's Clothing", "Men's Shoes"],
    ["Men's Shoes", "Men's Accessories"],
    ["Men's Clothing", "Men's Accessories"],
    ["Men's Clothing", "Men's Shoes", "Men's Accessories"],
  ],
};

const MANUFACTURERS: Record<string, readonly string[]> = {
  "Women's Clothing": ['Elitelligence', 'Primemaster', 'Spherecords', 'Pyramidustries'],
  "Women's Shoes": ['Low Tide Media', 'Angeldale', 'Gnomehouse'],
  "Women's Accessories": ['Tigress Enterprises', 'Gnomehouse', 'Pyramidustries'],
  "Men's Clothing": ['Elitelligence', 'Oceanavigations', 'Primemaster', 'Spherecords'],
  "Men's Shoes": ['Low Tide Media', 'Oceanavigations', 'Angeldale'],
  "Men's Accessories": ['Elitelligence', 'Spherecords', 'Low Tide Media'],
};

const PRODUCT_NAMES: Record<string, readonly string[]> = {
  "Women's Clothing": ['Wrap dress - navy', 'Cardigan - black', 'Blouse - cream', 'Jumper - grey'],
  "Women's Shoes": ['Ankle boots - tan', 'Sandals - white', 'Trainers - rose'],
  "Women's Accessories": ['Leather clutch - red', 'Wool scarf - olive', 'Belt - brown'],
  "Men's Clothing": [
    'Slim-fit shirt - blue',
    'Hoodie - charcoal',
    'Chinos - sand',
    'Jacket - khaki',
  ],
  "Men's Shoes": ['Lace-up boots - brown', 'Loafers - black', 'Sneakers - white'],
  "Men's Accessories": ['Leather wallet - black', 'Watch - silver', 'Cap - navy'],
};

const UNIT_PRICES = [24.99, 32.99, 39.99, 21.98, 59.0, 45.99, 67.0, 80.0, 28.5, 99.99] as const;
// Percentage taken off the first product of an order; 0 for orders without a coupon.
const DISCOUNT_PERCENTAGES = [0, 10, 0, 0, 15, 0, 20, 0, 5, 0] as const;
// Fraction added to the taxless total; 0 for tax-free orders.
const TAX_RATES = [0, 0.08, 0, 0.2, 0.1, 0] as const;
const USD_COUNTRIES: readonly string[] = ['US', 'CA', 'MX', 'CO', 'BR'];
// Minutes between consecutive orders, cycled, so orders spread over several days.
const ORDER_GAPS_IN_MINUTES = [190, 320, 540, 215, 480, 365, 700, 260, 610, 425] as const;
const DAYS_OF_WEEK = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const PAYMENT_METHODS = [
  'credit_card',
  'paypal',
  'apple_pay',
  'debit_card',
  'bank_transfer',
] as const;
const SHIPPING_METHODS = ['standard', 'express', 'pickup', 'next_day'] as const;
const REFERRERS = [
  'https://www.google.com/',
  'https://duckduckgo.com/',
  'https://shop.example.com/newsletter',
  'https://www.facebook.com/',
  'https://www.bing.com/',
] as const;
const UTM_SOURCES = ['google', 'newsletter', 'facebook', 'direct', 'bing'] as const;
// Browsers and the kind of device they run on, in the same order.
const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7; rv:127.0) Gecko/20100101 Firefox/127.0',
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
] as const;
const DEVICE_TYPES = ['desktop', 'mobile', 'tablet', 'desktop', 'mobile'] as const;
const CLIENT_IP_FIRST_OCTETS = [81, 92, 176, 203, 45, 62, 104, 185, 37, 212] as const;

const NEWEST_ORDER_TIMESTAMP = Date.UTC(2026, 11, 14, 9, 28, 48);
const NEWEST_ORDER_ID = 584677;
const MINUTE_IN_MS = 60_000;
const roundToCents = (value: number): number => Math.round(value * 100) / 100;

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

const toHex = (value: number): string => value.toString(16).padStart(8, '0');

const buildSampleRecord = (index: number): Record<string, unknown> => {
  const [firstName, lastName, gender, country, dialingCode] = CUSTOMERS[index % CUSTOMERS.length];
  const [city, continent, region, latitude, longitude] = LOCATIONS[index % LOCATIONS.length];

  // Newest order first, like a descending sort on order_date.
  const minutesSinceNewest = sum(
    Array.from(
      { length: index },
      (_, previous) => ORDER_GAPS_IN_MINUTES[previous % ORDER_GAPS_IN_MINUTES.length]
    )
  );
  const orderTimestamp =
    NEWEST_ORDER_TIMESTAMP - minutesSinceNewest * MINUTE_IN_MS - ((index * 37) % 60) * 1000;

  const baskets = BASKETS[gender];
  const categories = baskets[(index * 3 + 1) % baskets.length];
  const manufacturers = categories.map((category, position) => {
    const options = MANUFACTURERS[category];
    return options[(index + position) % options.length];
  });
  const basePrices = categories.map(
    (_, position) => UNIT_PRICES[(index * 2 + position * 3) % UNIT_PRICES.length]
  );

  // The coupon applies to the first product, which is the one the products.* fields describe.
  const [firstCategory] = categories;
  const [firstManufacturer] = manufacturers;
  const [firstBasePrice] = basePrices;
  const discountPercentage = DISCOUNT_PERCENTAGES[index % DISCOUNT_PERCENTAGES.length];
  const taxRate = TAX_RATES[index % TAX_RATES.length];
  const firstTaxlessPrice = roundToCents(firstBasePrice * (1 - discountPercentage / 100));
  const firstTaxfulPrice = roundToCents(firstTaxlessPrice * (1 + taxRate));
  // Some customers buy a second unit of their first product.
  const firstQuantity = index % 4 === 2 ? 2 : 1;

  const taxlessTotal = roundToCents(firstTaxlessPrice * firstQuantity + sum(basePrices.slice(1)));
  const taxfulTotal = roundToCents(taxlessTotal * (1 + taxRate));
  const totalQuantity = categories.length - 1 + firstQuantity;

  const productNames = PRODUCT_NAMES[firstCategory];
  const sku = `ZO0${String(240000 + index * 7919).padStart(7, '0')}`;
  const isReturningCustomer = index % 3 !== 0;
  const userAgentIndex = (index * 2 + 1) % USER_AGENTS.length;
  const sessionSeed = (index + 1) * 2654435761;

  return {
    order_date: new Date(orderTimestamp).toISOString(),
    order_id: NEWEST_ORDER_ID - index * 137 - ((index * 31) % 97),
    customer_full_name: `${firstName} ${lastName}`,
    customer_gender: gender,
    email: `${firstName.toLowerCase()}@${lastName.toLowerCase()}-family.zzz`,
    'geoip.country_iso_code': country,
    category: categories,
    manufacturer: manufacturers,
    currency: USD_COUNTRIES.includes(country) ? 'USD' : 'EUR',
    total_quantity: totalQuantity,
    total_unique_products: categories.length,
    taxless_total_price: taxlessTotal,
    taxful_total_price: taxfulTotal,
    day_of_week: DAYS_OF_WEEK[new Date(orderTimestamp).getUTCDay()],
    type: 'order',
    customer_first_name: firstName,
    customer_last_name: lastName,
    customer_id: String(19 + index * 13),
    customer_phone: `+${dialingCode} ${100 + ((index * 37) % 900)} ${1000 + ((index * 911) % 9000)}`,
    user: firstName.toLowerCase(),
    'geoip.city_name': city,
    'geoip.continent_name': continent,
    'geoip.region_name': region,
    // ES|QL returns geo points as WKT text.
    'geoip.location': `POINT (${longitude} ${latitude})`,
    'products.product_name': productNames[index % productNames.length],
    'products.sku': sku,
    'products.base_price': firstBasePrice,
    'products.discount_percentage': discountPercentage,
    'products.quantity': firstQuantity,
    'products.tax_amount': roundToCents(firstTaxfulPrice - firstTaxlessPrice),
    'products.taxful_price': firstTaxfulPrice,
    'products.taxless_price': firstTaxlessPrice,
    'products.min_price': roundToCents(firstBasePrice * 0.6),
    'products.manufacturer': firstManufacturer,
    'products.category': firstCategory,
    'products.created_on': new Date(Date.UTC(2026, 9, 1 + index * 3, 12, 0, 0)).toISOString(),
    'event.dataset': 'sample_ecommerce',
    'event.kind': 'event',
    sku,
    payment_method: PAYMENT_METHODS[index % PAYMENT_METHODS.length],
    shipping_method: SHIPPING_METHODS[(index * 3) % SHIPPING_METHODS.length],
    coupon_code: discountPercentage > 0 ? `SAVE${discountPercentage}` : null,
    is_returning_customer: isReturningCustomer,
    'client.ip': `${CLIENT_IP_FIRST_OCTETS[index % CLIENT_IP_FIRST_OCTETS.length]}.${(index * 53) % 256}.${(index * 29 + 11) % 256}.${((index * 71 + 7) % 254) + 1}`,
    user_agent: USER_AGENTS[userAgentIndex],
    device_type: DEVICE_TYPES[userAgentIndex],
    referrer: REFERRERS[(index * 2) % REFERRERS.length],
    session_id: `${toHex(sessionSeed % 2 ** 32)}-${toHex((sessionSeed * 40503) % 2 ** 32)}`,
    utm_source: UTM_SOURCES[(index * 3 + 1) % UTM_SOURCES.length],
    loyalty_points: Math.round(taxfulTotal) * (isReturningCustomer ? 2 : 1),
  };
};

/**
 * Generated deterministically (no randomness or clock), so tests and screenshots are stable.
 * Values follow the order of SAMPLE_PREVIEW_COLUMNS.
 */
export const SAMPLE_PREVIEW_ROWS: ESQLRow[] = Array.from(
  { length: SAMPLE_PREVIEW_ROW_COUNT },
  (_, index) => {
    const record = buildSampleRecord(index);
    return SAMPLE_PREVIEW_COLUMNS.map(({ name }) => record[name]);
  }
);
