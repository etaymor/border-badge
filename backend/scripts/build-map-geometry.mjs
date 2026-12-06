#!/usr/bin/env node

/**
 * Map Geometry Build Script
 *
 * Projects Natural Earth / US Census TopoJSON into the self-hosted SVG path
 * JSON that the /tools visited maps render server-side. The pages run under a
 * nonce-only CSP, so the geometry ships from /static rather than a CDN.
 *
 * Re-run from backend/:
 *   NODE_PATH=/tmp/map-gen-check/node_modules node scripts/build-map-geometry.mjs
 *
 * NODE_PATH must contain world-atlas@2, us-atlas@3, topojson-client@3 and
 * d3-geo@3 (`npm install --prefix /tmp/map-gen-check world-atlas us-atlas
 * topojson-client d3-geo`). They are build-time only, so they stay out of
 * backend/package.json.
 *
 * Writes:
 *   app/static/data/world-paths.json     geoNaturalEarth1, 960x500, all 228 codes
 *   app/static/data/pacific-paths.json   same, centred on 160E for the Oceania map
 *   app/static/data/us-states-paths.json geoAlbersUsa, 960x600, 50 states + DC + 5 territories
 *
 * Then prints the regional viewBoxes hard-coded in app/core/map_tools.py.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const d3 = require('d3-geo');
const topojson = require('topojson-client');
const worldTopology = require('world-atlas/countries-110m.json');
const usTopology = require('us-atlas/states-10m.json');

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.join(SCRIPT_DIR, '..');
const SEED_FILE = path.join(BACKEND_DIR, '../supabase/seed/countries.sql');
const OUTPUT_DIR = path.join(BACKEND_DIR, 'app/static/data');

const WORLD_SIZE = [960, 500];
const US_SIZE = [960, 600];
const PACIFIC_CENTER_LON = 160;

// ISO 3166-1 numeric ids, which is what world-atlas keys its features by.
const ISO_NUMERIC = {
  AD: '020', AE: '784', AF: '004', AG: '028', AI: '660', AL: '008', AM: '051',
  AO: '024', AQ: '010', AR: '032', AS: '016', AT: '040', AU: '036', AW: '533',
  AZ: '031', BA: '070', BB: '052', BD: '050', BE: '056', BF: '854', BG: '100',
  BH: '048', BI: '108', BJ: '204', BL: '652', BM: '060', BN: '096', BO: '068',
  BR: '076', BS: '044', BT: '064', BW: '072', BY: '112', BZ: '084', CA: '124',
  CD: '180', CF: '140', CG: '178', CH: '756', CI: '384', CK: '184', CL: '152',
  CM: '120', CN: '156', CO: '170', CR: '188', CU: '192', CV: '132', CW: '531',
  CY: '196', CZ: '203', DE: '276', DJ: '262', DK: '208', DM: '212', DO: '214',
  DZ: '012', EC: '218', EE: '233', EG: '818', ER: '232', ES: '724', ET: '231',
  FI: '246', FJ: '242', FK: '238', FM: '583', FO: '234', FR: '250', GA: '266',
  GB: '826', GD: '308', GE: '268', GF: '254', GH: '288', GI: '292', GL: '304',
  GM: '270', GN: '324', GP: '312', GQ: '226', GR: '300', GT: '320', GU: '316',
  GW: '624', GY: '328', HK: '344', HN: '340', HR: '191', HT: '332', HU: '348',
  ID: '360', IE: '372', IL: '376', IM: '833', IN: '356', IQ: '368', IR: '364',
  IS: '352', IT: '380', JM: '388', JO: '400', JP: '392', KE: '404', KG: '417',
  KH: '116', KI: '296', KM: '174', KN: '659', KP: '408', KR: '410', KW: '414',
  KY: '136', KZ: '398', LA: '418', LB: '422', LC: '662', LI: '438', LK: '144',
  LR: '430', LS: '426', LT: '440', LU: '442', LV: '428', LY: '434', MA: '504',
  MC: '492', MD: '498', ME: '499', MF: '663', MG: '450', MH: '584', MK: '807',
  ML: '466', MM: '104', MN: '496', MO: '446', MQ: '474', MR: '478', MT: '470',
  MU: '480', MV: '462', MW: '454', MX: '484', MY: '458', MZ: '508', NA: '516',
  NE: '562', NG: '566', NI: '558', NL: '528', NO: '578', NP: '524', NR: '520',
  NZ: '554', OM: '512', PA: '591', PE: '604', PF: '258', PG: '598', PH: '608',
  PK: '586', PL: '616', PR: '630', PS: '275', PT: '620', PW: '585', PY: '600',
  QA: '634', RO: '642', RS: '688', RU: '643', RW: '646', SA: '682', SB: '090',
  SC: '690', SD: '729', SE: '752', SG: '702', SI: '705', SK: '703', SL: '694',
  SM: '674', SN: '686', SO: '706', SR: '740', SS: '728', ST: '678', SV: '222',
  SY: '760', SZ: '748', TC: '796', TD: '148', TG: '768', TH: '764', TJ: '762',
  TL: '626', TM: '795', TN: '788', TO: '776', TR: '792', TT: '780', TV: '798',
  TW: '158', TZ: '834', UA: '804', UG: '800', US: '840', UY: '858', UZ: '860',
  VA: '336', VC: '670', VE: '862', VG: '092', VI: '850', VN: '704', VU: '548',
  WS: '882', YE: '887', ZA: '710', ZM: '894', ZW: '716',
};

// Natural Earth features that world-atlas ships without an ISO id.
const NAME_MATCHED = { XK: 'Kosovo', XN: 'N. Cyprus' };

// Natural Earth splits Somaliland out of Somalia; the 228 list does not.
const FOLD_INTO = { SO: ['Somaliland'] };

// Natural Earth's France multipolygon carries French Guiana. Without the split,
// marking France visited would also paint South America.
const SPLIT_FROM = { GF: { parent: 'FR', test: ([lon]) => lon < -30 } };

// Real [lon, lat] for destinations too small for a 110m polygon. Each becomes
// a clickable dot projected through the same projection as the polygons.
const MARKER_LONLAT = {
  AD: [1.55, 42.55], AG: [-61.8, 17.08], AI: [-63.05, 18.22], AS: [-170.7, -14.28],
  AW: [-69.97, 12.52], BB: [-59.55, 13.15], BH: [50.55, 26.07], BL: [-62.83, 17.9],
  BM: [-64.75, 32.31], CK: [-159.78, -21.24], CV: [-24.0, 16.0], CW: [-68.95, 12.17],
  DM: [-61.35, 15.41], FM: [158.16, 6.92], FO: [-6.9, 62.0], GD: [-61.68, 12.12],
  GI: [-5.35, 36.14], GP: [-61.55, 16.25], GU: [144.79, 13.44], HK: [114.17, 22.32],
  IM: [-4.55, 54.23], KI: [172.98, 1.45], KM: [43.87, -11.88], KN: [-62.75, 17.3],
  KY: [-81.25, 19.31], LC: [-60.97, 13.91], LI: [9.55, 47.16], MC: [7.42, 43.74],
  MF: [-63.06, 18.07], MH: [171.38, 7.1], MO: [113.55, 22.17], MQ: [-61.02, 14.64],
  MT: [14.4, 35.92], MU: [57.55, -20.3], MV: [73.51, 4.17], NR: [166.93, -0.52],
  PF: [-149.43, -17.65], PW: [134.58, 7.5], SC: [55.45, -4.68], SG: [103.82, 1.35],
  SM: [12.45, 43.94], ST: [6.61, 0.25], TC: [-71.8, 21.8], TO: [-175.2, -21.17],
  TV: [179.2, -8.52], VA: [12.45, 41.9], VC: [-61.2, 13.25], VG: [-64.62, 18.43],
  VI: [-64.83, 18.34], WS: [-172.1, -13.76], XI: [-6.7, 54.6], XS: [-4.2, 56.8],
  XW: [-3.75, 52.3], ZZ: [39.3, -6.1],
};

// Regional spokes reuse the world geometry with a zoomed viewBox. `cap` clips
// a giant spanner (Russia reaches the Pacific) so it cannot drag the frame
// across Asia; `spanners` are allowed to have their label point off-frame as
// long as part of the shape is visible.
const REGIONS = [
  {
    key: 'europe', dataset: 'world', match: (c) => c.region === 'Europe',
    cap: [[-25, 34], [45, 72]], spanners: ['RU'],
  },
  { key: 'asia', dataset: 'world', match: (c) => c.region === 'Asia' },
  { key: 'africa', dataset: 'world', match: (c) => c.region === 'Africa' },
  { key: 'caribbean', dataset: 'world', match: (c) => c.subregion === 'Caribbean' },
  {
    key: 'south-america', dataset: 'world',
    match: (c) => c.subregion === 'South America',
  },
  {
    key: 'central-america', dataset: 'world',
    match: (c) => c.subregion === 'Central America',
  },
  { key: 'oceania', dataset: 'pacific', match: (c) => c.region === 'Oceania' },
];

const MIN_ASPECT = 1.0;
const MAX_ASPECT = 2.0;

// US territories sit on an inset strip under the Gulf, because geoAlbersUsa
// has no projection for them.
const US_TERRITORY_INSETS = ['PR', 'VI', 'GU', 'AS', 'MP'];
const US_INSET_Y = 560;
const US_INSET_X0 = 690;
const US_INSET_STEP = 56;
const US_SIMPLIFY_PX = 0.5;
// Aleutian and Keys islets under 1px² are invisible at 960px and were a third
// of Alaska's path. The world map keeps every islet because the regional
// spokes zoom in on them.
const US_MIN_RING_AREA_PX = 1;

const US_FIPS = {
  '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO',
  '09': 'CT', '10': 'DE', '11': 'DC', '12': 'FL', '13': 'GA', '15': 'HI',
  '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA', '20': 'KS', '21': 'KY',
  '22': 'LA', '23': 'ME', '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN',
  '28': 'MS', '29': 'MO', '30': 'MT', '31': 'NE', '32': 'NV', '33': 'NH',
  '34': 'NJ', '35': 'NM', '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH',
  '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI', '45': 'SC', '46': 'SD',
  '47': 'TN', '48': 'TX', '49': 'UT', '50': 'VT', '51': 'VA', '53': 'WA',
  '54': 'WV', '55': 'WI', '56': 'WY',
};

// DC is a ~1px polygon at this scale, so it renders as a dot like the
// territories.
const US_DOT_ONLY = new Set(['DC']);

// ---------------------------------------------------------------------------
// Path serialisation
// ---------------------------------------------------------------------------

const round1 = (n) => {
  const r = Math.round(n * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
};

/**
 * d3-geo path context that rounds to 1 decimal and drops the consecutive
 * duplicates rounding creates. Rings left with fewer than 3 points are
 * sub-pixel islets and are dropped.
 */
