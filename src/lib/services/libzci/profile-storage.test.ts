import { describe, expect, it } from 'vitest';
import {
  PROFILE_SQLITE_FILE,
  makeSqlStatement,
  mapSqliteResultCode,
  sqlitePoolOptionsForProfile,
  sqliteVfsDirectoryForProfile,
  toStorageError
} from './profile-storage';

describe('svelte profile storage boundary', () => {
  it('pins izci-v1 OPFS layout and pool options', () => {
    expect(sqliteVfsDirectoryForProfile('default')).toBe('/izci-v1/default');
    expect(sqlitePoolOptionsForProfile('default')).toEqual({
      directory: '/izci-v1/default',
      file: PROFILE_SQLITE_FILE,
      initialCapacity: 6
    });
    expect(PROFILE_SQLITE_FILE).toBe('/profile.sqlite3');
    for (const derived of [
      sqliteVfsDirectoryForProfile('x'),
      sqlitePoolOptionsForProfile('x').directory
    ]) {
      expect(derived).not.toContain('crude');
    }
    expect(() => sqliteVfsDirectoryForProfile('')).toThrow();
    expect(() => sqlitePoolOptionsForProfile('has space')).toThrow();
  });

  it('maps sqlite result codes to stable storage codes', () => {
    expect(mapSqliteResultCode(5)).toBe('busy');
    expect(mapSqliteResultCode(6)).toBe('busy');
    expect(mapSqliteResultCode(13)).toBe('quota');
    expect(mapSqliteResultCode(11)).toBe('corrupt');
    expect(mapSqliteResultCode(26)).toBe('corrupt');
    expect(mapSqliteResultCode(1)).toBe('io');
    expect(mapSqliteResultCode(undefined)).toBe('io');
    const error = toStorageError('busy', 'locked');
    expect(error.message).toBe('locked');
    expect((error as { code?: string }).code).toBe('busy');
  });

  it('bridges SQL through a JSON statement boundary', () => {
    const statement = makeSqlStatement(() => [[1, 'one']]);
    expect(JSON.parse(statement('SELECT 1', '[]'))).toEqual([[1, 'one']]);
    expect(() => statement('SELECT 1', 'not-json')).toThrow('invalid args');
    const busy = makeSqlStatement(() => {
      throw Object.assign(new Error('database is locked'), { resultCode: 5 });
    });
    try {
      busy('SELECT 1', '[]');
      expect.unreachable();
    } catch (error) {
      expect((error as { code?: string }).code).toBe('busy');
    }
    const quota = makeSqlStatement(() => {
      throw Object.assign(new Error('full'), { resultCode: 13 });
    });
    try {
      quota('SELECT 1', '[]');
      expect.unreachable();
    } catch (error) {
      expect((error as { code?: string }).code).toBe('quota');
    }
  });
});
