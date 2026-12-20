/**
 * Photo cache database - SQLite storage for photo metadata.
 *
 * Enables incremental photo imports by caching:
 * - Photo metadata (id, uri, filename, creation time)
 * - Location data (latitude, longitude)
 * - Precomputed geohash and country code
 *
 * On subsequent imports, only photos newer than last_import_time are scanned.
 */

import * as SQLite from 'expo-sqlite';
import * as geohash from 'ngeohash';

import { haversine } from './photoClustering';
import type { CachedPhoto } from './types';

/** Shape of a row from the cached_photos table (snake_case columns). */
interface CachedPhotoRow {
  id: string;
  uri: string;
  filename: string;
  creation_time: number;
  latitude: number;
  longitude: number;
  geohash: string;
  country_code: string | null;
  width?: number | null;
  height?: number | null;
}

/**
 * Columns selected for every CachedPhoto read. Kept in one place so the
 * width/height migration can't be applied to some read paths and missed on
 * others (a row read without them would silently fall back to a probe decode).
 */
const CACHED_PHOTO_COLUMNS =
  'id, uri, filename, creation_time, latitude, longitude, geohash, country_code, width, height';

/** Convert a snake_case SQLite row to a camelCase CachedPhoto. */
function toCachedPhoto(row: CachedPhotoRow): CachedPhoto {
  return {
    id: row.id,
    uri: row.uri,
    filename: row.filename,
    creationTime: row.creation_time,
    latitude: row.latitude,
    longitude: row.longitude,
    geohash: row.geohash,
    countryCode: row.country_code,
    // Rows written before the width/height migration read as NULL. Left
    // undefined (not 0) so vision preparation falls back to probing the file
    // rather than treating them as a zero-sized image (U5/R7).
    width: row.width ?? undefined,
    height: row.height ?? undefined,
  };
}

const DB_NAME = 'photos.db';
const SCHEMA_VERSION = 4;

/**
 * SQLite has a default limit of 999 bound parameters per query.
 * All batch operations use sizes well under this limit:
 * - cachePhotos: 50 rows × 11 params = 550 params
 * - cacheSuggestions: 50 rows × 3 params = 150 params
 * - removeCachedPhotos: 100 IDs = 100 params (× 3 tables, one query each)
 * - getCachedSuggestions: 100 IDs = 100 params
 * - upsertTags (photoTagDb): 50 rows × 13 params = 650 params
 * - upsertVerdicts (photoTagDb): 50 rows × 6 params = 300 params
 * - upsertIntentTags (photoTagDb): 50 rows × 12 params = 600 params
 * - getTagsForIds / getVerdictsForIds (photoTagDb): 100 IDs = 100 params
 */
export const SQLITE_PARAM_LIMIT = 999;

let db: SQLite.SQLiteDatabase | null = null;
let dbInitPromise: Promise<SQLite.SQLiteDatabase> | null = null;

// ── Write serialization ────────────────────────────────────────────────

/**
 * Tail of the app-level photo-cache write queue.
 *
 * Every writer in this module and in photoCacheDbSuggestions.ts and
 * photoTagDb.ts shares one
 * SQLite connection handle, and `withTransactionAsync` takes NO lock on it.
 * When two transactions overlap on the same handle the second `BEGIN` fails and
 * its automatic `ROLLBACK` discards the FIRST writer's uncommitted work; a bare
 * `runAsync` issued while a transaction is open is enrolled in that transaction
 * and destroyed with it. One collision therefore corrupts both writers — e.g. a
 * confirmed entry exists on the server while its `processed_clusters` row was
 * rolled back by an unrelated writer, so the cluster reappears on re-entry.
 *
 * Fix: funnel every write through this single module-level async mutex so at
 * most one writer touches the handle at a time. Reads are intentionally NOT
 * serialized — they neither open transactions nor enroll in one.
 *
 * The exclusive-transaction variant is deliberately NOT used: it opens a second
 * connection and makes concurrent writes fail with a lock error, which no call
 * site handles.
 */
let writeQueueTail: Promise<unknown> = Promise.resolve();

