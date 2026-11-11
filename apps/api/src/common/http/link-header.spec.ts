import { getLinkTarget } from './link-header.js';

describe('getLinkTarget', () => {
  it.each([
    '<https://example.com/page/2>; rel="next"',
    '<https://example.com/page/2>; type="application/json"; rel="next"',
    '<https://example.com/page/2>; rel=next; type="application/json"',
    '<https://example.com/page/2>; rel="alternate next"',
    '<https://example.com/page/2>; REL=Next',
    '<https://example.com/page/1>; rel=prev, <https://example.com/page/2>; rel=next',
    '<https://example.com/page/2>; title="A, B; \\"quoted\\""; rel=next',
  ])('finds the target independently of parameter order and quoting (case %#)', (header) => {
    expect(getLinkTarget(header, 'next')).toBe('https://example.com/page/2');
  });

  it('preserves commas and semicolons inside a URI reference', () => {
    expect(getLinkTarget('<https://example.com/a,b;c>; rel=next', 'next')).toBe(
      'https://example.com/a,b;c',
    );
  });

  it('returns relative references for the caller to resolve', () => {
    expect(getLinkTarget('<?page=2>; rel=next', 'next')).toBe('?page=2');
  });

  it.each([undefined, '', '<https://example.com/page/1>; rel=prev'])(
    'returns undefined when there is no next relation (case %#)',
    (header) => {
      expect(getLinkTarget(header, 'next')).toBeUndefined();
    },
  );

  it('ignores repeated rel parameters after the first', () => {
    expect(getLinkTarget('<https://example.com>; rel=prev; rel=next', 'next')).toBeUndefined();
  });

  it.each([
    'https://example.com; rel=next',
    '<https://example.com; rel=next',
    '<https://example.com>; title="unfinished; rel=next',
    '<https://example.com>; rel',
    '<https://example.com>; rel=next, invalid',
  ])('rejects malformed headers instead of silently ending pagination (case %#)', (header) => {
    expect(() => getLinkTarget(header, 'next')).toThrow('Invalid Link header');
  });
});