class CompactPath {
  constructor() {
    this.rings = [];
    this.ring = null;
  }

  moveTo(x, y) {
    this.ring = [[round1(x), round1(y)]];
    this.rings.push(this.ring);
  }

  lineTo(x, y) {
    const point = [round1(x), round1(y)];
    const [px, py] = this.ring[this.ring.length - 1];
    if (point[0] !== px || point[1] !== py) this.ring.push(point);
  }

  closePath() {
    this.ring = null;
  }

  arc() {}

  kept(minArea) {
    return this.rings.filter((ring) => ring.length >= 3 && Math.abs(ringArea(ring)) >= minArea);
  }
}

function ringArea(ring) {
  let twice = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    twice += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return twice / 2;
}

function segmentDistance2([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  const t = length2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length2)) : 0;
  return (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
}

/** Douglas-Peucker over projected points; returns a keep-mask. */
function douglasPeucker(points, tolerance) {
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const tolerance2 = tolerance * tolerance;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let farthest = -1;
    let farthestDistance = tolerance2;
    for (let i = a + 1; i < b; i += 1) {
      const distance = segmentDistance2(points[i], points[a], points[b]);
      if (distance > farthestDistance) {
        farthest = i;
        farthestDistance = distance;
      }
    }
    if (farthest !== -1) {
      keep[farthest] = 1;
      stack.push([a, farthest], [farthest, b]);
    }
  }
  return keep;
}