/**
 * Run a photo-cache write with exclusive access to the shared connection.
 *
 * Callers must resolve `getDb()` BEFORE acquiring the lock and must never call
 * another locked writer from inside `operation` — the mutex is not reentrant.
 * Operations run in call order (FIFO); a failing operation rejects to its own
 * caller without stalling the queue.
 */
export function withPhotoCacheWriteLock<T>(operation: () => Promise<T>): Promise<T> {
  // Run regardless of whether the previous operation resolved or rejected.
  const run = writeQueueTail.then(operation, operation);
  writeQueueTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/**
 * Validate photo ID format for defense-in-depth.
 * expo-media-library returns UUIDs on iOS and numeric strings on Android.
 * Allows alphanumeric characters, hyphens, and forward slashes (Android uses
 * content:// URIs which contain forward slashes when accessed via certain APIs).
 *
 * Note: This validation is defense-in-depth. The primary SQL injection protection
 * comes from parameterized queries (using ? placeholders with batch arrays).
 * This pattern matching provides an additional layer of safety.
 */
const VALID_PHOTO_ID_PATTERN = /^[a-zA-Z0-9/-]+$/;

function isValidPhotoId(id: string): boolean {
  return id.length > 0 && id.length <= 256 && VALID_PHOTO_ID_PATTERN.test(id);
}

function validatePhotoIds(ids: string[]): string[] {
  return ids.filter((id) => {
    if (!isValidPhotoId(id)) {
      if (__DEV__) {
        console.warn(`[PhotoCache] Invalid photo ID format: ${id.substring(0, 50)}`);
      }
      return false;
    }
    return true;
  });
}

/**
 * Get or create the database instance.
 * Uses a promise-based singleton to prevent race conditions where
 * concurrent callers could each open separate DB connections.
 */
export async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (db) {
    return db;
  }

  if (dbInitPromise) {
    return dbInitPromise;
  }

  dbInitPromise = (async () => {
    let conn: SQLite.SQLiteDatabase | null = null;
    try {
      conn = await SQLite.openDatabaseAsync(DB_NAME);
      // Publish the handle only once the schema is ready: a caller that got it
      // mid-init could otherwise write (or open a transaction) while the schema
      // DDL is still running on the same connection.
      await initSchema(conn);
      db = conn;
      return db;
    } catch (error) {
      if (conn) {
        await conn.closeAsync();
      }
      db = null;
      throw error;
    } finally {
      // Clear promise so subsequent calls after close/failure re-init fresh
      dbInitPromise = null;
    }
  })();

  return dbInitPromise;
}

/**
 * Initialize database schema.
 */
