import { FLOW_ACTOR_KINDS, FLOW_BLOCK_KINDS } from '@jerry/contracts';
import { describe, expect, it } from 'vitest';
import { agoText, contextLabel, MAP_TEXT } from '../src/lib/map-text';

/** Every key path of a label table ("kind.route.one"), to compare the languages. */
function keys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  return Object.entries(value).flatMap(([key, item]) => keys(item, prefix === '' ? key : `${prefix}.${key}`));
}

describe('map labels', () => {
  it('defines the same labels in Polish and English, none of them empty', () => {
    expect(keys(MAP_TEXT.pl).sort()).toEqual(keys(MAP_TEXT.en).sort());
    for (const language of ['pl', 'en'] as const) {
      for (const path of keys(MAP_TEXT[language])) {
        const value = path.split('.').reduce<unknown>((current, key) => (current as Record<string, unknown>)[key], MAP_TEXT[language]);
        expect(typeof value === 'string' && value.trim() !== '', `${language}: ${path}`).toBe(true);
      }
    }
    // The same placeholders in both languages, so filled-in labels never show a raw {name}.
    const placeholders = (text: unknown): string[] => keys(text).map((path) => `${path}:${String(path.split('.').reduce<unknown>((current, key) => (current as Record<string, unknown>)[key], text)).match(/\{\w+\}/g)?.sort().join(',') ?? ''}`);
    expect(placeholders(MAP_TEXT.pl).sort()).toEqual(placeholders(MAP_TEXT.en).sort());
  });

  it('names the known parts of the system in plain words and others by the project’s name', () => {
    expect(['admin', 'seller', 'customer', 'public', 'auth'].map((id) => contextLabel(id, MAP_TEXT.pl))).toEqual(['Admin', 'Sprzedawca', 'Klient sklepu', 'Publiczne', 'Logowanie']);
    expect(['admin', 'seller', 'customer', 'public', 'auth'].map((id) => contextLabel(id, MAP_TEXT.en))).toEqual(['Admin', 'Seller', 'Shop customer', 'Public', 'Sign-in']);
    expect(contextLabel('partner', MAP_TEXT.pl, 'PartnerApi')).toBe('PartnerApi');
    expect(contextLabel('partner', MAP_TEXT.pl)).toBe('partner');
  });

  it('names every kind of actor in a flow, and says a flow is Claude’s account in both languages', () => {
    expect(Object.keys(MAP_TEXT.pl.flows.actor).sort()).toEqual([...FLOW_ACTOR_KINDS].sort());
    expect(Object.keys(MAP_TEXT.en.flows.actor).sort()).toEqual([...FLOW_ACTOR_KINDS].sort());
    // Every kind of flowchart block has a word, so a block's kind is never told by its shape or colour alone.
    expect(Object.keys(MAP_TEXT.pl.flows.blockKind).sort()).toEqual([...FLOW_BLOCK_KINDS].sort());
    expect(Object.keys(MAP_TEXT.en.flows.blockKind).sort()).toEqual([...FLOW_BLOCK_KINDS].sort());
    expect([MAP_TEXT.pl.flows.draft, MAP_TEXT.pl.flows.claudesAccount]).toEqual(['szkic: relacja Claude’a', 'Relacja Claude’a']);
    expect([MAP_TEXT.en.flows.draft, MAP_TEXT.en.flows.claudesAccount]).toEqual(['draft: Claude’s account', 'Claude’s account']);
    // The command is named in the empty state's sentence, in both languages.
    for (const language of ['pl', 'en'] as const) expect(MAP_TEXT[language].flows.emptyHint).toContain('/jerry:flows');
  });

  it('says how long ago a scan was', () => {
    const now = Date.parse('2026-11-27T12:00:00.000Z');
    expect(agoText('2026-11-27T11:59:40.000Z', MAP_TEXT.en, now)).toBe('just now');
    expect(agoText('2026-11-27T11:57:00.000Z', MAP_TEXT.en, now)).toBe('3 min ago');
    expect(agoText('2026-11-27T11:57:00.000Z', MAP_TEXT.pl, now)).toBe('3 min temu');
    expect(agoText('2026-11-27T09:00:00.000Z', MAP_TEXT.pl, now)).toBe('3 godz. temu');
    expect(agoText('2026-11-20T12:00:00.000Z', MAP_TEXT.en, now)).toBe('7 days ago');
    expect(agoText('not a date', MAP_TEXT.en, now)).toBe('not a date');
  });
});