/**
 * Simplify every shared arc once, in projected pixels, before features are
 * built. Neighbouring states reference the same arc, so their common border
 * stays identical and no slivers open between them.
 */
function simplifyTopology(topology, projection, tolerance) {
  const decode = topojson.transform(topology.transform);
  const arcs = topology.arcs.map((arc) => {
    const absolute = arc.map((point, index) => decode(point, index));
    const projected = absolute.map((point) => projection(point));
    if (projected.some((point) => point === null)) return absolute;
    const keep = douglasPeucker(projected, tolerance);
    return absolute.filter((_, index) => keep[index]);
  });
  const { transform: _transform, ...rest } = topology;
  return { ...rest, arcs };
}

function serialise(projection, feature, minRingArea = 0) {
  const context = new CompactPath();
  d3.geoPath(projection, context)(feature);
  const rings = context.kept(minRingArea);
  if (rings.length === 0) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const ring of rings) {
    for (const [x, y] of ring) {
      x0 = Math.min(x0, x); y0 = Math.min(y0, y);
      x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
  }
  const d = rings
    .map((ring) => `M${ring.map(([x, y]) => `${x},${y}`).join('L')}Z`)
    .join('');
  return { d, bbox: [x0, y0, x1, y1] };
}

function polygonsOf(geometry) {
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  throw new Error(`unexpected geometry type ${geometry.type}`);
}