async function initSchema(conn: SQLite.SQLiteDatabase): Promise<void> {
  await conn.execAsync(`
    CREATE TABLE IF NOT EXISTS cached_photos (
      id TEXT PRIMARY KEY NOT NULL,
      uri TEXT NOT NULL,
      filename TEXT NOT NULL,
      creation_time INTEGER NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      geohash TEXT NOT NULL,
      country_code TEXT,
      cached_at INTEGER NOT NULL,
      width INTEGER,
      height INTEGER
    );

    CREATE TABLE IF NOT EXISTS photo_cache_metadata (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS processed_clusters (
      cluster_id TEXT PRIMARY KEY NOT NULL,
      status TEXT NOT NULL,
      processed_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cached_place_suggestions (
      cluster_id TEXT PRIMARY KEY NOT NULL,
      suggestions_json TEXT NOT NULL,
      cached_at INTEGER NOT NULL,
      location_key TEXT,
      suggestion_version INTEGER
    );

    CREATE TABLE IF NOT EXISTS cached_trip_segments (
      id TEXT PRIMARY KEY NOT NULL,
      country_code TEXT NOT NULL,
      start_time INTEGER NOT NULL,
      end_time INTEGER NOT NULL,
      photo_count INTEGER NOT NULL,
      cluster_count INTEGER NOT NULL,
      preview_uris TEXT NOT NULL,
      preview_asset_ids TEXT,
      cluster_ids TEXT NOT NULL,
      photo_ids TEXT NOT NULL,
      cached_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cluster_splits (
      sub_cluster_id TEXT PRIMARY KEY NOT NULL,
      parent_cluster_id TEXT NOT NULL,
      photo_ids TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS saved_cluster_photos (
      photo_id TEXT PRIMARY KEY NOT NULL,
      cluster_id TEXT NOT NULL,
      saved_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS photo_ml_tags (
      id TEXT PRIMARY KEY NOT NULL,
      tagger_version INTEGER NOT NULL,
      status TEXT NOT NULL,
      is_screenshot INTEGER NOT NULL,
      face_count INTEGER,
      max_face_area REAL,
      total_face_area REAL,
      human_count INTEGER,
      max_human_area REAL,
      total_human_area REAL,
      labels_json TEXT,
      aesthetic_score REAL,
      is_utility INTEGER,
      computed_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS photo_quiz_verdicts (
      id TEXT PRIMARY KEY NOT NULL,
      eligible INTEGER NOT NULL,
      reason TEXT,
      landscape TEXT,
      classifier_version TEXT NOT NULL,
      classified_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS photo_intent_tags (
      id TEXT PRIMARY KEY NOT NULL,
      meta_version INTEGER NOT NULL,
      is_favorite INTEGER NOT NULL,
      has_adjustments INTEGER NOT NULL,
      subtypes TEXT,
      burst_id TEXT,
      burst_is_representative INTEGER NOT NULL,
      source_user_library INTEGER NOT NULL,
      in_user_album INTEGER NOT NULL,
      altitude REAL,
      gps_speed REAL,
      refreshed_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_cached_photos_creation_time ON cached_photos(creation_time);
    CREATE INDEX IF NOT EXISTS idx_cached_photos_country_code ON cached_photos(country_code);
    CREATE INDEX IF NOT EXISTS idx_cached_photos_geohash ON cached_photos(geohash);
    CREATE INDEX IF NOT EXISTS idx_cluster_splits_parent ON cluster_splits(parent_cluster_id);
    CREATE INDEX IF NOT EXISTS idx_saved_cluster_photos_cluster ON saved_cluster_photos(cluster_id);
    CREATE INDEX IF NOT EXISTS idx_photo_ml_tags_version ON photo_ml_tags(tagger_version);
  `);

  // Migrate pre-existing databases (CREATE TABLE IF NOT EXISTS does not alter an
  // already-created table). location_key lets suggestion lookups fall back to the
  // physical spot when a re-segmented/split cluster mints a new cluster_id.
  await addColumnIfMissing(conn, 'cached_place_suggestions', 'location_key', 'TEXT');
  await conn.execAsync(
    'CREATE INDEX IF NOT EXISTS idx_cached_suggestions_location ON cached_place_suggestions(location_key);'
  );

  // U11/KTD7. Stamps each suggestions row with the SUGGESTION_CACHE_VERSION it
  // was written under, so a matcher change can retire stale non-empty rows at
  // read time. Nullable: rows written before this migration read as NULL and
  // count as stale (see photoCacheDbSuggestions.ts).
  await addColumnIfMissing(conn, 'cached_place_suggestions', 'suggestion_version', 'INTEGER');

  // Venue-rollup U10: signage text Vision read per photo, compact JSON. Nullable:
  // rows from older binaries (no text recognition) read as "not measured".
  await addColumnIfMissing(conn, 'photo_ml_tags', 'sign_text_json', 'TEXT');

  // preview_asset_ids lets a failed thumbnail re-resolve a fresh URI from
  // MediaLibrary. Nullable so pre-existing rows read as [] (retry unavailable
  // for them, placeholder still applies) — see getTripSegments.
  await addColumnIfMissing(conn, 'cached_trip_segments', 'preview_asset_ids', 'TEXT');

  // U5/R7. Pixel dimensions let vision preparation decide whether an image is
  // above the 768px cap without decoding it a second time. The suggestions path
  // reads clusters from this cache rather than from live library assets, so the
  // dimensions have to live here to be usable. Nullable: rows written before
  // this migration read as NULL and fall back to the probe.
  await addColumnIfMissing(conn, 'cached_photos', 'width', 'INTEGER');
  await addColumnIfMissing(conn, 'cached_photos', 'height', 'INTEGER');

  // Store schema version for future migrations. Uses the unlocked helper: the
  // handle is not published yet, so no other writer can reach it, and taking the
  // write lock here would deadlock a writer that holds it across a first getDb().
  await writeMetadata(conn, 'schema_version', SCHEMA_VERSION.toString());
}

