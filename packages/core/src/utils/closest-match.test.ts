import { describe, expect, it } from 'vitest';
import { closestMatches } from './closest-match.js';

describe('closestMatches', () => {
  it('finds a misspelled name', () => {
    expect(closestMatches('Shpo', ['Vault', 'Shop', 'Portfolio'])).toEqual(['Shop']);
  });

  it('sees through casing and separators, so an old field name finds the new one', () => {
    expect(closestMatches('snoozedUntil', ['item_uid', 'status', 'snoozed_until'])[0]).toBe('snoozed_until');
  });

  it('finds a name inside a longer one', () => {
    expect(closestMatches('query', ['project', 'query_text', 'limit'])).toEqual(['query_text']);
  });

  it('puts the best match first and keeps to the limit', () => {
    expect(closestMatches('shop', ['shops', 'shop-api', 'shop', 'shopping'], 2)).toEqual(['shop', 'shops']);
  });

  it('suggests nothing when nothing is close', () => {
    expect(closestMatches('Zebra', ['Shop', 'Vault'])).toEqual([]);
    expect(closestMatches('', ['Shop'])).toEqual([]);
    expect(closestMatches('a', ['Shop', 'Vault'])).toEqual([]);
  });

  it('compares names written in other scripts', () => {
    expect(closestMatches('مشروعي', ['مشروع', 'Shop'])).toEqual(['مشروع']);
  });
});