/** Label point: centroid of the largest projected polygon. */
function labelPoint(projection, geometry) {
  const pathGen = d3.geoPath(projection);
  let best = null;
  let bestArea = -1;
  for (const coordinates of polygonsOf(geometry)) {
    const polygon = { type: 'Polygon', coordinates };
    const area = pathGen.area(polygon);
    if (area > bestArea) {
      bestArea = area;
      best = polygon;
    }
  }
  let [cx, cy] = pathGen.centroid(best);
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
    [cx, cy] = projection(d3.geoCentroid(best));
  }
  return [round1(cx), round1(cy)];
}

function markerEntry(projection, lonlat) {
  const projected = projection(lonlat);
  if (!projected) throw new Error(`cannot project ${lonlat}`);
  return { d: null, cx: round1(projected[0]), cy: round1(projected[1]) };
}

// ---------------------------------------------------------------------------
// Seed parsing
// ---------------------------------------------------------------------------

function readSeedCountries() {
  const sql = fs.readFileSync(SEED_FILE, 'utf8');
  const row = /^\('([A-Z]{2})', '([^']+)', '([^']+)', '([^']+)', '([a-z_]+)'\)/gm;
  const countries = [...sql.matchAll(row)].map((m) => ({
    code: m[1], name: m[2], region: m[3], subregion: m[4], recognition: m[5],
  }));
  if (countries.length !== 228) {
    throw new Error(`expected 228 seed countries, parsed ${countries.length}`);
  }
  return countries;
}

// ---------------------------------------------------------------------------
// World / Pacific
// ---------------------------------------------------------------------------

function worldSourceGeometries() {
  const objects = worldTopology.objects.countries.geometries;
  const byKey = new Map();
  for (const geometry of objects) {
    byKey.set(geometry.id ?? `name:${geometry.properties.name}`, geometry);
  }
  return byKey;
}

function sourceKeyFor(code) {
  if (NAME_MATCHED[code]) return `name:${NAME_MATCHED[code]}`;
  return ISO_NUMERIC[code];
}

function resolveWorldGeometries(countries) {
  const sources = worldSourceGeometries();
  const used = new Set();
  const geometries = new Map();

  for (const { code } of countries) {
    const key = sourceKeyFor(code);
    if (!key || !sources.has(key)) continue;
    used.add(key);
    const folded = (FOLD_INTO[code] ?? []).map((name) => {
      const foldKey = `name:${name}`;
      if (!sources.has(foldKey)) throw new Error(`fold source ${name} missing`);
      used.add(foldKey);
      return sources.get(foldKey);
    });
    const geometry = folded.length
      ? topojson.merge(worldTopology, [sources.get(key), ...folded])
      : topojson.feature(worldTopology, sources.get(key)).geometry;
    geometries.set(code, geometry);
  }

  for (const [code, { parent, test }] of Object.entries(SPLIT_FROM)) {
    const polygons = polygonsOf(geometries.get(parent));
    const moved = polygons.filter((p) => test(d3.geoCentroid({ type: 'Polygon', coordinates: p })));
    const kept = polygons.filter((p) => !moved.includes(p));
    if (moved.length === 0) throw new Error(`no polygon split from ${parent} for ${code}`);
    geometries.set(parent, { type: 'MultiPolygon', coordinates: kept });
    geometries.set(code, { type: 'MultiPolygon', coordinates: moved });
  }

  const context = [];
  for (const [key, geometry] of sources) {
    if (!used.has(key)) context.push(geometry);
  }
  return { geometries, context };
}

