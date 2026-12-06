import { describe, expect, it } from 'vitest';
import enMessages from '../public/_locales/en/messages.json';

/** The store title and summary come from the manifest's `__MSG_appName__`, so they are tested here. */
const en: Record<string, { message: string }> = enMessages;

describe('store title (appName)', () => {
  const name = en.appName!.message;

  it('keeps the brand first and fits the Chrome Web Store 75-character limit', () => {
    expect(name.startsWith('Brightbar DevTools')).toBe(true);
    expect(name.length).toBeLessThanOrEqual(75);
  });

  it('carries the search terms people use, each naming a shipped tool', () => {
    expect(name).toContain('CSS Inspector');
    expect(name).toContain('Color Picker');
    expect(name).toContain('Font Finder');
  });

  it('is not keyword stuffing: three terms, no competitor names, no repeats', () => {
    const terms = name.split('–')[1]?.split(/,|&/).map(t => t.trim()).filter(Boolean) ?? [];
    expect(terms).toHaveLength(3);
    expect(new Set(terms.map(t => t.toLowerCase())).size).toBe(3);
    expect(name).not.toMatch(/colou?rzilla|whatfont|hoverify|peeper|visbug|chrome|google|best|#1|free/i);
  });

  it('is backed by the summary, which names the same tools', () => {
    const summary = en.appDescription!.message.toLowerCase();
    expect(summary.length).toBeLessThanOrEqual(132);
    expect(summary).toContain('css inspector');
    expect(summary).toContain('color picker');
    expect(summary).toContain('font finder');
  });
});
