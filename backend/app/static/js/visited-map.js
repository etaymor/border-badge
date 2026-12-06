/*
 * Interactive visited map for /tools/{slug}.
 *
 * The page is fully server-rendered (map, checklist, stats at zero); this
 * script adds the interaction. Constraints it must honor:
 *
 *   1. Strict CSP: no inline handlers or styles. State is shown with classes
 *      and attributes only, and dynamic text lands via textContent.
 *   2. One status per place: statuses[code] is 'visited', 'want' or absent,
 *      so a place can never be both.
 *   3. Every country map shares one localStorage key, so the stored statuses
 *      include codes this page does not draw. They are kept untouched.
 *   4. The URL hash (#v=US,FR&w=JP&m=un195) mirrors this page's places and the
 *      chosen count, so a copied link reopens the exact map.
 *   5. The PNG export cannot use the page stylesheet: the cloned SVG is drawn
 *      through an <img>, so each shape's computed colors are written onto the
 *      clone as presentation attributes first. data: URLs are allowed by
 *      img-src; blob: is not.
 */
(function () {
  'use strict';

  var configEl = document.getElementById('map-tool-config');
  var root = document.querySelector('[data-map-tool]');
  if (!configEl || !root) return;

  var config;
  try {
    config = JSON.parse(configEl.textContent);
  } catch (err) {
    console.error('[visited-map] could not parse config', err);
    return;
  }

  var svg = root.querySelector('.visited-map-svg');
  var destinations = config.destinations;
  var pageCodes = Object.keys(destinations);
  var modesById = {};
  config.modes.forEach(function (mode) {
    modesById[mode.id] = { id: mode.id, label: mode.label, description: mode.description, codes: new Set(mode.codes) };
  });

  var STATUS_LABELS = { visited: 'visited', want: 'want to go' };
  var EXPORT_WIDTH = 1600;
  var EXPORT_HEIGHT = 1040;
  var COLORS = { navy: '#172a3a', cream: '#fdf6ed', gold: '#ffc636', gray: '#666d7a' };

  var statuses = {};
  var mode = modesById[config.defaultModeId];
  var clickMode = 'visited';
  var filter = 'all';
  var query = '';
  var hasMarked = false;

  var shapesByCode = {};
  svg.querySelectorAll('[data-code]').forEach(function (el) {
    shapesByCode[el.getAttribute('data-code')] = el;
  });
  var labelsByCode = {};
  svg.querySelectorAll('[data-label-for]').forEach(function (el) {
    labelsByCode[el.getAttribute('data-label-for')] = el;
  });
  var rows = Array.prototype.slice.call(root.querySelectorAll('.checklist-row'));
  var groups = Array.prototype.slice.call(root.querySelectorAll('.checklist-group'));
  var readout = root.querySelector('[data-readout]');
  var readoutDefault = readout ? readout.textContent : '';
  var statusEl = root.querySelector('[data-status]');
  var modeNote = root.querySelector('[data-mode-note]');
  var emptyNote = root.querySelector('[data-checklist-empty]');

  // ---------------------------------------------------------------------------
  // Persistence
  // ---------------------------------------------------------------------------

  function readStorage() {
    var stored = {};
    try {
      var parsed = JSON.parse(window.localStorage.getItem(config.storageKey) || '{}');
      (parsed.v || []).forEach(function (code) { stored[code] = 'visited'; });
      (parsed.w || []).forEach(function (code) { stored[code] = 'want'; });
    } catch (err) {
      console.warn('[visited-map] ignoring unreadable saved map', err);
    }
    return stored;
  }

  function writeStorage() {
    var payload = { v: [], w: [] };
    Object.keys(statuses).forEach(function (code) {
      payload[statuses[code] === 'visited' ? 'v' : 'w'].push(code);
    });
    try {
      window.localStorage.setItem(config.storageKey, JSON.stringify(payload));
    } catch (err) {
      console.warn('[visited-map] could not save map', err);
    }
  }

  function codesWith(status) {
    return pageCodes.filter(function (code) { return statuses[code] === status; }).sort();
  }

  function hashString() {
    var parts = [];
    var visited = codesWith('visited');
    var want = codesWith('want');
    if (visited.length) parts.push('v=' + visited.join(','));
    if (want.length) parts.push('w=' + want.join(','));
    if (mode.id !== config.defaultModeId) parts.push('m=' + mode.id);
    return parts.length ? '#' + parts.join('&') : '';
  }

  function writeHash() {
    var url = window.location.pathname + window.location.search + hashString();
    window.history.replaceState(null, '', url);
  }

  /** Apply a shared #v=..&w=..&m=.. hash. Returns true when it carried places. */
  function applyHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return false;
    var params = {};
    hash.split('&').forEach(function (pair) {
      var index = pair.indexOf('=');
      if (index > 0) params[pair.slice(0, index)] = decodeURIComponent(pair.slice(index + 1));
    });
    if (params.m && modesById[params.m]) mode = modesById[params.m];
    if (params.v === undefined && params.w === undefined) return false;

    pageCodes.forEach(function (code) { delete statuses[code]; });
    [['v', 'visited'], ['w', 'want']].forEach(function (entry) {
      (params[entry[0]] || '').split(',').forEach(function (code) {
        code = code.trim().toUpperCase();
        if (destinations[code]) statuses[code] = entry[1];
      });
    });
    return true;
  }

  function sameAsStored(stored) {
    return pageCodes.every(function (code) { return stored[code] === statuses[code]; });
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------

  function placeLabel(code) {
    var status = statuses[code];
    return destinations[code].name + ': ' + (status ? STATUS_LABELS[status] : 'not yet');
  }

  function formatPercent(part, whole) {
    if (!whole) return '0%';
    var value = (part / whole) * 100;
    return (value > 0 && value < 10 ? value.toFixed(1) : Math.round(value)) + '%';
  }

  function travelerPercentile(count) {
    for (var i = 0; i < config.percentileBands.length; i += 1) {
      if (count >= config.percentileBands[i][0]) return config.percentileBands[i][1];
    }
    return config.percentileBands[config.percentileBands.length - 1][1];
  }

  function setStat(name, text) {
    var el = root.querySelector('[data-stat="' + name + '"]');
    if (el) el.textContent = text;
  }

  function renderShapes() {
    pageCodes.forEach(function (code) {
      var el = shapesByCode[code];
      if (!el) return;
      var status = statuses[code];
      var active = mode.codes.has(code);
      el.classList.toggle('is-visited', status === 'visited');
      el.classList.toggle('is-want', status === 'want');
      el.classList.toggle('is-inactive', !active);
      el.setAttribute('tabindex', active ? '0' : '-1');
      el.setAttribute('aria-pressed', status === clickMode ? 'true' : 'false');
      el.setAttribute('aria-label', placeLabel(code));
      if (active) el.removeAttribute('aria-disabled');
      else el.setAttribute('aria-disabled', 'true');
      if (labelsByCode[code]) labelsByCode[code].classList.toggle('is-inactive', !active);
    });
  }

  function rowMatches(code) {
    if (!mode.codes.has(code)) return false;
    var status = statuses[code];
    if (filter === 'visited' && status !== 'visited') return false;
    if (filter === 'want' && status !== 'want') return false;
    if (filter === 'none' && status) return false;
    return true;
  }

  function normalize(text) {
    return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function renderChecklist() {
    var anyVisible = false;
    rows.forEach(function (row) {
      var code = row.getAttribute('data-code');
      var status = statuses[code];
      var visible = rowMatches(code) && (!query || normalize(row.getAttribute('data-search')).indexOf(query) !== -1);
      row.classList.toggle('is-hidden', !visible);
      row.classList.toggle('is-visited', status === 'visited');
      row.classList.toggle('is-want', status === 'want');
      row.querySelectorAll('.checklist-toggle').forEach(function (button) {
        button.setAttribute('aria-pressed', button.getAttribute('data-status') === status ? 'true' : 'false');
      });
      anyVisible = anyVisible || visible;
    });

    groups.forEach(function (group) {
      var groupRows = group.querySelectorAll('.checklist-row');
      var total = 0;
      var visited = 0;
      var visible = false;
      groupRows.forEach(function (row) {
        var code = row.getAttribute('data-code');
        if (mode.codes.has(code)) {
          total += 1;
          if (statuses[code] === 'visited') visited += 1;
        }
        visible = visible || !row.classList.contains('is-hidden');
      });
      group.classList.toggle('is-hidden', !visible);
      group.querySelector('[data-group-count]').textContent = visited + ' / ' + total;
    });

    if (emptyNote) emptyNote.classList.toggle('is-hidden', anyVisible);
  }

  function renderStats() {
    var active = pageCodes.filter(function (code) { return mode.codes.has(code); });
    var visited = active.filter(function (code) { return statuses[code] === 'visited'; });
    var want = active.filter(function (code) { return statuses[code] === 'want'; });

    setStat('visited', visited.length + ' / ' + active.length);
    setStat('percent', formatPercent(visited.length, active.length));
    setStat('want', String(want.length));

    if (config.stats === 'us_states') {
      var regions = new Set();
      visited.forEach(function (code) {
        var group = destinations[code].group;
        if (config.usRegionGroups.indexOf(group) !== -1) regions.add(group);
      });
      setStat('regions', regions.size + ' / ' + config.usRegionGroups.length);
      return;
    }

    // Rank follows the whole shared list, so a regional page still ranks the
    // traveler on every country they have marked anywhere.
    var everywhere = Object.keys(statuses).filter(function (code) { return statuses[code] === 'visited'; });
    setStat('rank', everywhere.length ? 'Top ' + travelerPercentile(everywhere.length) + '%' : '\u2013');

    var rarest = null;
    visited.forEach(function (code) {
      var place = destinations[code];
      if (!rarest || place.rarity > rarest.rarity || (place.rarity === rarest.rarity && place.name < rarest.name)) {
        rarest = place;
      }
    });
    setStat('rarest', rarest ? rarest.name : '\u2013');
  }

  function renderControls() {
    root.querySelectorAll('[data-mode]').forEach(function (button) {
      var on = button.getAttribute('data-mode') === mode.id;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    root.querySelectorAll('[data-click-mode]').forEach(function (button) {
      var on = button.getAttribute('data-click-mode') === clickMode;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    root.querySelectorAll('[data-filter]').forEach(function (button) {
      var on = button.getAttribute('data-filter') === filter;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    svg.classList.toggle('is-want-mode', clickMode === 'want');
    if (modeNote) modeNote.textContent = mode.description;
  }

  function render() {
    renderShapes();
    renderChecklist();
    renderStats();
    renderControls();
  }

  function announce(message) {
    if (statusEl) statusEl.textContent = message;
  }

  function track(event, params) {
    if (typeof window.gtag !== 'function') return;
    var payload = { tool: config.slug };
    Object.keys(params || {}).forEach(function (key) { payload[key] = params[key]; });
    window.gtag('event', event, payload);
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  function commit() {
    writeStorage();
    writeHash();
    render();
    announce('');
  }

  function toggle(code, status) {
    if (!destinations[code] || !mode.codes.has(code)) return;
    if (statuses[code] === status) delete statuses[code];
    else statuses[code] = status;
    if (!hasMarked) {
      hasMarked = true;
      track('map_tool_first_mark');
    }
    commit();
    showReadout(code);
  }

  function showReadout(code) {
    if (readout) readout.textContent = code ? placeLabel(code) : readoutDefault;
  }

  function setMode(id) {
    if (!modesById[id] || mode.id === id) return;
    mode = modesById[id];
    writeHash();
    render();
    track('map_tool_mode', { mode: id });
  }

  function reset() {
    var marked = pageCodes.filter(function (code) { return statuses[code]; });
    if (!marked.length) return;
    if (!window.confirm('Clear all ' + marked.length + ' marked places on this map?')) return;
    marked.forEach(function (code) { delete statuses[code]; });
    commit();
    announce('Map cleared.');
    track('map_tool_reset');
  }

  function copyLink() {
    var url = window.location.origin + window.location.pathname + hashString();
    var done = function () { announce('Link copied. Anyone with it can see this map.'); };
    var fallback = function () { announce('Copy this link: ' + url); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, fallback);
    } else {
      fallback();
    }
    track('map_tool_copy_link');
  }

  // ---------------------------------------------------------------------------
  // PNG export
  // ---------------------------------------------------------------------------

  var EXPORTED_PROPERTIES = [
    'fill', 'stroke', 'stroke-width', 'opacity', 'vector-effect', 'paint-order',
    'font-family', 'font-size', 'font-weight',
  ];

  function exportableSvg(width, height) {
    var clone = svg.cloneNode(true);
    var live = svg.querySelectorAll('rect, path, circle, text');
    var copies = clone.querySelectorAll('rect, path, circle, text');
    for (var i = 0; i < live.length; i += 1) {
      var computed = window.getComputedStyle(live[i]);
      if (computed.display === 'none') {
        copies[i].parentNode.removeChild(copies[i]);
        continue;
      }
      EXPORTED_PROPERTIES.forEach(function (property) {
        var value = computed.getPropertyValue(property);
        if (value) copies[i].setAttribute(property, value);
      });
      copies[i].removeAttribute('class');
    }
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(width));
    clone.setAttribute('height', String(height));
    clone.removeAttribute('class');
    return new XMLSerializer().serializeToString(clone);
  }

  function drawExport(image, mapBox) {
    var canvas = document.createElement('canvas');
    canvas.width = EXPORT_WIDTH;
    canvas.height = EXPORT_HEIGHT;
    var ctx = canvas.getContext('2d');

    ctx.fillStyle = COLORS.cream;
    ctx.fillRect(0, 0, EXPORT_WIDTH, EXPORT_HEIGHT);

    ctx.fillStyle = COLORS.navy;
    ctx.fillRect(0, 0, EXPORT_WIDTH, 170);
    ctx.fillStyle = COLORS.cream;
    ctx.font = '700 54px "Playfair Display", Georgia, serif';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(config.title, 60, 88);

    var visitedText = root.querySelector('[data-stat="visited"]').textContent;
    var percentText = root.querySelector('[data-stat="percent"]').textContent;
    var wantText = root.querySelector('[data-stat="want"]').textContent;
    ctx.fillStyle = COLORS.gold;
    ctx.font = '600 30px "Open Sans", Arial, sans-serif';
    ctx.fillText(
      visitedText + ' visited  \u00b7  ' + percentText + '  \u00b7  ' + wantText + ' want to go  \u00b7  ' + mode.label,
      60,
      138
    );

    ctx.drawImage(image, mapBox.x, mapBox.y, mapBox.width, mapBox.height);

    var legendY = EXPORT_HEIGHT - 42;
    [['Visited', getSwatch('visited')], ['Want to go', getSwatch('want')]].reduce(function (x, entry) {
      ctx.fillStyle = entry[1];
      ctx.beginPath();
      ctx.arc(x + 11, legendY - 9, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = COLORS.navy;
      ctx.font = '600 24px "Open Sans", Arial, sans-serif';
      ctx.fillText(entry[0], x + 30, legendY);
      return x + 60 + ctx.measureText(entry[0]).width;
    }, 60);

    ctx.fillStyle = COLORS.gray;
    ctx.font = '600 24px "Open Sans", Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('atlasi.app', EXPORT_WIDTH - 60, legendY);
    return canvas;
  }

  function getSwatch(status) {
    var swatch = root.querySelector('.legend-swatch--' + status);
    return swatch ? window.getComputedStyle(swatch).backgroundColor : COLORS.navy;
  }

  function downloadPng() {
    var view = svg.viewBox.baseVal;
    var maxWidth = EXPORT_WIDTH - 120;
    var maxHeight = EXPORT_HEIGHT - 170 - 30 - 90;
    var scale = Math.min(maxWidth / view.width, maxHeight / view.height);
    var mapBox = {
      width: Math.round(view.width * scale),
      height: Math.round(view.height * scale),
    };
    mapBox.x = Math.round((EXPORT_WIDTH - mapBox.width) / 2);
    mapBox.y = 170 + 30 + Math.round((maxHeight - mapBox.height) / 2);

    var image = new Image();
    image.onload = function () {
      var ready = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
      ready.then(function () {
        drawExport(image, mapBox).toBlob(function (blob) {
          if (!blob) {
            announce('Sorry, this browser could not create the image.');
            return;
          }
          var link = document.createElement('a');
          link.href = URL.createObjectURL(blob);
          link.download = 'atlasi-' + config.slug + '.png';
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
          announce('Map downloaded.');
        }, 'image/png');
      });
    };
    image.onerror = function () {
      announce('Sorry, this browser could not create the image.');
    };
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(exportableSvg(mapBox.width, mapBox.height));
    track('map_tool_download', { visited_count: codesWith('visited').length });
  }

  // ---------------------------------------------------------------------------
  // Wiring
  // ---------------------------------------------------------------------------

  function shapeCode(target) {
    var el = target && target.closest ? target.closest('[data-code]') : null;
    return el && svg.contains(el) ? el.getAttribute('data-code') : null;
  }

  svg.addEventListener('click', function (event) {
    var code = shapeCode(event.target);
    if (code) toggle(code, clickMode);
  });
  svg.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    var code = shapeCode(event.target);
    if (!code) return;
    event.preventDefault();
    toggle(code, clickMode);
  });
  ['mouseover', 'focusin'].forEach(function (type) {
    svg.addEventListener(type, function (event) {
      var code = shapeCode(event.target);
      if (code && mode.codes.has(code)) showReadout(code);
    });
  });
  ['mouseleave', 'focusout'].forEach(function (type) {
    svg.addEventListener(type, function () { showReadout(null); });
  });

  root.addEventListener('click', function (event) {
    var button = event.target.closest('button');
    if (!button || !root.contains(button)) return;
    if (button.hasAttribute('data-mode')) setMode(button.getAttribute('data-mode'));
    else if (button.hasAttribute('data-click-mode')) {
      clickMode = button.getAttribute('data-click-mode');
      render();
    } else if (button.hasAttribute('data-filter')) {
      filter = button.getAttribute('data-filter');
      render();
    } else if (button.classList.contains('checklist-toggle')) {
      toggle(button.getAttribute('data-code'), button.getAttribute('data-status'));
    } else if (button.getAttribute('data-action') === 'download') downloadPng();
    else if (button.getAttribute('data-action') === 'copy') copyLink();
    else if (button.getAttribute('data-action') === 'reset') reset();
  });

  var search = root.querySelector('[data-checklist-search]');
  if (search) {
    search.addEventListener('input', function () {
      query = normalize(search.value.trim());
      renderChecklist();
    });
  }

  window.addEventListener('hashchange', function () {
    if (applyHash()) render();
  });

  var stored = readStorage();
  statuses = Object.assign({}, stored);
  if (applyHash() && !sameAsStored(stored)) {
    announce('Showing a shared map. Editing it saves it as your map in this browser.');
  }
  render();
})();
