-- Migration: Add Curaçao to the country list
-- Purpose: Curaçao (CW) has the same status as Aruba (AW), which is already
--          in the list: a constituent country of the Kingdom of the
--          Netherlands with its own ISO code, flag, currency and immigration.
--          It was missing from the seed by oversight, even though migration
--          0021 already scored it for rarity (and the mobile rarity table
--          already has CW: 6). Because 0021 ran before this row existed, the
--          rarity score is set explicitly here.
--
-- Takes the list from 227 to 228 countries/territories. The mobile
-- CONTINENT_TOTALS (Americas 50 -> 51) and marketing copy ship alongside.
--
-- Name is ASCII ("Curacao") to match the seed convention ("Sao Tome and
-- Principe"): the in-app country search does not fold diacritics.
--
-- Idempotent: safe to re-run.

INSERT INTO country (code, name, region, subregion, recognition, rarity_score)
VALUES ('CW', 'Curacao', 'Americas', 'Caribbean', 'dependent_territory', 6)
ON CONFLICT (code) DO NOTHING;