/**
 * Add a column to an existing table if it isn't already present.
 * SQLite has no `ADD COLUMN IF NOT EXISTS`; attempt the ALTER and swallow the
 * "duplicate column name" error when the column already exists. (Avoids an extra
 * PRAGMA read so callers' query-call ordering is unaffected.)
 */
async function addColumnIfMissing(
  conn: SQLite.SQLiteDatabase,
  table: string,
  column: string,
  definition: string
): Promise<void> {
  try {
    await conn.execAsync(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/duplicate column name/i.test(message)) {
      throw error;
    }
  }
}

/**
 * Get metadata value by key.
 */
export async function getMetadata(key: string): Promise<string | null> {
  const database = await getDb();
  const result = await database.getFirstAsync<{ value: string }>(
    'SELECT value FROM photo_cache_metadata WHERE key = ?',
    [key]
  );
  return result?.value ?? null;
}

/** Unlocked metadata write. Only for callers that already hold the write lock. */
async function writeMetadata(
  conn: SQLite.SQLiteDatabase,
  key: string,
  value: string
): Promise<void> {
  await conn.runAsync('INSERT OR REPLACE INTO photo_cache_metadata (key, value) VALUES (?, ?)', [
    key,
    value,
  ]);
}

/**
 * Set metadata value.
 */
export async function setMetadata(key: string, value: string): Promise<void> {
  const database = await getDb();
  await withPhotoCacheWriteLock(() => writeMetadata(database, key, value));
}

/**
 * Get the timestamp of the last successful photo import.
 * Returns null if no import has been done.
 */
export async function getLastImportTime(): Promise<number | null> {
  const value = await getMetadata('last_import_time');
  return value ? parseInt(value, 10) : null;
}

/**
 * Set the timestamp of the last successful photo import.
 */
export async function setLastImportTime(timestamp: number): Promise<void> {
  // setMetadata takes the photo-cache write lock itself — do not wrap it here
  // (the mutex is not reentrant).
  await setMetadata('last_import_time', timestamp.toString());
}

/**
 * Cache a batch of photos with their computed metadata.
 * Uses INSERT OR REPLACE to upsert existing entries.
 */
export async function cachePhotos(photos: CachedPhoto[]): Promise<void> {
  if (photos.length === 0) return;

  const database = await getDb();
  const now = Date.now();
  const BATCH_SIZE = 50;

  await withPhotoCacheWriteLock(async () => {
    await database.withTransactionAsync(async () => {
      for (let i = 0; i < photos.length; i += BATCH_SIZE) {
        const batch = photos.slice(i, i + BATCH_SIZE);
        const placeholders = batch.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
        const values = batch.flatMap((p) => [
          p.id,
          p.uri,
          p.filename,
          p.creationTime,
          p.latitude,
          p.longitude,
          p.geohash,
          p.countryCode,
          now,
          p.width ?? null,
          p.height ?? null,
        ]);

        await database.runAsync(
          `INSERT OR REPLACE INTO cached_photos
         (id, uri, filename, creation_time, latitude, longitude, geohash, country_code, cached_at, width, height)
         VALUES ${placeholders}`,
          values
        );
      }
    });
  });
}

/**
 * Get all cached photos.
 * Returns photos sorted by creation time (newest first).
 */
export async function getAllCachedPhotos(): Promise<CachedPhoto[]> {
  const database = await getDb();
  const rows = await database.getAllAsync<CachedPhotoRow>(
    `SELECT ${CACHED_PHOTO_COLUMNS} FROM cached_photos ORDER BY creation_time DESC`
  );

  return rows.map(toCachedPhoto);
}

/**
 * Get cached photos by country code.
 */
export async function getCachedPhotosByCountry(countryCode: string): Promise<CachedPhoto[]> {
  const database = await getDb();
  const rows = await database.getAllAsync<CachedPhotoRow>(
    `SELECT ${CACHED_PHOTO_COLUMNS} FROM cached_photos WHERE country_code = ? ORDER BY creation_time DESC`,
    [countryCode]
  );

  return rows.map(toCachedPhoto);
}

/**
 * Get count of cached photos.
 */
