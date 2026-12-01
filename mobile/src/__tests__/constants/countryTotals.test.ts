/**
 * Guards the hardcoded country counts against the seed. CONTINENT_TOTALS
 * drives the share cards' "X% of the world" and the passport world percentage;
 * when a country is added to supabase/seed/countries.sql these must move too.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import {
  CONTINENT_TOTALS,
  getCountryRarity,
  TOTAL_WORLD_COUNTRIES,
} from '@constants/countryRarity';

const SEED_PATH = join(__dirname, '../../../../supabase/seed/countries.sql');

function seedRows(): { code: string; region: string }[] {
  const sql = readFileSync(SEED_PATH, 'utf8');
  const rows: { code: string; region: string }[] = [];
  for (const match of sql.matchAll(/^\('([A-Z]{2})', '(?:[^']|'')*', '([^']+)'/gm)) {
    rows.push({ code: match[1], region: match[2] });
  }
  return rows;
}

describe('country totals match the seed', () => {
  const rows = seedRows();

  it('CONTINENT_TOTALS matches the per-region counts in countries.sql', () => {
    const counts: Record<string, number> = {};
    for (const { region } of rows) counts[region] = (counts[region] ?? 0) + 1;
    expect(CONTINENT_TOTALS).toEqual(counts);
  });

  it('TOTAL_WORLD_COUNTRIES matches the number of seeded countries', () => {
    expect(TOTAL_WORLD_COUNTRIES).toBe(rows.length);
  });

  it('includes Curacao alongside Aruba', () => {
    const codes = rows.map((r) => r.code);
    expect(codes).toContain('AW');
    expect(codes).toContain('CW');
    expect(getCountryRarity('CW')).toBe(6);
  });

  // The seed TRUNCATEs country and inserts rows without rarity_score, so any
  // row it doesn't score falls back to the column default (5, from migration
  // 0021). Migration 0063 scores CW as 6; re-seeding after it must not undo that.
  it('re-scores Curacao after the insert so a re-seed keeps migration 0063 rarity', () => {
    const sql = readFileSync(SEED_PATH, 'utf8');
    const migration = readFileSync(
      join(__dirname, '../../../../supabase/migrations/0063_add_curacao.sql'),
      'utf8'
    );
    const migrationRarity = Number(migration.match(/\('CW',[^)]*,\s*(\d+)\)/)?.[1]);
    expect(migrationRarity).toBe(getCountryRarity('CW'));

    const update = sql.match(
      /UPDATE\s+country\s+SET\s+rarity_score\s*=\s*(\d+)\s+WHERE\s+code\s*(?:=\s*'CW'|IN\s*\([^)]*'CW'[^)]*\))/i
    );
    expect(update).not.toBeNull();
    expect(Number(update![1])).toBe(migrationRarity);
    expect(update!.index!).toBeGreaterThan(sql.indexOf("('CW', 'Curacao'"));
  });
});
