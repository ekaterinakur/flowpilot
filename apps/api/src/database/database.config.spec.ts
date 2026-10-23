import { validateDatabaseConfig } from './database.config.js';

describe('database environment validation', () => {
  it('returns typed configuration for a PostgreSQL URL', () => {
    const url = 'postgresql://example:fixture@localhost:5432/flowpilot';
    expect(validateDatabaseConfig({ DATABASE_URL: url })).toEqual({ url });
  });

  it.each([
    undefined,
    '',
    '   ',
    'not-a-url',
    'https://example:private@localhost/database',
    'postgresql://localhost/',
    'postgresql://example:%ZZ@localhost/database',
    'postgresql://localhost/database#fragment',
  ])('rejects invalid configuration without revealing the value (case %#)', (value) => {
    expect(() => validateDatabaseConfig({ DATABASE_URL: value })).toThrow(
      'DATABASE_URL must be a valid PostgreSQL URL',
    );
    try {
      validateDatabaseConfig({ DATABASE_URL: value });
    } catch (error) {
      expect(String(error)).not.toContain('private');
      expect(String(error)).not.toContain('%ZZ');
    }
  });
});