export async function getCachedPhotoCount(): Promise<number> {
  const database = await getDb();
  const result = await database.getFirstAsync<{ count: number }>(
    'SELECT COUNT(*) as count FROM cached_photos'
  );
  return result?.count ?? 0;
}

/**
 * Get count of cached photos for a specific country.
 * Uses indexed query - fast O(1) lookup.
 */
export async function getPhotoCountByCountry(countryCode: string): Promise<number> {
  const database = await getDb();
  const result = await database.getFirstAsync<{ count: number }>(
    'SELECT COUNT(*) as count FROM cached_photos WHERE country_code = ?',
    [countryCode]
  );
  return result?.count ?? 0;
}

// 14 days in milliseconds - matches TIME_GAP_THRESHOLD_MS in photoClustering.ts
const TRIP_GAP_THRESHOLD_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Get count of potential trip candidates for a specific country.
 * Trips are segmented by 14+ day gaps between photos.
 * Counted in SQL (LAG over creation_time) so a country with thousands of
 * photos doesn't marshal every row into JS: 1 for the first photo, plus 1 for
 * every gap above the threshold.
 */
export async function getTripCandidateCountByCountry(countryCode: string): Promise<number> {
  const database = await getDb();
  const result = await database.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) AS count FROM (
       SELECT creation_time - LAG(creation_time) OVER (ORDER BY creation_time) AS gap
       FROM cached_photos
       WHERE country_code = ?
     )
     WHERE gap IS NULL OR gap > ?`,
    [countryCode, TRIP_GAP_THRESHOLD_MS]
  );
  return result?.count ?? 0;
}

/**
 * Check if cache has any data.
 */
export async function hasCachedPhotos(): Promise<boolean> {
  const count = await getCachedPhotoCount();
  return count > 0;
}

// ── Nearby photo search ────────────────────────────────────────────────

// Adaptive radius thresholds — narrow the search when too many results in dense areas
const RADIUS_TIERS_M = [500, 200, 100];
const MAX_BEFORE_NARROWING = 10;

/**
 * Find cached photos near the given coordinates using adaptive radius.
 * Starts at 500m, narrows to 200m then 100m if more than 10 photos found.
 * Uses geohash prefix matching for fast indexed lookup, then haversine post-filter.
 *
 * Returns photos sorted by distance (nearest first).
 */
export async function getPhotosNearLocation(
  latitude: number,
  longitude: number,
  maxResults: number = 20
): Promise<CachedPhoto[]> {
  const database = await getDb();

  // Use precision 6 (~1.2km cells) so that the LIKE prefix covers the 500m max radius
  const centerHash = geohash.encode(latitude, longitude, 6);
  const neighborHashes = geohash.neighbors(centerHash);
  const allHashes = [centerHash, ...Object.values(neighborHashes)];

  // Query all photos whose geohash (precision 7) starts with any of these precision-6 prefixes
  const conditions = allHashes.map(() => "geohash LIKE ? || '%'").join(' OR ');
  const rows = await database.getAllAsync<CachedPhotoRow>(
    `SELECT ${CACHED_PHOTO_COLUMNS} FROM cached_photos WHERE ${conditions} ORDER BY creation_time DESC`,
    allHashes
  );

  // Compute haversine distances once
  const withDistance = rows.map((row) => ({
    photo: toCachedPhoto(row),
    distance: haversine(latitude, longitude, row.latitude, row.longitude),
  }));

  // Adaptive radius: start wide, narrow if too many results
  for (const radius of RADIUS_TIERS_M) {
    const filtered = withDistance.filter((p) => p.distance <= radius);
    if (
      filtered.length <= MAX_BEFORE_NARROWING ||
      radius === RADIUS_TIERS_M[RADIUS_TIERS_M.length - 1]
    ) {
      return filtered
        .sort((a, b) => a.distance - b.distance)
        .slice(0, maxResults)
        .map((p) => p.photo);
    }
  }

  // Fallback (shouldn't reach here due to the loop above)
  return [];
}

/**
 * Remove photos by IDs (for handling deleted photos).
 * IDs are validated for defense-in-depth against malformed input.
 * Deletes in batches to avoid SQLite bound-parameter limits.
 */
export async function removeCachedPhotos(ids: string[]): Promise<void> {
  if (ids.length === 0) return;

  // Defense-in-depth: validate IDs even though we use parameterized queries
  const validIds = validatePhotoIds(ids);
  if (validIds.length === 0) return;

  // Batch size must stay under SQLITE_PARAM_LIMIT (999)
  const BATCH_SIZE = Math.min(100, SQLITE_PARAM_LIMIT);

  const database = await getDb();

  // Bare (non-transactional) writes still take the lock: issued while another
  // writer's transaction is open they would be enrolled in it and lost on its
  // rollback.
  await withPhotoCacheWriteLock(async () => {
    for (let i = 0; i < validIds.length; i += BATCH_SIZE) {
      const batch = validIds.slice(i, i + BATCH_SIZE);
      const placeholders = batch.map(() => '?').join(',');
      await database.runAsync(`DELETE FROM cached_photos WHERE id IN (${placeholders})`, batch);
      // Derived per-photo rows follow the photo out of the cache: a deleted asset
      // can never be re-tagged or re-classified, so leaving them would leak rows
      // that nothing can ever join back to.
      await database.runAsync(`DELETE FROM photo_ml_tags WHERE id IN (${placeholders})`, batch);
      await database.runAsync(
        `DELETE FROM photo_quiz_verdicts WHERE id IN (${placeholders})`,
        batch
      );
      await database.runAsync(`DELETE FROM photo_intent_tags WHERE id IN (${placeholders})`, batch);
    }
  });
}

/**
 * Get all cached photo IDs (for validation against device library).
 */
export async function getCachedPhotoIds(): Promise<Set<string>> {
  const database = await getDb();
  const rows = await database.getAllAsync<{ id: string }>('SELECT id FROM cached_photos');
  return new Set(rows.map((r) => r.id));
}

/**
 * Clear entire photo cache including sensitive suggestion/cluster data.
 * Call this on logout or when user requests full refresh.
 */
export async function clearPhotoCache(): Promise<void> {
  const database = await getDb();
  await withPhotoCacheWriteLock(async () => {
    await database.withTransactionAsync(async () => {
      await database.runAsync('DELETE FROM cached_photos');
      await database.runAsync('DELETE FROM processed_clusters');
      await database.runAsync('DELETE FROM cached_place_suggestions');
      await database.runAsync('DELETE FROM cached_trip_segments');
      await database.runAsync('DELETE FROM cluster_splits');
      await database.runAsync('DELETE FROM saved_cluster_photos');
      await database.runAsync('DELETE FROM photo_ml_tags');
      await database.runAsync('DELETE FROM photo_quiz_verdicts');
      await database.runAsync('DELETE FROM photo_intent_tags');
      await database.runAsync("DELETE FROM photo_cache_metadata WHERE key = 'last_import_time'");
      await database.runAsync(
        "DELETE FROM photo_cache_metadata WHERE key = 'last_background_sync_time'"
      );
      // Tags were just wiped, so drop the pass throttles too - otherwise the
      // first re-tagging/refresh pass after a full reset waits out a stale window.
      await database.runAsync(
        "DELETE FROM photo_cache_metadata WHERE key = 'last_tagging_pass_at'"
      );
      await database.runAsync("DELETE FROM photo_cache_metadata WHERE key = 'last_intent_pass_at'");
      // Clear last_candidate_* metadata keys to avoid stale selections.
      // Note: The LIKE pattern is a hardcoded string literal, not user input,
      // so there is no SQL injection risk here.
      await database.runAsync("DELETE FROM photo_cache_metadata WHERE key LIKE 'last_candidate_%'");
    });
  });
}

// ── Trip segment caching ──────────────────────────────────────────────

export interface TripSegmentRow {
  id: string;
  countryCode: string;
  startTime: number;
  endTime: number;
  photoCount: number;
  clusterCount: number;
  previewUris: string[];
  previewAssetIds: string[];
  clusterIds: string[];
  photoIds: string[];
}

/**
 * Save pre-computed trip segments, replacing any previous data.
 * Called at the end of a scan so usePhotoTrips can read lightweight rows
 * instead of loading the entire cached_photos table.
 */
export async function saveTripSegments(segments: TripSegmentRow[]): Promise<void> {
  const database = await getDb();
  const now = Date.now();
  const BATCH_SIZE = 50;

  await withPhotoCacheWriteLock(async () => {
    await database.withTransactionAsync(async () => {
      await database.runAsync('DELETE FROM cached_trip_segments');

      for (let i = 0; i < segments.length; i += BATCH_SIZE) {
        const batch = segments.slice(i, i + BATCH_SIZE);
        const placeholders = batch.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
        const values = batch.flatMap((s) => [
          s.id,
          s.countryCode,
          s.startTime,
          s.endTime,
          s.photoCount,
          s.clusterCount,
          JSON.stringify(s.previewUris),
          JSON.stringify(s.previewAssetIds),
          JSON.stringify(s.clusterIds),
          JSON.stringify(s.photoIds),
          now,
        ]);

        await database.runAsync(
          `INSERT INTO cached_trip_segments
         (id, country_code, start_time, end_time, photo_count, cluster_count, preview_uris, preview_asset_ids, cluster_ids, photo_ids, cached_at)
         VALUES ${placeholders}`,
          values
        );
      }
    });
  });
}

/**
 * Get all cached trip segments.
 * Returns lightweight summary rows — no individual photo data loaded.
 */
export async function getTripSegments(): Promise<TripSegmentRow[]> {
  const database = await getDb();
  const rows = await database.getAllAsync<{
    id: string;
    country_code: string;
    start_time: number;
    end_time: number;
    photo_count: number;
    cluster_count: number;
    preview_uris: string;
    preview_asset_ids: string | null;
    cluster_ids: string;
    photo_ids: string;
  }>('SELECT * FROM cached_trip_segments ORDER BY start_time DESC');

  return rows.map((row) => ({
    id: row.id,
    countryCode: row.country_code,
    startTime: row.start_time,
    endTime: row.end_time,
    photoCount: row.photo_count,
    clusterCount: row.cluster_count,
    previewUris: JSON.parse(row.preview_uris) as string[],
    // Rows cached before the preview_asset_ids migration have no value here;
    // read them as [] so the surfaces still render (retry unavailable, but the
    // placeholder still applies).
    previewAssetIds: row.preview_asset_ids ? (JSON.parse(row.preview_asset_ids) as string[]) : [],
    clusterIds: JSON.parse(row.cluster_ids) as string[],
    photoIds: JSON.parse(row.photo_ids) as string[],
  }));
}

export interface TripSegmentSummary {
  tripCount: number;
  /** First preview URI of each of the newest segments (segments without one are skipped). */
  previewUris: string[];
}

/**
 * Count of trip segments plus preview thumbnails from the newest few.
 * For surfaces that only show a count and a couple of thumbnails: unlike
 * getTripSegments, it never reads or parses the photo_ids / cluster_ids blobs.
 */
export async function getTripSegmentSummary(previewLimit: number): Promise<TripSegmentSummary> {
  const database = await getDb();
  const [countRow, previewRows] = await Promise.all([
    database.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM cached_trip_segments'),
    database.getAllAsync<{ preview_uris: string }>(
      'SELECT preview_uris FROM cached_trip_segments ORDER BY start_time DESC LIMIT ?',
      [previewLimit]
    ),
  ]);

  const previewUris: string[] = [];
  for (const row of previewRows) {
    try {
      const uris = JSON.parse(row.preview_uris) as string[];
      if (Array.isArray(uris) && uris.length > 0) previewUris.push(uris[0]);
    } catch {
      // A malformed row only costs its thumbnail.
    }
  }

  return { tripCount: countRow?.count ?? 0, previewUris };
}

/**
 * Clear cached trip segments.
 */
export async function clearTripSegments(): Promise<void> {
  const database = await getDb();
  await withPhotoCacheWriteLock(() => database.runAsync('DELETE FROM cached_trip_segments'));
}

/**
 * Close the database connection.
 * Primarily used for testing cleanup.
 */
export async function closeDb(): Promise<void> {
  // Queue behind in-flight writes so the handle is never closed mid-transaction.
  await withPhotoCacheWriteLock(async () => {
    if (db) {
      await db.closeAsync();
      db = null;
    }
    dbInitPromise = null;
  });
}
