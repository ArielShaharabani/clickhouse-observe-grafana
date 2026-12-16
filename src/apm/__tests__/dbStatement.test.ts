import { formatSql, highlight, isSql, normalizeStatement } from '../dbStatement/format';

describe('db statement format', () => {
  it('detects sql vs commands', () => {
    expect(isSql('SELECT 1')).toBe(true);
    expect(isSql('EXPIRE abc 10')).toBe(false);
  });

  it('pretty prints clauses and conditions', () => {
    const out = formatSql('SELECT a, b FROM t WHERE x = 1 AND y IN (1, 2) ORDER BY a LIMIT 5');
    expect(out).toBe('SELECT\n  a,\n  b\nFROM t\nWHERE x = 1\n  AND y IN (1, 2)\nORDER BY\n  a\nLIMIT 5');
  });

  it('indents subqueries', () => {
    expect(formatSql('SELECT * FROM (SELECT 1) s')).toContain('(\n  SELECT\n    1\n)');
  });

  it('normalises literals and lists', () => {
    expect(normalizeStatement("SELECT * FROM t WHERE id = 42 AND n IN (1,2,3) AND s = 'a''b'")).toBe(
      'SELECT * FROM t WHERE id = ? AND n IN (?) AND s = ?'
    );
    expect(normalizeStatement('EXPIRE 5f1c-uuid 60')).toBe('EXPIRE ?');
    expect(normalizeStatement('SELECT $1')).toBe('SELECT ?');
  });

  it('highlights only the command word of non-sql', () => {
    const types = highlight('GET key')
      .filter((t) => t.type !== 'space')
      .map((t) => t.type);
    expect(types).toEqual(['keyword', 'word']);
  });
});
