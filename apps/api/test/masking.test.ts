// SRS-M-001 to SRS-M-005: PII masking with stable placeholders, Indic digits and spoken digits.
import { describe, expect, it } from 'vitest';
import { MaskingState, UnknownPlaceholderError } from '../src/services/masking/MaskingService.js';
import { normalizeDigits, RuleBasedMasker } from '../src/services/masking/RuleBasedMasker.js';

const masker = new RuleBasedMasker([
  { canonical: 'Sunita Mohanty', variants: ['ସୁନୀତା ମହାନ୍ତି', 'Sunita Mohanty'] },
  { canonical: 'Suresh', variants: ['सुरेश', 'Suresh'] },
]);

describe('RuleBasedMasker', () => {
  it('normalises digits from every Indic script used, keeping string length', () => {
    const s = '୪୫୬୭ ९८७ ௧௨ ১২ ౧ ೧ ൧';
    expect(normalizeDigits(s)).toBe('4567 987 12 12 1 1 1');
    expect(normalizeDigits(s).length).toBe(s.length);
  });

  it('masks an Odia-digit Aadhaar number and its English form with the same placeholder (SRS-M-002)', () => {
    const state = new MaskingState();
    const orig = masker.mask('ମୋ ଆଧାର ନମ୍ବର ୪୫୬୭ ୮୯୧୨ ୩୪୫୬।', state, 'original');
    const eng = masker.mask('My Aadhaar number is 4567 8912 3456.', state, 'english');
    expect(orig).toBe('ମୋ ଆଧାର ନମ୍ବର [ID_1]।');
    expect(eng).toBe('My Aadhaar number is [ID_1].');
    expect(orig).not.toMatch(/[୦-୯0-9]{4}/);
    expect(state.entries).toHaveLength(1);
  });

  it('classifies 10-digit mobile numbers (with or without +91) as PHONE', () => {
    const state = new MaskingState();
    expect(masker.mask('call 98765 43210 or +91 98765-43210', state, 'english')).toBe('call [PHONE_1] or [PHONE_1]');
    expect(masker.mask('मेरा नंबर ९८७६५४३२१० है', state, 'original')).toBe('मेरा नंबर [PHONE_1] है');
  });

  it('masks spoken digit runs in English and Hindi', () => {
    const state = new MaskingState();
    expect(masker.mask('it is nine eight seven six five four three two one zero', state, 'english')).toBe(
      'it is [PHONE_1]',
    );
    expect(masker.mask('नंबर नौ आठ सात छह पांच चार तीन दो एक शून्य है', state, 'original')).toBe('नंबर [PHONE_1] है');
  });

  it('does not mask short numbers such as times, dates or amounts', () => {
    const state = new MaskingState();
    const t = 'at 7 pm on 12/03/2026, about 45000 rupees, three months';
    expect(masker.mask(t, state, 'english')).toBe(t);
  });

  it('masks PAN and voter EPIC style IDs', () => {
    const state = new MaskingState();
    expect(masker.mask('PAN ABCDE1234F and voter ID XYZ1234567', state, 'english')).toBe(
      'PAN [ID_1] and voter ID [ID_2]',
    );
  });

  it('masks dictionary names across scripts with one placeholder per person', () => {
    const state = new MaskingState();
    expect(masker.mask('ठेकेदार सुरेश ने', state, 'original')).toBe('ठेकेदार [PERSON_1] ने');
    expect(masker.mask('The contractor Suresh has', state, 'english')).toBe('The contractor [PERSON_1] has');
    expect(masker.mask('ମୋ ମାଲିକାଣୀ, ସୁନୀତା ମହାନ୍ତି।', state, 'original')).toBe('ମୋ ମାଲିକାଣୀ, [PERSON_2]।');
  });

  it('unmasks with the original surface form or the English form depending on context', () => {
    const state = new MaskingState();
    masker.mask('ନମ୍ବର ୪୫୬୭ ୮୯୧୨ ୩୪୫୬, ସୁନୀତା ମହାନ୍ତି', state, 'original');
    expect(masker.unmask('[ID_1] / [PERSON_1]', state, 'original')).toBe('୪୫୬୭ ୮୯୧୨ ୩୪୫୬ / ସୁନୀତା ମହାନ୍ତି');
    expect(masker.unmask('[ID_1] / [PERSON_1]', state, 'english')).toBe('4567 8912 3456 / Sunita Mohanty');
  });

  it('throws on a placeholder that was never issued (SRS-M-005)', () => {
    const state = new MaskingState();
    masker.mask('Suresh', state, 'english');
    expect(() => masker.unmask('[PERSON_1] and [PERSON_7]', state, 'english')).toThrow(UnknownPlaceholderError);
  });
});
