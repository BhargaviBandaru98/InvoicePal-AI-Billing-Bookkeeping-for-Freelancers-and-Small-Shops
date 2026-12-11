import { describe, expect, it } from 'vitest';
import { matchName, type Candidate } from '../../src/agents/ledger/match.js';
import { foldKey, latinDigits, scriptsOf, transliterate } from '../../src/agents/script.js';

describe('script tools (D17)', () => {
  it('turns Devanagari and Telugu digits into 0-9', () => {
    expect(latinDigits('२ किलो, ౩ కిలో, 10 kg')).toBe('2 किलो, 3 కిలో, 10 kg');
  });

  it('writes Hindi and Telugu words in Latin letters', () => {
    expect(transliterate('चावल')).toBe('chaaval');
    expect(transliterate('पंद्रह')).toBe('pandrah');
    expect(transliterate('बियाणे')).toBe('biyaane');
    expect(transliterate('బియ్యం')).toBe('biyyam');
    expect(transliterate('రవి')).toBe('ravi');
    expect(transliterate('ఏడు')).toBe('edu');
    expect(transliterate('2 kg चावल')).toBe('2 kg chaaval');
  });

  it('gives the same key to one name in three scripts and spellings', () => {
    expect(new Set(['चावल', 'chawal', 'chaawal', 'Chawal'].map(foldKey))).toEqual(new Set(['caval']));
    expect(new Set(['బియ్యం', 'biyyam', 'biyam'].map(foldKey))).toEqual(new Set(['biyam']));
    expect(new Set(['चीनी', 'cheeni', 'chini'].map(foldKey))).toEqual(new Set(['cini']));
    expect(new Set(['रवि', 'రవి', 'Ravi'].map(foldKey))).toEqual(new Set(['ravi']));
    expect(new Set(['लक्ष्मी', 'లక్ష్మి', 'Lakshmi'].map(foldKey))).toEqual(new Set(['laksmi']));
  });

  it('tells which scripts a text uses', () => {
    expect(scriptsOf('2 kg चावल')).toEqual(new Set(['latin', 'devanagari']));
    expect(scriptsOf('బియ్యం 2')).toEqual(new Set(['telugu']));
  });
});

describe('name matching (D17)', () => {
  const items: Candidate[] = [
    { id: 'rice', names: ['Sona Masoori Rice', 'chawal'] },
    { id: 'dal', names: ['Toor Dal', 'arhar'] },
    { id: 'sugar', names: ['Sugar', 'cheeni'] },
  ];

  it('prefers an exact name, then a saved alias', () => {
    expect(matchName('sugar', items)).toEqual({ id: 'sugar', score: 1, how: 'exact' });
    expect(matchName('Chawal', items)).toEqual({ id: 'rice', score: 1, how: 'alias' });
  });

  it('matches the same name in another script or spelling', () => {
    expect(matchName('चावल', items)).toEqual({ id: 'rice', score: 0.97, how: 'spelling' });
    expect(matchName('चीनी', items)).toMatchObject({ id: 'sugar', how: 'spelling' });
    expect(matchName('toor daal', items)).toMatchObject({ id: 'dal', how: 'spelling' });
    expect(matchName('tur dal', items)!.score).toBeGreaterThanOrEqual(0.7);
  });

  it('matches one word of a longer name, highlighted', () => {
    expect(matchName('rice', items)).toEqual({ id: 'rice', score: 0.8, how: 'part' });
  });

  it('leaves an unknown name unmatched', () => {
    expect(matchName('mangoes', items)).toBeNull();
    expect(matchName('  ', items)).toBeNull();
  });

  it('marks two equally good matches as low', () => {
    const customers: Candidate[] = [
      { id: 'a', names: ['Ravi Kumar'] },
      { id: 'b', names: ['Ravi Teja'] },
    ];
    expect(matchName('Ravi', customers)).toMatchObject({ score: 0.7 });
    const twins: Candidate[] = [
      { id: 'a', names: ['Ramesh'] },
      { id: 'b', names: ['Ramesh'] },
    ];
    expect(matchName('Ramesh', twins)).toMatchObject({ score: 0.7 });
  });
});
