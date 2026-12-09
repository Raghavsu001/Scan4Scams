import { describe, expect, it } from 'vitest';
import {
  checkPasswordPolicy,
  formatINR,
  getRiskTierBadgeStyle,
} from '@/utils/format';

describe('formatINR (integer paise to en-IN INR)', () => {
  it('formats standard and lakh/crore values accurately', () => {
    expect(formatINR(0)).toBe('₹0.00');
    expect(formatINR(505)).toBe('₹5.05');
    expect(formatINR(450000)).toBe('₹4,500.00');
    expect(formatINR(12500000)).toBe('₹1,25,000.00');
    expect(formatINR(1000000000)).toBe('₹1,00,00,000.00');
    expect(formatINR(-250050)).toBe('-₹2,500.50');
  });
});

describe('getRiskTierBadgeStyle', () => {
  it('assigns distinct semantic classes including white text on CRITICAL', () => {
    expect(getRiskTierBadgeStyle('LOW').className).toContain('emerald');
    expect(getRiskTierBadgeStyle('MEDIUM').className).toContain('amber');
    expect(getRiskTierBadgeStyle('HIGH').className).toContain('orange');
    const crit = getRiskTierBadgeStyle('CRITICAL');
    expect(crit.className).toContain('text-white');
    expect(crit.label).toBe('CRITICAL');
  });
});

describe('checkPasswordPolicy', () => {
  it('enforces complexity and 72-byte ceiling', () => {
    expect(checkPasswordPolicy('short1!A').valid).toBe(false);
    expect(checkPasswordPolicy('alllowercase12!').valid).toBe(false);
    expect(checkPasswordPolicy('NoDigitsHere!!A').valid).toBe(false);
    expect(checkPasswordPolicy('NoSymbol12345A').valid).toBe(false);
    expect(checkPasswordPolicy(`Aa1!${'x'.repeat(70)}`).valid).toBe(false);
    expect(checkPasswordPolicy('Valid@Sentinel2026!').valid).toBe(true);
  });
});