function buildWorldDataset(countries, projection, label) {
  const { geometries, context } = resolveWorldGeometries(countries);
  const paths = {};
  const missing = [];

  for (const { code } of countries) {
    const geometry = geometries.get(code);
    const shape = geometry && serialise(projection, { type: 'Feature', geometry });
    if (shape) {
      const [cx, cy] = labelPoint(projection, geometry);
      paths[code] = { d: shape.d, cx, cy, bbox: shape.bbox };
    } else if (MARKER_LONLAT[code]) {
      paths[code] = markerEntry(projection, MARKER_LONLAT[code]);
    } else {
      missing.push(code);
    }
  }
  if (missing.length) {
    throw new Error(`${label}: no polygon or marker for ${missing.join(', ')}`);
  }

  const contextPaths = context
    .map((geometry) => {
      const feature = topojson.feature(worldTopology, geometry);
      const shape = serialise(projection, feature);
      return shape && { name: geometry.properties.name, d: shape.d, bbox: shape.bbox };
    })
    .filter(Boolean);

  return {
    viewBox: `0 0 ${WORLD_SIZE[0]} ${WORLD_SIZE[1]}`,
    projection: label === 'pacific'
      ? `geoNaturalEarth1 rotate(-${PACIFIC_CENTER_LON})`
      : 'geoNaturalEarth1',
    source: 'world-atlas@2 countries-110m',
    paths,
    contextPaths,
  };
}

function worldProjection(centerLon = 0) {
  return d3
    .geoNaturalEarth1()
    .rotate([-centerLon, 0])
    .fitExtent([[4, 4], [WORLD_SIZE[0] - 4, WORLD_SIZE[1] - 4]], { type: 'Sphere' });
}

// ---------------------------------------------------------------------------
// Regional framing
// ---------------------------------------------------------------------------

function projectedCap(projection, [[lon0, lat0], [lon1, lat1]]) {
  const points = [];
  for (let i = 0; i <= 20; i += 1) {
    const lon = lon0 + ((lon1 - lon0) * i) / 20;
    const lat = lat0 + ((lat1 - lat0) * i) / 20;
    points.push([lon, lat0], [lon, lat1], [lon0, lat], [lon1, lat]);
  }
  const projected = points.map((p) => projection(p));
  return [
    Math.min(...projected.map((p) => p[0])), Math.min(...projected.map((p) => p[1])),
    Math.max(...projected.map((p) => p[0])), Math.max(...projected.map((p) => p[1])),
  ];
}

const intersect = (a, b) => [
  Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3]),
];

function frameRegion(region, countries, dataset, projection) {
  const members = countries.filter(region.match);
  const cap = region.cap ? projectedCap(projection, region.cap) : null;
  let box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { code } of members) {
    const entry = dataset.paths[code];
    let extent = entry.d ? entry.bbox : [entry.cx, entry.cy, entry.cx, entry.cy];
    if (cap) extent = intersect(extent, cap);
    box = [
      Math.min(box[0], extent[0]), Math.min(box[1], extent[1]),
      Math.max(box[2], extent[2]), Math.max(box[3], extent[3]),
    ];
  }

  let [x0, y0, x1, y1] = box;
  const pad = Math.max(x1 - x0, y1 - y0) * 0.04;
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  let w = x1 - x0;
  let h = y1 - y0;
  if (w / h < MIN_ASPECT) {
    const grow = h * MIN_ASPECT - w;
    x0 -= grow / 2; w += grow;
  } else if (w / h > MAX_ASPECT) {
    const grow = w / MAX_ASPECT - h;
    y0 -= grow / 2; h += grow;
  }
  const viewBox = [Math.floor(x0), Math.floor(y0), Math.ceil(w) + 1, Math.ceil(h) + 1];
  const [vx, vy, vw, vh] = viewBox;
  const inside = (x, y) => x >= vx && x <= vx + vw && y >= vy && y <= vy + vh;

  const offFrame = members.filter(({ code }) => {
    const entry = dataset.paths[code];
    if (inside(entry.cx, entry.cy)) return false;
    if (!entry.d || !(region.spanners ?? []).includes(code)) return true;
    const [bx0, by0, bx1, by1] = entry.bbox;
    return bx1 < vx || bx0 > vx + vw || by1 < vy || by0 > vy + vh;
  });
  if (offFrame.length) {
    throw new Error(`${region.key}: off-frame ${offFrame.map((c) => c.code).join(', ')}`);
  }

  return {
    key: region.key,
    dataset: region.dataset,
    count: members.length,
    viewBox: viewBox.join(' '),
    dotRadius: Math.round(Math.max(vw / 150, 0.4) * 100) / 100,
  };
}

