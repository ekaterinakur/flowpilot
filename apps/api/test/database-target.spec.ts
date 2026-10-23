import { assertTestDatabaseUrl } from './database-target.js';

const target = 'postgresql://flowpilot_test:fixture@127.0.0.1:5433/flowpilot_test';

describe('integration database guard', () => {
  it('accepts only the dedicated local target', () => {
    expect(assertTestDatabaseUrl(target)).toBe(target);
    expect(assertTestDatabaseUrl(target.replace('127.0.0.1', 'localhost'))).toContain('localhost');
  });

  it.each([
    undefined,
    '',
    'not a URL',
    target.replace('postgresql:', 'https:'),
    target.replace('127.0.0.1', 'production.example'),
    target.replace('5433', '5432'),
    target.replace('flowpilot_test:', 'flowpilot:'),
    target.replace('/flowpilot_test', '/flowpilot'),
    target.replace(':fixture@', ':@'),
    target.replace(':fixture@', ':REPLACE_WITH_TEST_PASSWORD@'),
    target + '?host=production.example',
    target + '?database=flowpilot',
    target + '#fragment',
    target.replace(':fixture@', ':%ZZ@'),
  ])('rejects an unsafe target without exposing it (case %#)', (value) => {
    expect(() => assertTestDatabaseUrl(value)).toThrow('TEST_DATABASE_URL must target');
    try {
      assertTestDatabaseUrl(value);
    } catch (error) {
      expect(String(error)).not.toContain('fixture');
      expect(String(error)).not.toContain('production.example');
    }
  });

  it('rejects the development database despite host aliases or different credentials', () => {
    const development = target.replace('127.0.0.1', 'localhost').replace('fixture', 'other');
    expect(() => assertTestDatabaseUrl(target, development)).toThrow('different target');
  });
});