// ---------------------------------------------------------------------------
// US states
// ---------------------------------------------------------------------------

function buildUsDataset() {
  const statesOf = (topology) =>
    topojson.feature(topology, topology.objects.states).features.filter((f) => US_FIPS[f.id]);
  const fullDetail = statesOf(usTopology);
  if (fullDetail.length !== 51) {
    throw new Error(`expected 51 state features, got ${fullDetail.length}`);
  }

  const projection = d3
    .geoAlbersUsa()
    .fitExtent([[10, 10], [US_SIZE[0] - 10, 535]], { type: 'FeatureCollection', features: fullDetail });
  // The 10m source carries several times the detail a 960px map can show.
  const states = statesOf(simplifyTopology(usTopology, projection, US_SIMPLIFY_PX));

  const paths = {};
  for (const feature of states) {
    const code = US_FIPS[feature.id];
    const [cx, cy] = labelPoint(projection, feature.geometry);
    if (US_DOT_ONLY.has(code)) {
      paths[code] = { d: null, cx, cy };
      continue;
    }
    const shape = serialise(projection, feature, US_MIN_RING_AREA_PX);
    paths[code] = { d: shape.d, cx, cy, bbox: shape.bbox };
  }
  US_TERRITORY_INSETS.forEach((code, index) => {
    paths[code] = { d: null, cx: US_INSET_X0 + index * US_INSET_STEP, cy: US_INSET_Y, inset: true };
  });

  return {
    viewBox: `0 0 ${US_SIZE[0]} ${US_SIZE[1]}`,
    projection: 'geoAlbersUsa',
    source: 'us-atlas@3 states-10m',
    paths,
    contextPaths: [],
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function writeDataset(name, dataset) {
  const file = path.join(OUTPUT_DIR, `${name}-paths.json`);
  const json = `${JSON.stringify(dataset)}\n`;
  fs.writeFileSync(file, json);
  const entries = Object.values(dataset.paths);
  const polygons = entries.filter((e) => e.d).length;
  console.log(
    `✓ ${path.relative(BACKEND_DIR, file)}  ${(json.length / 1024).toFixed(1)} KB  ` +
      `${entries.length} destinations (${polygons} polygons, ${entries.length - polygons} dots), ` +
      `${dataset.contextPaths.length} context shapes` +
      (dataset.contextPaths.length
        ? ` [${dataset.contextPaths.map((c) => c.name).join(', ')}]`
        : ''),
  );
}

function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const countries = readSeedCountries();

  const worldProj = worldProjection();
  const pacificProj = worldProjection(PACIFIC_CENTER_LON);
  const datasets = {
    world: buildWorldDataset(countries, worldProj, 'world'),
    pacific: buildWorldDataset(countries, pacificProj, 'pacific'),
  };
  writeDataset('world', datasets.world);
  writeDataset('pacific', datasets.pacific);
  writeDataset('us-states', buildUsDataset());

  const projections = { world: worldProj, pacific: pacificProj };
  console.log('\nRegional viewBoxes (app/core/map_tools.py):');
  for (const region of REGIONS) {
    const framed = frameRegion(region, countries, datasets[region.dataset], projections[region.dataset]);
    console.log(
      `  ${framed.key.padEnd(16)} ${framed.dataset.padEnd(8)} ${String(framed.count).padStart(3)} ` +
        `view_box="${framed.viewBox}"  dot_radius≈${framed.dotRadius}`,
    );
  }
}

main();
