/* Data-layer provider registry.
   A provider describes ONE dataset: what it supplies, attribution, cadence, limits, and how to fetch it.
   Nothing here fabricates data: if a fetch fails or returns nothing, the layer shows error/empty, never sample data.
   To add a source: push another object onto NS.Providers (see the fields below). */
(function () {
  const MIN = 60000;
  async function fetchJSON(url, ms) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms || 25000);
    try {
      const r = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/geo+json, application/json' } });
      if (!r.ok) throw new Error('HTTP ' + r.status + ' from ' + new URL(url).host);
      return await r.json();
    } catch (e) {
      throw new Error(e.name === 'AbortError' ? 'Timed out contacting ' + new URL(url).host : (e.message || 'Network error'));
    } finally { clearTimeout(t); }
  }
  const FC = f => ({ type: 'FeatureCollection', features: f });
  const nwsAlert = (id, name, event, color) => ({
    id, group: 'Severe weather', name, mode: 'geojson', style: { color, kind: 'poly' },
    supplies: event + ' polygons currently active in the U.S.',
    attribution: 'NOAA / National Weather Service (api.weather.gov)',
    updateFreq: 'Continuous; refresh manually', staleAfter: 10 * MIN,
    limitations: 'Only alerts with a polygon are drawn (some alerts are zone-based and have no polygon). Snapshot is frozen when fetched; press Refresh to update.',
    async fetch() {
      const d = await fetchJSON('https://api.weather.gov/alerts/active?status=actual&event=' + encodeURIComponent(event));
      return FC((d.features || []).filter(f => f.geometry).map(f => ({ type: 'Feature', geometry: f.geometry,
        properties: { headline: f.properties.headline, areaDesc: f.properties.areaDesc, event: f.properties.event, expires: f.properties.expires, sent: f.properties.sent } })));
    }
  });

  /* ---------- NWS alert explorer ----------
     Loads every active NWS alert, lets the UI filter by event / state / severity, and turns a selection into GeoJSON.
     Many alerts (watches, advisories, winter/heat/marine products) carry no polygon, only a list of NWS zones, so the
     zone shapes are fetched from api.weather.gov and drawn instead. Nothing is invented: zones that fail to load are reported. */
  const STATES = new Set('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR VI GU AS MP'.split(' '));
  const MAX_ZONES = 700;
  const ugcState = u => (STATES.has(u.slice(0, 2)) && (u[2] === 'Z' || u[2] === 'C')) ? u.slice(0, 2) : 'Marine/other';
  const eventColor = ev => /Tornado (Warning|Emergency)|Extreme Wind|Hurricane Warning|Flash Flood Emergency/.test(ev) ? '#F2453D'
    : /Warning$/.test(ev) ? '#F2453D' : /Watch$/.test(ev) ? '#F2B53D' : /Advisory$/.test(ev) ? '#4C9BFF' : /Statement$|Outlook$/.test(ev) ? '#3FB6C9' : '#9AA7B8';
  /* Official NWS hazard-map colors (weather.gov "Hazard Map" color table), used by the "NWS official" color scheme. */
  const NWS_COLORS = {
    'Tornado Warning': '#FF0000', 'Tornado Watch': '#FFFF00', 'Extreme Wind Warning': '#FF8C00', 'Severe Thunderstorm Warning': '#FFA500', 'Severe Thunderstorm Watch': '#DB7093', 'Special Weather Statement': '#FFE4B5',
    'Flash Flood Warning': '#8B0000', 'Flash Flood Emergency': '#8B0000', 'Flash Flood Watch': '#2E8B57', 'Flood Warning': '#00FF00', 'Flood Watch': '#2E8B57', 'Flood Advisory': '#00FF7F', 'Flood Statement': '#00FF00', 'Hydrologic Outlook': '#90EE90',
    'Coastal Flood Warning': '#228B22', 'Coastal Flood Watch': '#66CDAA', 'Coastal Flood Advisory': '#7CFC00', 'Coastal Flood Statement': '#6B8E23', 'Lakeshore Flood Warning': '#228B22', 'Lakeshore Flood Advisory': '#7CFC00',
    'Winter Storm Warning': '#FF69B4', 'Winter Storm Watch': '#4682B4', 'Winter Weather Advisory': '#7B68EE', 'Blizzard Warning': '#FF4500', 'Ice Storm Warning': '#8B008B', 'Snow Squall Warning': '#C71585',
    'Lake Effect Snow Warning': '#008B8B', 'Lake Effect Snow Watch': '#87CEFA', 'Lake Effect Snow Advisory': '#48D1CC', 'Freezing Fog Advisory': '#008080', 'Freezing Spray Advisory': '#00BFFF', 'Heavy Freezing Spray Warning': '#00BFFF',
    'Extreme Cold Warning': '#0000FF', 'Extreme Cold Watch': '#5F9EA0', 'Cold Weather Advisory': '#AFEEEE', 'Wind Chill Warning': '#B0C4DE', 'Wind Chill Watch': '#5F9EA0', 'Wind Chill Advisory': '#AFEEEE',
    'Freeze Warning': '#483D8B', 'Freeze Watch': '#00FFFF', 'Frost Advisory': '#6495ED', 'Hard Freeze Warning': '#9400D3', 'Hard Freeze Watch': '#4169E1',
    'Extreme Heat Warning': '#C71585', 'Extreme Heat Watch': '#800000', 'Excessive Heat Warning': '#C71585', 'Excessive Heat Watch': '#800000', 'Heat Advisory': '#FF7F50',
    'High Wind Warning': '#DAA520', 'High Wind Watch': '#B8860B', 'Wind Advisory': '#D2B48C', 'Lake Wind Advisory': '#D2B48C', 'Brisk Wind Advisory': '#D8BFD8',
    'Red Flag Warning': '#FF1493', 'Fire Weather Watch': '#FFDEAD', 'Fire Warning': '#A0522D', 'Dense Fog Advisory': '#708090', 'Dense Smoke Advisory': '#F0E68C', 'Air Quality Alert': '#808080', 'Air Stagnation Advisory': '#808080',
    'Dust Storm Warning': '#FFE4C4', 'Blowing Dust Advisory': '#BDB76B', 'Blowing Dust Warning': '#FFE4C4', 'Ashfall Advisory': '#696969', 'Avalanche Warning': '#1E90FF', 'Avalanche Watch': '#F4A460',
    'Hurricane Warning': '#DC143C', 'Hurricane Watch': '#FF00FF', 'Tropical Storm Warning': '#B22222', 'Tropical Storm Watch': '#F08080', 'Storm Surge Warning': '#B524F7', 'Storm Surge Watch': '#DB7FF7',
    'Hurricane Force Wind Warning': '#CD5C5C', 'Storm Warning': '#9400D3', 'Gale Warning': '#DDA0DD', 'Small Craft Advisory': '#D8BFD8', 'Special Marine Warning': '#FFA500', 'Hazardous Seas Warning': '#D8BFD8',
    'High Surf Warning': '#228B22', 'High Surf Advisory': '#BA55D3', 'Rip Current Statement': '#40E0D0', 'Beach Hazards Statement': '#40E0D0', 'Tsunami Warning': '#FD6347', 'Tsunami Advisory': '#D2691E', 'Tsunami Watch': '#FF00FF',
    'Low Water Advisory': '#A52A2A', 'Civil Emergency Message': '#FFB6C1', 'Evacuation Immediate': '#7FFF00', 'Shelter In Place Warning': '#FA8072', 'Hazardous Weather Outlook': '#EEE8AA'
  };
  const officialColor = ev => NWS_COLORS[ev] || eventColor(ev);
  const alertRank = ev => /Emergency$/.test(ev) ? 5 : /Warning$/.test(ev) ? 4 : /Watch$/.test(ev) ? 3 : /Advisory$/.test(ev) ? 2 : /Statement$|Outlook$/.test(ev) ? 1 : 0;
  // NWS zone shapes are sometimes a GeometryCollection (coastal counties: land polygons + bits of shoreline); keep their
  // polygons as one (Multi)Polygon so every map, bounds and export sees an ordinary shape. Nothing drawable left = null.
  const polysOf = g => !g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : g.type === 'GeometryCollection' ? (g.geometries || []).flatMap(polysOf) : [];
  const flatGeom = g => { if (!g || g.type !== 'GeometryCollection') return g; const p = polysOf(g).filter(x => Array.isArray(x) && x.length); return !p.length ? null : p.length === 1 ? { type: 'Polygon', coordinates: p[0] } : { type: 'MultiPolygon', coordinates: p }; };
  const roundGeom = g => { g = flatGeom(g); const r = c => typeof c[0] === 'number' ? [+c[0].toFixed(4), +c[1].toFixed(4)] : c.map(r); return g && g.coordinates ? { type: g.type, coordinates: r(g.coordinates) } : g; };
  const zoneCache = new Map();
  const NWS = NS.NWS = {
    MAX_ZONES, eventColor, officialColor, NWS_COLORS, colorFor: (ev, scheme) => scheme === 'official' ? officialColor(ev) : eventColor(ev), loaded: null,
    async loadActive() {
      const d = await fetchJSON('https://api.weather.gov/alerts/active?status=actual&message_type=alert,update', 60000);
      const list = (d.features || []).map(f => {
        const p = f.properties || {}, ugc = (p.geocode && p.geocode.UGC) || [];
        return { id: f.id || p.id, event: p.event, severity: p.severity || 'Unknown', headline: p.headline, areaDesc: p.areaDesc, sent: p.sent, expires: p.expires, sender: p.senderName,
          description: p.description || '', instruction: p.instruction || '', onset: p.onset, ends: p.ends,
          geometry: f.geometry || null, zones: p.affectedZones || [], states: Array.from(new Set(ugc.map(ugcState))) };
      }).filter(a => a.event);
      return (NWS.loaded = { fetchedAt: Date.now(), alerts: list });
    },
    filter(list, f) {
      f = f || {};
      return list.filter(a => (!f.events || !f.events.length || f.events.includes(a.event)) && (!f.states || !f.states.length || a.states.some(s => f.states.includes(s)))
        && (!f.severities || !f.severities.length || f.severities.includes(a.severity)));
    },
    // Zone URLs that would have to be fetched for polygon-less alerts under filter f (states restrict zones, not just alerts).
    zoneUrls(alerts, f) {
      const out = new Set();
      alerts.forEach(a => { if (!a.geometry) a.zones.forEach(u => { if (!f.states || !f.states.length || f.states.includes(ugcState(u.split('/').pop()))) out.add(u); }); });
      return Array.from(out);
    },
    async build(alerts, f, color, onProgress) {
      f = f || {}; const feats = [], notes = [], byZone = new Map();
      const props = (a, extra) => Object.assign({ event: a.event, headline: a.headline, areaDesc: a.areaDesc, severity: a.severity, expires: a.expires, sent: a.sent, sender: a.sender, color: color || NWS.colorFor(a.event, f.scheme) }, extra);
      alerts.forEach(a => {
        if (a.geometry) { const g = roundGeom(a.geometry); if (g) feats.push({ type: 'Feature', geometry: g, properties: props(a) }); return; }
        a.zones.forEach(u => {
          if (f.states && f.states.length && !f.states.includes(ugcState(u.split('/').pop()))) return;
          const l = byZone.get(u) || byZone.set(u, new Map()).get(u); if (!l.has(a.event)) l.set(a.event, a);
        });
      });
      let urls = Array.from(byZone.keys());
      const max = f.maxZones || MAX_ZONES;
      if (urls.length > max) {
        if (!f.partial) throw new Error(urls.length + ' alert areas are too many to draw (limit ' + max + '). Narrow the selection with a state filter.');
        // Keep the most important alerts' zones (emergencies/warnings before watches/advisories), say how many were left out.
        const top = u => Math.max(...Array.from(byZone.get(u).keys()).map(alertRank));
        urls = urls.map((u, i) => [u, top(u), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).slice(0, max).map(x => x[0]);
        notes.push((byZone.size - max) + ' lower-priority alert areas not drawn (limit ' + max + ').');
      }
      let done = 0, failed = 0, next = 0;
      const worker = async () => {
        while (next < urls.length) {
          const u = urls[next++];
          try {
            if (!zoneCache.has(u)) { const z = await fetchJSON(u, 20000); zoneCache.set(u, z && z.geometry ? roundGeom(z.geometry) : null); }
            const g = zoneCache.get(u); if (!g) failed++; else byZone.get(u).forEach(a => feats.push({ type: 'Feature', geometry: g, properties: props(a, { zone: u.split('/').pop() }) }));
          } catch (e) { failed++; }
          onProgress && onProgress(++done, urls.length);
        }
      };
      await Promise.all(Array.from({ length: 8 }, worker));
      if (failed) notes.push(failed + ' of ' + urls.length + ' alert zone shapes could not be loaded and are missing from the map.');
      if (urls.length && failed === urls.length && !feats.length) throw new Error('Could not load alert zone shapes from api.weather.gov.');
      feats.sort((a, b) => alertRank(a.properties.event) - alertRank(b.properties.event));   // warnings drawn on top of watches and advisories
      const fc = FC(feats); fc.notes = notes; return fc;
    }
  };

  const NHC = 'https://mapservices.weather.noaa.gov/tropical/rest/services/tropical/NHC_tropical_weather/MapServer';
  async function nhcFetch() {
    const meta = await fetchJSON(NHC + '?f=json');
    const want = { 'Forecast Points': 'forecastPoint', 'Forecast Track': 'forecastTrack', 'Forecast Cone': 'cone', 'Past Points': 'pastPoint', 'Past Track': 'pastTrack' };
    const byName = {}; (meta.layers || []).forEach(l => { byName[l.name] = l.id; });
    const slots = []; ['AT', 'EP', 'CP'].forEach(b => { for (let i = 1; i <= 5; i++) slots.push(b + i); });
    const q = async (slot, label) => {
      const id = byName[slot + ' ' + label]; if (id == null) return [];
      const d = await fetchJSON(NHC + '/' + id + '/query?where=1%3D1&outFields=*&outSR=4326&f=geojson');
      return (d.features || []).map(f => { f.properties = Object.assign({}, f.properties, { slot, nhcKind: want[label] }); return f; });
    };
    const all = [];
    for (let i = 0; i < slots.length; i += 5) {
      const pts = await Promise.all(slots.slice(i, i + 5).map(s => q(s, 'Forecast Points')));
      const active = slots.slice(i, i + 5).filter((s, k) => pts[k].length);
      pts.forEach(p => all.push(...p));
      for (const s of active) for (const lab of ['Forecast Track', 'Forecast Cone', 'Past Track', 'Past Points']) all.push(...await q(s, lab));
    }
    return FC(all);
  }

  /* ---------- WPC forecast polygons (rainfall, excessive rainfall, snowfall) ----------
     Real NWS/WPC product polygons, drawn as issued: nothing is interpolated or invented here.
     Colors are assigned from each polygon's own value (QPF inches / outlook probability class). */
  const WPC = 'https://mapservices.weather.noaa.gov/vector/rest/services';
  const QPF_COLORS = [[0.01, '#9ADBF2'], [0.1, '#4FC3E8'], [0.25, '#3FBF7F'], [0.5, '#6FD04A'], [0.75, '#B5E04A'], [1, '#F2E84A'], [1.25, '#F7C63D'], [1.5, '#F59A3A'], [1.75, '#F2703A'],
    [2, '#E8453D'], [2.5, '#D6283F'], [3, '#C2185B'], [4, '#A8179F'], [5, '#8A2BE2'], [7, '#6A3FD0'], [10, '#F0F0FF']];   // light blue → green → yellow → red → magenta → violet
  NS.QPF_COLORS = QPF_COLORS;
  const qpfColor = q => { let c = QPF_COLORS[0][1]; QPF_COLORS.forEach(([t, k]) => { if (q >= t) c = k; }); return c; };
  const SNOW_COLORS = { 1: '#4C9BFF', 2: '#B04CE0', 3: '#F2453D' };   // WPC outlook classes: Slight / Moderate / High
  async function wpcQuery(service, layer, fields) {
    const d = await fetchJSON(WPC + '/' + service + '/MapServer/' + layer + '/query?where=1%3D1&outFields=' + fields + '&outSR=4326&maxAllowableOffset=0.01&geometryPrecision=3&f=geojson', 45000);
    return d.features || [];
  }
  const wpcQpf = (id, name, layer, span) => ({
    id, group: 'Forecast', name, mode: 'geojson', style: { color: '#4C9BFF', kind: 'poly', perFeatureColor: true, solid: true }, smoothable: true,
    /* Smoothed: a stepped color bar instead of one legend row per band. */
    stepbar: (data, cfg) => { if (!cfg || !cfg.smooth) return null; const q = ((data && data.features) || []).map(f => f.properties || {}).find(x => x.valid_time) || {}, t = v => { const d = new Date(isNaN(+v) ? v : +v); return isNaN(d) ? String(v).toUpperCase() : d.toLocaleString('en-US', { weekday: 'short', hour: 'numeric' }).toUpperCase(); };   // WPC's own wording when it is not a plain date
      return { title: 'WPC ' + span.toUpperCase() + ' RAIN (IN)', sub: q.valid_time ? 'VALID ' + t(q.valid_time) + (q.issue_time ? ' · ISSUED ' + t(q.issue_time) : '') : 'WPC QUANTITATIVE PRECIPITATION FORECAST', steps: QPF_COLORS }; },
    supplies: 'WPC quantitative precipitation forecast (' + span + '), as contoured polygons (option: Smooth blends the bands into a continuous field); color follows the forecast inches of each polygon.',
    attribution: 'NOAA / NWS Weather Prediction Center (QPF)', updateFreq: 'Issued about every 6 hours; refresh manually', staleAfter: 8 * 3600000,
    limitations: 'Forecast, not observed rainfall. Polygons are WPC\'s own contours (lightly simplified for display); the polygon\'s lower bound in inches is its value. Check the valid and issue times on the WPC site before publishing. Snapshot is frozen when fetched; press Refresh to update.',
    async fetch() {
      // Contours are nested: draw lowest amounts first so higher amounts sit on top of them.
      return FC((await wpcQuery('precip/wpc_qpf', layer, 'qpf,units,valid_time,issue_time')).map(f => {
        f.properties = Object.assign({}, f.properties, { color: qpfColor(+f.properties.qpf || 0) }); return f;
      }).sort((a, b) => a.properties.qpf - b.properties.qpf));
    }
  });
  const wpcSnow = (id, name, layer, day) => ({
    id, group: 'Forecast', name, mode: 'geojson', style: { color: '#4C9BFF', kind: 'poly', perFeatureColor: true },
    supplies: 'WPC probability of at least 4 inches of snow, ' + day + ' (Slight 10-39%, Moderate 40-69%, High 70-100%).',
    attribution: 'NOAA / NWS Weather Prediction Center (Winter Weather)', updateFreq: 'Issued about every 6 to 12 hours; refresh manually', staleAfter: 12 * 3600000,
    limitations: 'This is a probability outlook, not a snowfall-amount forecast, and it is often empty outside winter. Check the valid and issue times on the WPC site before publishing. Snapshot is frozen when fetched; press Refresh to update.',
    async fetch() {
      return FC((await wpcQuery('precip/wpc_prob_winter_precip', layer, 'outlook,dn,valid_time,issue_time')).map(f => {
        f.properties = Object.assign({}, f.properties, { color: SNOW_COLORS[Math.round(f.properties.dn)] || '#9AA7B8' }); return f;
      }));
    }
  });

  /* WPC Excessive Rainfall Outlook: probability that rainfall exceeds flash-flood guidance within 25 miles of a point.
     Colors are WPC's own (from the service renderer): Marginal green, Slight yellow, Moderate red, High magenta. */
  const ERO_COLORS = { 1: ['#38A800', '#00734C'], 2: ['#FFFE00', '#E69800'], 3: ['#F50000', '#8A0000'], 4: ['#FF69C5', '#FF00FF'] };
  const wpcEro = (id, name, layer, day) => ({
    id, group: 'Forecast', name, mode: 'geojson', style: { color: '#38A800', kind: 'poly', perFeatureColor: true, solid: true },
    supplies: 'WPC Excessive Rainfall Outlook, ' + day + ': probability of rainfall exceeding flash flood guidance within 25 miles of a point (Marginal 5%+, Slight 15%+, Moderate 40%+, High 70%+).',
    attribution: 'NOAA / NWS Weather Prediction Center (Excessive Rainfall Outlook)', updateFreq: 'Issued several times daily (Days 1-3), daily (Days 4-5); refresh manually', staleAfter: 12 * 3600000,
    limitations: 'Official WPC polygons drawn as issued, with WPC\'s colors. Empty when WPC outlines no risk area for that day. Check the valid and issue times on the WPC site before publishing. Snapshot is frozen when fetched; press Refresh to update.',
    async fetch() {
      // Higher risk sits inside lower risk, so draw low first.
      return FC((await wpcQuery('hazards/wpc_precip_hazards', layer, 'dn,outlook,product,valid_time,issue_time')).filter(f => f.properties && ERO_COLORS[f.properties.dn]).map(f => {
        const c = ERO_COLORS[f.properties.dn]; f.properties = Object.assign({}, f.properties, { color: c[0], fill: c[0], stroke: c[1] }); return f;
      }).sort((a, b) => a.properties.dn - b.properties.dn));
    }
  });

  /* ---------- SPC convective outlooks ----------
     Official Storm Prediction Center polygons, colored with SPC's own fill colors (shipped in each feature).
     Overview = categorical outlook; Likelihood = probability of the hazard; Intensity = conditional intensity (significant-severe) area. */
  const SPC = 'https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/SPC_wx_outlks/MapServer';
  const SPC_KIND = { overview: 'categorical risk categories', likelihood: 'probability of the hazard within 25 miles of a point', intensity: 'conditional intensity (area where significant severe is possible)' };
  const spcOutlook = (id, name, layer, kind, day) => ({
    id, group: 'Convective outlooks', name, mode: 'geojson', style: { color: '#F2B53D', kind: 'poly', perFeatureColor: true, solid: kind !== 'intensity', hatch: kind === 'intensity' },
    supplies: 'SPC ' + day + ' convective outlook: ' + SPC_KIND[kind] + '.',
    attribution: 'NOAA / NWS Storm Prediction Center', updateFreq: 'Issued several times daily; refresh manually', staleAfter: 8 * 3600000,
    limitations: 'Official SPC polygons drawn as issued, with SPC\'s colors. ' + (kind === 'intensity' ? 'Intensity areas only exist when SPC outlines a significant-severe area, so this layer is often empty. ' : 'Empty when SPC issues no outlook for that hazard. ') + 'Check the valid and issue times on the SPC site before publishing. Snapshot is frozen when fetched; press Refresh to update.',
    async fetch() {
      const d = await fetchJSON(SPC + '/' + layer + '/query?where=1%3D1&outFields=dn,label,label2,stroke,fill,valid,issue&outSR=4326&maxAllowableOffset=0.01&geometryPrecision=3&f=geojson', 45000);
      // Higher-risk polygons sit inside lower ones, so draw low first. SPC returns a placeholder row (no label/fill) when a day has no outlook; skip it.
      // Intensity areas (CIG1-3) are hatched like SPC draws them (mapscene installs the 'spc-hatch-*' patterns); their lines are white.
      return FC((d.features || []).filter(f => f.properties && f.properties.fill).map(f => { const cig = kind === 'intensity' && /^CIG([123])$/.exec(f.properties.label || '');
        f.properties = Object.assign({}, f.properties, kind === 'intensity' ? { color: '#FFFFFF', hatch: 'spc-hatch-' + (cig ? cig[1] : '1') } : { color: f.properties.fill }); return f; })
        .sort((a, b) => a.properties.dn - b.properties.dn));
    }
  });

  /* ---------- Week-ahead hazards ----------
     Collects every official outlook polygon that carries a valid date and maps it onto the calendar days it covers:
     SPC convective outlooks (Days 1-3 categorical, Days 4-8 probability), WPC Excessive Rainfall Outlook (Days 1-5),
     WPC probability of 4+ in of snow (Days 1-3), the WPC Day 3-7 Hazards Outlook and the CPC Day 8-14 Hazards Outlook.
     A day that no product reaches is reported as "no outlook", never filled in. */
  const DAY = 86400000;
  const isoDay = ms => new Date(ms).toISOString().slice(0, 10);
  const localToday = () => { const d = new Date(); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
  const spcTime = s => /^\d{12}$/.test(s || '') ? Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12)) : null;
  const wpcTime = s => { const t = s ? Date.parse(String(s).replace(' ', 'T') + 'Z') : NaN; return isNaN(t) ? null : t; };
  // 12Z-to-12Z products belong to the U.S. day they start on (shift back 6 h so a 01Z update still counts as the previous evening).
  const convDay = start => isoDay(start - 6 * 3600000);
  const SPC_CAT = { 2: [0, 'Thunderstorms', 'General thunder', 'THUNDERSTORMS'], 3: [1, 'Severe storms', '1/5 Marginal', '1/5 MARGINAL SEVERE'], 4: [2, 'Severe storms', '2/5 Slight', '2/5 SLIGHT SEVERE'],
    5: [3, 'Severe storms', '3/5 Enhanced', '3/5 ENHANCED SEVERE'], 6: [4, 'Severe storms', '4/5 Moderate', '4/5 MODERATE SEVERE'], 8: [5, 'Severe storms', '5/5 High', '5/5 HIGH SEVERE'] };
  const ERO_TXT = { 1: [1, '1/4 Marginal'], 2: [2, '2/4 Slight'], 3: [4, '3/4 Moderate'], 4: [5, '4/4 High'] };
  const SNOW_TXT = { 1: [1, '10-39% chance of 4+ in', 'SNOW 4"+ 10-39%'], 2: [3, '40-69% chance of 4+ in', 'SNOW 4"+ 40-69%'], 3: [4, '70%+ chance of 4+ in', 'SNOW 4"+ 70%+'] };
  // WPC/CPC hazards colors from the service renderer; "Critical Wildfire Risk" is black there, which vanishes on a dark basemap, so it is drawn orange.
  const CPC_COLORS = { 'Frost/Freeze': '#C500FF', 'Hazardous Heat': '#A80000', 'Excessive Heat': '#A80000', 'Hazardous Cold': '#005CE6', 'High Winds': '#CDAA66', 'Significant Waves': '#FFD37F',
    'Much Above Normal Temperatures': '#FF0000', 'Much Below Normal Temperatures': '#005CE6', 'Flooding Likely': '#DF73FF', 'Flooding Occurring or Imminent': '#9B30D9', 'Flooding Possible': '#E8BEFF',
    'Freezing Rain': '#FF00C5', 'Heavy Ice': '#FF00C5', 'Heavy Precipitation': '#00E6A9', 'Heavy Rain': '#38A800', 'Heavy Snow': '#0084A8', 'Severe Weather': '#E69800',
    'Critical Wildfire Risk': '#FF6A00', 'Severe Drought': '#A0522D', 'Rapid Onset Drought Risk': '#FFD37F' };
  const CPC_LEVEL = { 'Flooding Possible': 1, 'Flooding Likely': 3, 'Flooding Occurring or Imminent': 4, 'Critical Wildfire Risk': 3 };
  const HZ_SOURCES = [
    { id: 'spc', name: 'SPC convective outlooks', short: 'SPC', range: 'Days 1-8', attribution: 'NOAA / NWS Storm Prediction Center',
      layers: [[1, 1], [9, 2], [17, 3], [21, 4], [22, 5], [23, 6], [24, 7], [25, 8]].map(([l, d]) => ({ url: SPC + '/' + l, day: d, fields: 'dn,label,label2,stroke,fill,valid,expire,issue' })),
      norm(p, L) {
        const start = spcTime(p.valid); if (!p.fill || p.dn == null) return null;
        let level, hazard, detail, legend;
        if (L.day <= 3) { const c = SPC_CAT[p.dn]; if (!c) return null; [level, hazard, detail, legend] = c; }
        else { const pct = Math.round(+p.dn) || parseInt(p.label2, 10) || 0; level = pct >= 30 ? 3 : 2; hazard = 'Severe storms'; detail = pct + '% chance'; legend = pct + '% SEVERE'; }
        return { hazard, detail, legend, level, fill: p.fill, stroke: p.stroke || p.fill, start, end: spcTime(p.expire), issued: spcTime(p.issue) };
      } },
    { id: 'ero', name: 'WPC Excessive Rainfall Outlook', short: 'WPC ERO', range: 'Days 1-5', attribution: 'NOAA / NWS Weather Prediction Center',
      layers: [0, 1, 2, 3, 4].map(l => ({ url: WPC + '/hazards/wpc_precip_hazards/MapServer/' + l, day: l + 1, fields: 'dn,outlook,start_time,end_time,issue_time' })),
      norm(p) {
        const c = ERO_TXT[p.dn], k = ERO_COLORS[p.dn]; if (!c) return null;
        return { hazard: 'Flash flooding', detail: c[1], legend: c[1].toUpperCase() + ' FLOOD', level: c[0], fill: k[0], stroke: k[1], start: wpcTime(p.start_time), end: wpcTime(p.end_time), issued: wpcTime(p.issue_time) };
      } },
    { id: 'snow', name: 'WPC snowfall probability', short: 'WPC snow', range: 'Days 1-3', attribution: 'NOAA / NWS Weather Prediction Center',
      layers: [[1, 1], [6, 2], [11, 3]].map(([l, d]) => ({ url: WPC + '/precip/wpc_prob_winter_precip/MapServer/' + l, day: d, fields: 'dn,outlook,start_time,end_time,issue_time' })),
      norm(p) {
        const c = SNOW_TXT[Math.round(p.dn)]; if (!c) return null;
        return { hazard: 'Heavy snow', detail: c[1], legend: c[2], level: c[0], fill: SNOW_COLORS[Math.round(p.dn)], stroke: SNOW_COLORS[Math.round(p.dn)], start: wpcTime(p.start_time), end: wpcTime(p.end_time), issued: wpcTime(p.issue_time) };
      } },
    { id: 'wpc37', name: 'WPC Day 3-7 Hazards Outlook', short: 'WPC 3-7', range: 'Days 3-7', attribution: 'NOAA / NWS Weather Prediction Center', span: true,
      layers: [1, 4, 7].map(l => ({ url: WPC + '/hazards/cpc_weather_hazards/MapServer/' + l, day: 3, last: 7, fields: 'label,start_date,end_date,idp_filedate' })),
      norm: p => cpcNorm(p) },
    { id: 'cpc814', name: 'CPC Day 8-14 Hazards Outlook', short: 'CPC 8-14', range: 'Days 8-14', attribution: 'NOAA / NWS Climate Prediction Center', span: true,
      layers: [3, 6, 8].map(l => ({ url: WPC + '/hazards/cpc_weather_hazards/MapServer/' + l, day: 8, last: 14, fields: 'label,start_date,end_date,idp_filedate' })),
      norm: p => cpcNorm(p) }
  ];
  function cpcNorm(p) {
    if (!p.label || p.start_date == null) return null; const col = CPC_COLORS[p.label] || '#9AA7B8';
    return { hazard: p.label, detail: '', legend: p.label.toUpperCase(), level: CPC_LEVEL[p.label] || 2, fill: col, stroke: col, start: +p.start_date, end: +p.end_date, issued: p.idp_filedate || null };
  }
  // Dates a normalized feature applies to. Hazards Outlook dates are 00Z calendar dates with an exclusive end.
  function hzDates(src, n, L, today) {
    if (src.span) { const out = []; for (let t = n.start; t < (n.end > n.start ? n.end : n.start + 1); t += DAY) out.push(isoDay(t)); return out; }
    return [n.start ? convDay(n.start) : isoDay(today + (L.day - 1) * DAY)];
  }
  const HZ_DRAW = ['cpc814', 'wpc37', 'snow', 'ero', 'spc'];   // broad outlooks underneath, detailed short-range ones on top
  const HZ = NS.Hazards = {
    SOURCES: HZ_SOURCES, loaded: null, today: localToday, isoDay,
    async load(force) {
      if (!force && HZ.loaded && Date.now() - HZ.loaded.fetchedAt < 10 * MIN) return HZ.loaded;
      const today = localToday(), feats = [], sources = [];
      await Promise.all(HZ_SOURCES.map(async src => {
        const r = { id: src.id, name: src.name, short: src.short, range: src.range, attribution: src.attribution, dates: new Set(), count: 0, issued: null, errors: [] };
        await Promise.all(src.layers.map(async L => {
          let list;
          try {
            const d = await fetchJSON(L.url + '/query?where=1%3D1&outFields=' + L.fields + '&outSR=4326&maxAllowableOffset=0.01&geometryPrecision=3&f=geojson', 45000);
            list = d.features || [];
          } catch (e) { r.errors.push(e.message); return; }
          let timed = false;
          list.forEach(f => {
            const n = f.geometry && f.properties && src.norm(f.properties, L); if (!n) return;
            const dates = hzDates(src, n, L, today); if (n.start) timed = true;
            if (n.issued && (!r.issued || n.issued > r.issued)) r.issued = n.issued;
            dates.forEach(x => r.dates.add(x)); r.count++;
            feats.push({ type: 'Feature', geometry: f.geometry, properties: Object.assign(n, { src: src.id, srcName: src.short, day: src.span ? src.range : 'Day ' + L.day, dates, color: n.fill, uid: feats.length + 1 }) });
          });
          // Coverage even when a day's product is empty: the day it is valid for.
          if (!timed && !src.span) r.dates.add(isoDay(today + (L.day - 1) * DAY));
        }));
        // Hazards Outlooks: the whole Day 3-7 / 8-14 window, counted from the product's issue date (they are issued on weekdays only).
        if (src.span && (r.count || !r.errors.length)) { const L = src.layers[0], base = r.issued ? Date.parse(isoDay(r.issued) + 'T00:00:00Z') : today; for (let k = L.day; k <= L.last; k++) r.dates.add(isoDay(base + (k - 1) * DAY)); }
        if (r.errors.length === src.layers.length) r.error = r.errors[0];
        r.dates = [...r.dates].sort(); sources.push(r);
      }));
      sources.sort((a, b) => HZ_SOURCES.findIndex(s => s.id === a.id) - HZ_SOURCES.findIndex(s => s.id === b.id));
      if (sources.every(s => s.error)) throw new Error('No outlook service answered (' + sources[0].error + ').');
      feats.forEach(f => { delete f.properties.start; delete f.properties.end; });
      return (HZ.loaded = { fetchedAt: Date.now(), features: feats, sources });
    },
    /* ISO dates [start, start + n) */
    range(startIso, n) { const t = Date.parse(startIso + 'T00:00:00Z'); return Array.from({ length: n }, (_, i) => isoDay(t + i * DAY)); },
    dayIndex(iso) { return Math.round((Date.parse(iso + 'T00:00:00Z') - localToday()) / DAY) + 1; },
    matches(f, dates, o) {
      o = o || {}; const p = f.properties;
      return (!o.sources || o.sources.includes(p.src)) && (o.thunder || p.level > 0) && p.dates.some(d => dates.includes(d));
    },
    /* GeoJSON for the given days, drawn broad-to-detailed then low-to-high risk. */
    build(dates, o) {
      const L = HZ.loaded; if (!L) throw new Error('Hazard outlooks are not loaded.');
      return FC(L.features.filter(f => HZ.matches(f, dates, o)).sort((a, b) => HZ_DRAW.indexOf(a.properties.src) - HZ_DRAW.indexOf(b.properties.src) || a.properties.level - b.properties.level)
        .map(f => ({ type: 'Feature', geometry: f.geometry, properties: Object.assign({}, f.properties, { dates: f.properties.dates.join(',') }) })));
    },
    /* One day's overview: distinct hazards (highest risk first) and which products reach that day. */
    summary(iso, o) {
      const L = HZ.loaded, seen = new Map();
      L.features.filter(f => HZ.matches(f, [iso], o)).forEach(f => {
        const p = f.properties, k = p.src + '|' + p.hazard + '|' + p.detail;
        if (!seen.has(k)) seen.set(k, { hazard: p.hazard, detail: p.detail, level: p.level, color: p.fill, src: p.src, srcName: p.srcName });
      });
      const items = [...seen.values()].sort((a, b) => b.level - a.level || a.hazard.localeCompare(b.hazard));
      const covered = L.sources.filter(s => !s.error && (!o || !o.sources || o.sources.includes(s.id)) && s.dates.includes(iso)).map(s => s.short);
      return { iso, day: HZ.dayIndex(iso), items, covered };
    }
  };

  /* ---------- More outlook products (WeatherWise-style families; see OUTLOOK_GROUPS below) ----------
     Every polygon is drawn as issued by the agency. Each feature carries its own legend text (lgTitle / lgSub / lgOrder)
     so the on-graphic legend lists exactly what was fetched. */
  const hex = v => /^#[0-9a-f]{6}$/i.test(String(v || '').trim()) ? String(v).trim() : null;
  const rgb = a => '#' + a.slice(0, 3).map(n => n.toString(16).padStart(2, '0')).join('');
  const lg = (f, title, sub, order, fill, stroke) => { f.properties = Object.assign({}, f.properties, { lgTitle: title, lgSub: sub || '', lgOrder: order, color: fill, fill, stroke: stroke || fill }); return f; };
  const outlookLayer = (o) => Object.assign({ mode: 'geojson', style: { color: '#F2B53D', kind: 'poly', perFeatureColor: true, solid: true }, legend: true,
    updateFreq: 'Issued several times daily; refresh manually', staleAfter: 12 * 3600000 }, o);
  async function msQuery(base, layer, fields) {
    const d = await fetchJSON(base + '/' + layer + '/query?where=1%3D1&outFields=' + fields + '&outSR=4326&maxAllowableOffset=0.01&geometryPrecision=3&f=geojson', 45000);
    return (d.features || []).filter(f => f.geometry);
  }

  // SPC fire weather outlooks. Days 1-2: categorical (Elevated / Critical / Extreme) and dry thunderstorm areas; Days 3-8: probabilities.
  const FIRE = WPC + '/fire_weather/SPC_firewx/MapServer';
  const FIRE_CAT = { 5: ['ELEVATED', 'elevated fire weather', '#E69800'], 8: ['CRITICAL', 'critical fire weather', '#FF0000'], 10: ['EXTREME', 'extremely critical fire weather', '#E600A9'] };
  const DRYT_CAT = { 5: ['ISOLATED DRY T-STORMS', 'isolated dry thunderstorms', '#B35A1F'], 8: ['SCATTERED DRY T-STORMS', 'scattered dry thunderstorms', '#FF0000'] };
  const spcFire = (id, name, layer, kind, day) => outlookLayer({
    id, name, attribution: 'NOAA / NWS Storm Prediction Center (Fire Weather)',
    supplies: 'SPC ' + day + ' fire weather outlook: ' + (kind === 'dryt' ? 'dry thunderstorm areas.' : 'areas of strong wind with low relative humidity.'),
    limitations: 'Official SPC polygons drawn as issued. Often empty, especially outside fire season. Check the valid and issue times on the SPC site before publishing. Snapshot is frozen when fetched; press Refresh to update.',
    async fetch() {
      const list = await msQuery(FIRE, layer, '*');
      return FC(list.map(f => {
        const p = f.properties || {}, dn = +p.dn;
        const cat = (kind === 'dryt' ? DRYT_CAT : FIRE_CAT)[dn];
        if (cat) return lg(f, cat[0], cat[1], dn, cat[2]);
        const lab = String(p.label || '').trim(), fill = hex(p.fill);   // Days 3-8 probability polygons carry SPC's own label and colors
        if (!lab || /too low/i.test(lab) || !dn) return null;
        const col = fill || (dn >= 70 ? '#FF0000' : '#E69800');
        return lg(f, lab.toUpperCase(), kind === 'dryt' ? 'chance of dry thunderstorms' : 'chance of critical wind and low humidity', dn, col, hex(p.stroke) || col);
      }).filter(Boolean).sort((a, b) => a.properties.lgOrder - b.properties.lgOrder));
    }
  });

  // SPC Thunderstorm Outlook (the "enhanced thunderstorm" product): probability of lightning in 4-8 h periods, read from SPC's KML (CORS-enabled).
  // SPC serves these files with CORS headers to normal browsers; it refuses headless/automated browsers (403), which then shows as an error.
  const TSTM = 'https://www.spc.noaa.gov/products/exper/enhtstm/imgs/enh_';
  async function tstmFetch(which) {
    const now = Date.now(), periods = await Promise.all(['1200', '1600', '2000', '0000', '0400'].map(async n => {
      try {
        const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 25000);
        const r = await fetch(TSTM + n + '.kml', { signal: ctl.signal, cache: 'no-store' }); clearTimeout(t); if (!r.ok) return null;
        const doc = new DOMParser().parseFromString(await r.text(), 'application/xml'), pm = [...doc.getElementsByTagName('Placemark')];
        const span = pm.length ? pm[0].getElementsByTagName('TimeSpan')[0] : null; if (!span) return { n, empty: true };
        const begin = Date.parse(span.getElementsByTagName('begin')[0].textContent), end = Date.parse(span.getElementsByTagName('end')[0].textContent);
        const feats = pm.map(p => {
          const name = (p.getElementsByTagName('name')[0] || {}).textContent || '', pct = parseInt(name, 10), c = ((p.getElementsByTagName('PolyStyle')[0] || p).getElementsByTagName('color')[0] || {}).textContent || '';
          const col = /^[0-9a-f]{8}$/i.test(c) ? '#' + c.slice(6, 8) + c.slice(4, 6) + c.slice(2, 4) : '#C5A392';
          const rings = [...p.getElementsByTagName('Polygon')].map(pg => [...pg.getElementsByTagName('coordinates')].map(cs => cs.textContent.trim().split(/\s+/).map(x => x.split(',').slice(0, 2).map(Number))));
          if (!rings.length || isNaN(pct)) return null;
          return lg({ type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: rings }, properties: { valid: span.getElementsByTagName('begin')[0].textContent, expire: span.getElementsByTagName('end')[0].textContent } },
            pct + '% THUNDER', 'chance of lightning', pct, col);
        }).filter(Boolean);
        return { n, begin, end, feats };
      } catch (e) { return null; }
    }));
    const ok = periods.filter(p => p && !p.empty && p.end > now).sort((a, b) => a.begin - b.begin);
    if (!periods.some(Boolean)) throw new Error('Could not load the SPC Thunderstorm Outlook (www.spc.noaa.gov).');
    const p = ok[which]; return FC(p ? p.feats.sort((a, b) => a.properties.lgOrder - b.properties.lgOrder) : []);
  }
  const spcTstm = (id, name, which) => outlookLayer({
    id, name, attribution: 'NOAA / NWS Storm Prediction Center (Thunderstorm Outlook)', updateFreq: 'Several periods per day; refresh manually', staleAfter: 4 * 3600000,
    supplies: 'SPC Thunderstorm Outlook, ' + (which ? 'the following' : 'the current or next') + ' 4-8 hour period: probability of cloud-to-ground lightning within 12 miles of a point (10%, 40%, 70%).',
    limitations: 'Read from SPC\'s KML for each period. Periods that have already ended are skipped. Not a severe-weather outlook. Snapshot is frozen when fetched; press Refresh to update.',
    fetch: () => tstmFetch(which)
  });

  // WPC Winter Storm Severity Index (impact levels), WPC's own colors.
  const WSSI = WPC + '/outlooks/wpc_wssi/MapServer';
  const WSSI_LVL = { 'WINTER WEATHER AREA': [0, 'WINTER WEATHER AREA', 'winter weather expected', '#D2DFE7'], MINOR: [1, 'MINOR IMPACTS', 'use caution', '#FAF5A3'], MODERATE: [2, 'MODERATE IMPACTS', 'disruptions to daily life', '#F7962F'],
    MAJOR: [3, 'MAJOR IMPACTS', 'extensive disruptions', '#E61F26'], EXTREME: [4, 'EXTREME IMPACTS', 'widespread, severe disruptions', '#7853A1'] };
  const wssi = (id, name, layer, comp, span) => outlookLayer({
    id, name, attribution: 'NOAA / NWS Weather Prediction Center (WSSI)', updateFreq: 'Updated several times daily in the cool season; refresh manually',
    supplies: 'WPC Winter Storm Severity Index, ' + comp + ', ' + span + ': forecast level of winter-weather impacts.',
    limitations: 'Impact index, not an amount forecast. Empty outside winter weather events. Check valid and issue times on the WPC site before publishing. Snapshot is frozen when fetched; press Refresh to update.',
    async fetch() {
      return FC((await msQuery(WSSI, layer, 'impact,component,valid_time,issue_time')).map(f => { const l = WSSI_LVL[String(f.properties.impact || '').toUpperCase()]; return l ? lg(f, l[1], l[2], l[0], l[3]) : null; })
        .filter(Boolean).sort((a, b) => a.properties.lgOrder - b.properties.lgOrder));
    }
  });

  // WPC winter probabilities beyond 4": 8"+, 12"+ snow and 0.25"+ ice (same Slight/Moderate/High classes as the 4" layers).
  const wpcWinter = (id, name, layer, day, what, short) => outlookLayer({
    id, name, style: { color: '#4C9BFF', kind: 'poly', perFeatureColor: true }, attribution: 'NOAA / NWS Weather Prediction Center (Winter Weather)',
    supplies: 'WPC probability of ' + what + ', ' + day + ' (Slight 10-39%, Moderate 40-69%, High 70-100%).', updateFreq: 'Issued about every 6 to 12 hours; refresh manually',
    limitations: 'A probability outlook, not an amount forecast; often empty outside winter. Check the valid and issue times on the WPC site before publishing. Snapshot is frozen when fetched; press Refresh to update.',
    async fetch() {
      const T = { 1: ['10-39%', 'Slight'], 2: ['40-69%', 'Moderate'], 3: ['70%+', 'High'] };
      return FC((await msQuery(WPC + '/precip/wpc_prob_winter_precip/MapServer', layer, 'outlook,dn,valid_time,issue_time')).map(f => {
        const k = Math.round(f.properties.dn), t = T[k]; return t ? lg(f, short + ' ' + t[0], t[1].toLowerCase() + ' chance of ' + what, k, SNOW_COLORS[k]) : null;
      }).filter(Boolean).sort((a, b) => a.properties.lgOrder - b.properties.lgOrder));
    }
  });

  // WPC 6-hour QPF (forecast hours from the issuance), same colors as the daily QPF.
  const qpf6 = (id, name, layer, hrs) => Object.assign(wpcQpf(id, name, layer, '6 h, forecast hours ' + hrs), {});

  // CPC 6-10 / 8-14 day temperature and precipitation outlooks (probability of above / near / below normal), CPC's colors.
  const CPC_T = { Above: [[33, '#E7B168'], [40, '#E38B4B'], [50, '#DA5731'], [60, '#C93B1A'], [70, '#B32E05'], [80, '#912600'], [90, '#702100']],
    Below: [[33, '#BFCBE4'], [40, '#A0C0DF'], [50, '#77B5E2'], [60, '#389FDC'], [70, '#005DA1'], [80, '#2E216F'], [90, '#221852']] };
  const CPC_P = { Above: [[33, '#B3D9AB'], [40, '#95CE7F'], [50, '#48B430'], [60, '#009620'], [70, '#007814'], [80, '#28600A'], [90, '#285300']],
    Below: [[33, '#F0D493'], [40, '#D8A74F'], [50, '#BB6D33'], [60, '#9B5031'], [70, '#934639'], [80, '#804000'], [90, '#4F2F2F']] };
  const cpcOutlook = (id, name, svc, layer, what) => outlookLayer({
    id, name, attribution: 'NOAA / NWS Climate Prediction Center', updateFreq: 'Daily (~3 PM Eastern); refresh manually', staleAfter: 30 * 3600000,
    supplies: 'CPC ' + name.replace(/^CPC /, '') + ': probability that ' + what + ' will be above, near or below normal.',
    limitations: 'Probabilities relative to normal, not amounts. Drawn as issued, lowest probabilities first. Check the issue date on the CPC site before publishing. Snapshot is frozen when fetched; press Refresh to update.',
    async fetch() {
      const S = /temp/i.test(what) ? CPC_T : CPC_P, word = /temp/i.test(what) ? ['WARMER', 'COLDER'] : ['WETTER', 'DRIER'];
      return FC((await msQuery(WPC + '/outlooks/' + svc + '/MapServer', layer, 'cat,prob,start_date,end_date,fcst_date')).map(f => {
        const p = f.properties, pr = Math.round(+p.prob || 0);
        if (p.cat === 'Normal') return lg(f, 'NEAR NORMAL', 'leaning near normal', 0, '#A0A0A0');
        const sc = S[p.cat]; if (!sc) return null; let col = sc[0][1], lvl = sc[0][0]; sc.forEach(([t, c]) => { if (pr >= t) { col = c; lvl = t; } });
        const dir = p.cat === 'Above' ? 0 : 1; return lg(f, lvl + '%+ ' + word[dir], 'chance of ' + (p.cat === 'Above' ? 'above' : 'below') + ' normal', (dir ? 200 : 100) + lvl, col);
      }).filter(Boolean).sort((a, b) => (a.properties.lgOrder % 100) - (b.properties.lgOrder % 100)));
    }
  });

  // NHC 7-day Graphical Tropical Weather Outlook: areas where a tropical cyclone could form, NHC's risk colors.
  const nhcTwo = () => outlookLayer({
    id: 'nhc-two7', name: 'NHC 7-Day Tropical Weather Outlook', attribution: 'NOAA / National Hurricane Center', updateFreq: 'Every 6 hours during hurricane season', staleAfter: 7 * 3600000,
    style: { color: '#FFFF00', kind: 'poly', perFeatureColor: true },
    supplies: 'Areas where NHC expects possible tropical cyclone formation within 7 days, colored by chance (low <40%, medium 40-60%, high >60%).',
    limitations: 'Empty when NHC outlines no areas (common outside hurricane season). Check the outlook time on the NHC site before publishing.',
    async fetch() {
      const d = await fetchJSON(NHC + '/3/query?where=1%3D1&outFields=basin,prob2day,prob7day,risk7day&outSR=4326&geometryPrecision=3&f=geojson', 45000);
      return FC((d.features || []).filter(f => f.geometry).map(f => {
        const p = parseInt(f.properties.prob7day, 10) || 0, k = p >= 70 ? 2 : p >= 40 ? 1 : 0;
        return lg(f, ['LOW', 'MEDIUM', 'HIGH'][k] + ' (' + f.properties.prob7day + ')', 'chance of formation in 7 days', p, ['#FFFF00', '#E69800', '#E60000'][k]);
      }).sort((a, b) => a.properties.lgOrder - b.properties.lgOrder));
    }
  });

  /* Burn scars: final wildfire perimeters of one calendar year from NIFC WFIGS Interagency Perimeters (all years, public, CORS-enabled).
     Wildfires only (no prescribed burns), by fire discovery date; small fires are left out (cfg.minAcres, default 100 acres). */
  const WFIGS_ALL = 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters/FeatureServer/0/query';
  const burnScars = (year, col) => outlookLayer({
    id: 'burn-' + year, group: 'Incidents', name: year + ' burn scars (wildfire perimeters)', style: { color: col, kind: 'poly', perFeatureColor: true, fillOpacity: 0.6, casing: '#1A0F08' }, lineWidth: 2.2, within: true,
    attribution: 'NIFC / WFIGS Interagency Fire Perimeters', updateFreq: year + ' perimeters change rarely now; refresh manually', staleAfter: 30 * 24 * 3600000, minAcres: true,
    supplies: 'Mapped perimeters of ' + year + ' wildfires (fire discovered in ' + year + '), from NIFC WFIGS Interagency Fire Perimeters. Useful for burn-scar flash flood and debris-flow risk.',
    limitations: 'Wildfires only (prescribed burns excluded), dated by discovery date. Fires smaller than the minimum size (default 100 acres) are left out; only fires with a mapped perimeter appear. Perimeters are the final or last-reported mapped extent and are simplified for display. A perimeter is the outer edge of the fire, not a burn-severity map: unburned islands inside are not shown.',
    async fetch(cfg) {
      const min = Math.max(0, +(cfg && cfg.minAcres != null ? cfg.minAcres : 100)), out = [];
      const where = encodeURIComponent("attr_IncidentTypeCategory='WF' AND attr_FireDiscoveryDateTime >= TIMESTAMP '" + year + "-01-01 00:00:00' AND attr_FireDiscoveryDateTime < TIMESTAMP '" + (year + 1) + "-01-01 00:00:00' AND poly_GISAcres >= " + min);
      for (let off = 0; off < 20000; off += 2000) {
        const d = await fetchJSON(WFIGS_ALL + '?where=' + where + '&outFields=poly_IncidentName,poly_GISAcres,attr_POOState&outSR=4326&maxAllowableOffset=0.003&geometryPrecision=4&orderByFields=poly_GISAcres%20DESC&resultOffset=' + off + '&resultRecordCount=2000&f=geojson', 60000);
        const fs = (d.features || []).filter(f => f.geometry); out.push(...fs);
        if (!(d.properties && d.properties.exceededTransferLimit) && !d.exceededTransferLimit && (d.features || []).length < 2000) break;
      }
      return FC(out.map(f => lg(f, year + ' BURN SCARS', 'wildfires ' + (min ? min.toLocaleString() + '+ acres' : 'of all sizes') + ' · NIFC', -year, col)));
    }
  });
  /* Evacuation zones: Cal OES California Active Evacuation Zones (county Genasys/Zonehaven zone polygons, ~10 min refresh) plus
     FEMA IPAWS evacuation alerts with their own alert-area polygons (state/local WEA/EAS messages, the ones PBS WARN relays; OpenFEMA
     archive, hours to ~1 day behind). Only official polygons are drawn: IPAWS alerts that name counties without a polygon are left out
     (a whole county would overstate the area), as are cancelled, superseded, lifted and test messages. An IPAWS message's expiry is only
     its broadcast window (often an hour), not the end of the evacuation, so alerts are kept by send time: cfg.hours (24 / 48 / 72, default 48: the archive itself runs up to a day behind).
     cfg.src: 'both' | 'caloes' | 'ipaws'. */
  const CALOES_MAX_AGE = 30 * 24 * 3600000;
  const CALOES_ZONES = 'https://services.arcgis.com/BLN4oKB0N1YSgvY8/arcgis/rest/services/CA_EVACUATIONS_CalOESHosted_view/FeatureServer/0/query';
  const EVAC_STATUS = { order: ['EVACUATION ORDER', '#E8202A', 0], warning: ['EVACUATION WARNING', '#FFC21A', 1], shelter: ['SHELTER IN PLACE', '#B565F0', 2] };
  /* Status colors (cfg.colors overrides the defaults; set from the layer row in Map Studio). Recolors the features in place. */
  const evacColor = NS.evacColor = (fc, cfg) => { const c = (cfg && cfg.colors) || {}; (fc.features || []).forEach(f => { const q = f.properties, col = c[q.evac] || (EVAC_STATUS[q.evac] || [])[1]; if (col) { q.color = q.fill = q.stroke = col; } }); return fc; };
  NS.EVAC_STATUS = EVAC_STATUS;
  const evacKey = t => /shelter[- ]in[- ]place/i.test(t) ? 'shelter' : /warning|prepare|voluntary|advis/i.test(t) && !/order|immediate|mandatory/i.test(t) ? 'warning' : 'order';
  const EVAC_RE = /evacuat|shelter[- ]in[- ]place|evacuaci[oó]n/i, LIFTED_RE = /\b(lifted|rescinded|all clear|cancel(l)?ed|repopulat|return home|may return)\b/i;
  async function caloesZones() {
    const q = new URLSearchParams({ where: 'STATUS IS NOT NULL', outFields: 'COUNTY,CITY,ZONE_NAME,ZONE_ID,STATUS,NOTES,EDIT_DATE,EditDate', outSR: '4326', maxAllowableOffset: '0.0002', geometryPrecision: '5', resultRecordCount: '4000', f: 'geojson' });
    const d = await fetchJSON(CALOES_ZONES + '?' + q, 45000);
    if (d.error) throw new Error('Cal OES: ' + (d.error.message || 'query failed'));
    // The statewide feed keeps zones some counties never cleared (e.g. 2023 flood orders): a zone whose county edit is over 30 days old is
    // left out and counted, so a stale order is never drawn as current.
    const fresh = [], stale = [], old = Date.now() - CALOES_MAX_AGE;
    (d.features || []).filter(f => f.geometry).forEach(f => { const t = f.properties.EDIT_DATE || f.properties.EditDate; (t && t < old ? stale : fresh).push(f); });
    const out = fresh.map(f => { const a = f.properties, k = evacKey(a.STATUS || ''), st = EVAC_STATUS[k];
      return lg({ type: 'Feature', geometry: f.geometry, properties: { evac: k, src: 'Cal OES', status: a.STATUS, county: a.COUNTY, zone: a.ZONE_NAME || a.ZONE_ID, reason: a.NOTES || '', updated: a.EDIT_DATE || a.EditDate } }, st[0], 'Cal OES zones', st[2], st[1]); });
    out.stale = stale.length ? stale.length + ' Cal OES zone' + (stale.length === 1 ? '' : 's') + ' not updated in 30+ days left out (' + [...new Set(stale.map(f => (f.properties.COUNTY || '?').replace(/\b\w+/g, w => w[0] + w.slice(1).toLowerCase()) + ' ' + new Date(f.properties.EDIT_DATE || f.properties.EditDate).getFullYear()))].join(', ') + ')' : '';
    return out;
  }
  async function ipawsEvac(hours) {
    const since = new Date(Date.now() - hours * 3600000).toISOString();
    const q = '$top=1000&$orderby=sent%20desc&$select=id,identifier,sender,sent,status,msgType,info,originalMessage&$filter=' + encodeURIComponent("sent ge '" + since + "' and status eq 'Actual'");
    const d = await fetchJSON('https://www.fema.gov/api/open/v1/IpawsArchivedAlerts?' + q, 45000), rows = d.IpawsArchivedAlerts || [];
    const replaced = new Set();   // alerts updated or cancelled by a later message (CAP <references>: sender,identifier,sent)
    rows.forEach(r => { const m = /<references>([^<]*)<\/references>/.exec(r.originalMessage || ''); if (m) m[1].trim().split(/\s+/).forEach(ref => replaced.add(ref.split(',')[1])); });
    const out = [];
    rows.forEach(r => {
      if (r.msgType === 'Cancel' || replaced.has(r.identifier)) return;
      const infos = r.info || [], i = infos.find(x => /^en/i.test(x.language || '')) || infos[0]; if (!i) return;
      if (/nws|noaa/i.test((r.sender || '') + (i.senderName || ''))) return;   // NWS alerts: NWS Alerts layers
      const codes = (i.eventCode || []).map(c => c.value); if (codes.some(c => ['RWT', 'RMT', 'DMO', 'NPT', 'NMN', 'ADR'].includes(c))) return;
      const par = n => ((i.parameter || []).find(x => x.name === n) || {}).value || '', wea = par('CMAMtext'), text = [i.event, i.headline, wea, par('CMAMlongtext'), i.instruction].join(' ');
      if (!codes.some(c => c === 'EVI' || c === 'SPW') && !EVAC_RE.test(text)) return;
      if (LIFTED_RE.test([i.headline, wea].join(' '))) return;
      const k = codes.includes('SPW') ? 'shelter' : codes.includes('EVI') ? 'order' : evacKey(text), st = EVAC_STATUS[k];
      (i.area || []).forEach(a => {
        const geoms = [];
        if (a.polygon && typeof a.polygon === 'object' && a.polygon.type) geoms.push(a.polygon);
        else if (typeof a.polygon === 'string' && a.polygon.trim()) { const ring = a.polygon.trim().split(/\s+/).map(pt => pt.split(',').map(Number)).map(([la, lo]) => [lo, la]); if (ring.length > 3) geoms.push({ type: 'Polygon', coordinates: [ring] }); }
        [].concat(a.circle || []).forEach(c => { const m = /^\s*(-?[\d.]+),\s*(-?[\d.]+)\s+([\d.]+)/.exec(c); if (m && +m[3] > 0) geoms.push(NS.geo.circlePolygon([+m[2], +m[1]], +m[3])); });
        geoms.forEach(g => out.push(lg({ type: 'Feature', geometry: g, properties: { evac: k, src: 'FEMA IPAWS', status: st[0], sender: i.senderName || r.sender, headline: wea || i.headline || i.event, area: a.areaDesc || '', sent: r.sent, expires: i.expires } }, st[0], 'FEMA IPAWS alerts, last ' + hours + ' h', st[2], st[1])));
      });
    });
    return out;
  }
  const evacZones = () => outlookLayer({
    id: 'evac-zones', group: 'Incidents', name: 'Evacuation zones (Cal OES + FEMA IPAWS)', style: { color: '#E8202A', kind: 'poly', perFeatureColor: true, fillOpacity: 0.75, casing: '#1A0F08' }, lineWidth: 1.6,
    attribution: 'Cal OES California Active Evacuation Zones; FEMA IPAWS (OpenFEMA)', updateFreq: 'Cal OES about every 10 minutes; IPAWS archive hours to ~1 day behind; refresh manually', staleAfter: 30 * MIN,
    supplies: 'Active evacuation orders and warnings: California zone polygons from Cal OES (county Genasys/Zonehaven zones), plus evacuation and shelter-in-place alerts from state and local alerting authorities via FEMA IPAWS (Wireless Emergency Alerts / EAS, what PBS WARN relays) drawn with the alert\'s own area polygon. Red = evacuation order, yellow = warning, purple = shelter in place.',
    limitations: 'Cal OES covers California only; zones whose county edit is over 30 days old are left out (the statewide feed still holds some never-cleared 2023 orders) and the layer says how many. IPAWS comes from the OpenFEMA archive, which runs hours to about a day behind real time, so a new order can be missing; IPAWS alerts are shown if sent in the last 24 / 48 / 72 hours (default 48) (an alert\'s expiry is only its broadcast window), so check that each is still in effect; IPAWS alerts that only name counties (no polygon) are left out. NWS-issued evacuation alerts are in NWS Alerts → Any alert type. Not every county publishes zones or uses IPAWS: confirm every zone with the county OES or sheriff before going on air. Snapshot is frozen when fetched; press Refresh to update.',
    async fetch(cfg) {
      const src = (cfg && cfg.src) || 'both', hours = [24, 48, 72].includes(+(cfg && cfg.hours)) ? +cfg.hours : 48, jobs = [];
      if (src !== 'ipaws') jobs.push(caloesZones().catch(e => { throw new Error('Cal OES evacuation zones could not be read (' + e.message + ').'); }));
      if (src !== 'caloes') jobs.push(ipawsEvac(hours).catch(e => { throw new Error('FEMA IPAWS alerts could not be read (' + e.message + '). Pick "Cal OES only" to map California zones without them.'); }));
      const parts = await Promise.all(jobs), fc = FC(parts.flat()), stale = parts.map(x => x.stale).filter(Boolean).join('; '); if (stale) fc.stale = stale; return evacColor(fc, cfg);
    }
  });
  window.NS.Providers = [
    nwsAlert('nws-tornado', 'Tornado warnings', 'Tornado Warning', '#F2453D'),
    nwsAlert('nws-svr', 'Severe thunderstorm warnings', 'Severe Thunderstorm Warning', '#F2B53D'),
    nwsAlert('nws-ffw', 'Flash flood warnings', 'Flash Flood Warning', '#4C9BFF'),
    nwsAlert('nws-flood', 'Flood warnings', 'Flood Warning', '#3FB6C9'),
    {
      id: 'nws-custom', group: 'Severe weather', name: 'NWS alerts (selected types)', mode: 'geojson', style: { color: '#F2453D', kind: 'poly', perFeatureColor: true },
      supplies: 'Any NWS alert type (warnings, watches, advisories, statements), filtered by event, state and severity. Polygon alerts are drawn as issued; zone-based alerts are drawn from the NWS zone shapes.',
      attribution: 'NOAA / National Weather Service (api.weather.gov)', updateFreq: 'Continuous; refresh manually', staleAfter: 10 * MIN,
      limitations: 'Choose the alert types in NWS Alert Graphics (the filter is stored with the graphic). Zone-based alerts show whole NWS zones, which can be larger than the area actually affected. Snapshot is frozen when fetched; press Refresh to update.',
      async fetch(cfg) {
        const f = cfg && cfg.filter;
        if (!f || !f.events || !f.events.length) throw new Error('No alert type selected. Create this graphic from NWS Alert Graphics.');
        const { alerts } = await NWS.loadActive();
        return NWS.build(NWS.filter(alerts, f), f, cfg.color || null);
      }
    },
    {
      id: 'hazards-outlook', group: 'Forecast', name: 'Week-ahead hazards (selected days)', mode: 'geojson', style: { color: '#F2B53D', kind: 'poly', perFeatureColor: true },
      supplies: 'Official outlook polygons for chosen calendar days: SPC convective (Days 1-8), WPC Excessive Rainfall (Days 1-5), WPC snow probability (Days 1-3), WPC Day 3-7 and CPC Day 8-14 Hazards Outlooks.',
      attribution: 'NOAA / NWS (SPC, WPC, CPC outlooks)', updateFreq: 'SPC/WPC several times daily; Hazards Outlooks weekdays ~17Z; refresh manually', staleAfter: 12 * 3600000,
      limitations: 'Choose the days in Week-Ahead Hazards (the days are stored with the graphic). Days beyond Day 8 only have the broad CPC Day 8-14 outlook. Check issue times on the SPC/WPC/CPC sites before publishing. Snapshot is frozen when fetched; press Refresh to update.',
      async fetch(cfg) {
        if (!cfg || !cfg.dates || !cfg.dates.length) throw new Error('No days selected. Create this graphic from Week-Ahead Hazards.');
        await NS.Hazards.load(true);
        return NS.Hazards.build(cfg.dates, cfg);
      }
    },
    {
      id: 'nhc-tropical', group: 'Tropical', name: 'NHC active tropical cyclones', mode: 'geojson', style: { kind: 'tropical' },
      supplies: 'Forecast cone, forecast track and points, past track and points for active storms (Atlantic, East and Central Pacific).',
      attribution: 'NOAA / National Hurricane Center', updateFreq: 'Advisory cycle (typically every 6 h; intermediate advisories possible)', staleAfter: 7 * 3600000,
      limitations: 'Empty when no storms are active. Cone geometry is NHC\'s own; it is never computed here. Check the advisory time on the NHC site before publishing.',
      fetch: nhcFetch
    },
    {
      id: 'nifc-fire', group: 'Incidents', name: 'Wildfire perimeters (current)', mode: 'geojson', style: { color: '#F2B53D', kind: 'poly' },
      supplies: 'Current interagency wildfire perimeters (WFIGS).', attribution: 'NIFC / WFIGS Interagency Fire Perimeters',
      updateFreq: 'Approximately every 15 minutes to hourly', staleAfter: 60 * MIN,
      limitations: 'Geometry is simplified for display. Only incidents with a mapped perimeter appear. Not an evacuation or official warning source.',
      async fetch() {
        const d = await fetchJSON('https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters_Current/FeatureServer/0/query?where=1%3D1&outFields=poly_IncidentName,poly_GISAcres&outSR=4326&maxAllowableOffset=0.002&geometryPrecision=4&f=geojson&resultRecordCount=2000', 45000);
        return FC(d.features || []);
      }
    },
    ...[[2025, '#FF9A3C'], [2024, '#FFD93B']].map(([y, col]) => burnScars(y, col)),
    evacZones(),
    {
      id: 'river-gauges', group: 'Rivers and flooding', name: 'River gauges (NWS flood categories)', mode: 'geojson', style: { color: '#4C9BFF', kind: 'point', perFeatureColor: true, size: 8 }, legend: true,
      supplies: 'NWS river gauges coloured by flood category (action, minor, moderate, major), observed now or the highest category in the official forecast. Optional state filter; labels show the stage.',
      attribution: 'NOAA / NWS National Water Prediction Service (river gauges)', updateFreq: 'Gauges report every 15-60 min; forecasts 1-4 times daily; refresh manually', staleAfter: 3 * 3600000,
      limitations: 'Only gauges with NWS flood categories are coloured. Observed stages can be provisional. Make a graphic from Weather data → River Gauges to choose the state and observed/forecast. Snapshot is frozen when fetched; press Refresh to update.',
      describe: d => d && d.meta ? (d.meta.source === 'forecast' ? 'Highest forecast category' : 'Observed') + (d.meta.state ? ' · ' + d.meta.state : '') + ' · ' + d.features.length + ' gauges' : 'River gauges',
      async fetch(cfg) { if (!NS.Gauges) throw new Error('River gauge reader not loaded.'); return NS.Gauges.mapData(cfg || {}); }
    },
    /* Radar: NOAA MRMS from AWS Open Data (js/mrms.js), no longer IEM. 'radar-nexrad' keeps its id so saved graphics keep their layer. */
    ...[['radar-nexrad', 'reflectivity', 'Radar reflectivity (MRMS)'], ['radar-mrms-rate', 'precipRate', 'Precipitation rate (MRMS)'], ['radar-mrms-qpe1h', 'qpe1h', '1-hour rainfall (MRMS)'],
      ['radar-mrms-qpe3h', 'qpe3h', '3-hour rainfall (MRMS)'], ['radar-mrms-qpe24h', 'qpe24h', 'Total rainfall, 24 hours (MRMS)'], ['radar-mrms-qpe72h', 'qpe72h', 'Storm total rainfall, 72 hours (MRMS)']].map(([id, prod, name]) => ({
      id, group: 'Radar', name, mode: 'image', style: {}, mrms: prod,
      supplies: 'CONUS ' + name.replace(/ \(MRMS\)$/, '').toLowerCase() + ' from NOAA MRMS on AWS Open Data' + (/qpe(3|24|72)h/.test(prod) ? ' (hourly files read and decoded in the browser).' : ' (2-minute frames built from the AWS files).'),
      attribution: 'Radar: NOAA MRMS (AWS Open Data)', updateFreq: /qpe(3|24|72)h/.test(prod) ? 'Hourly' : 'Every 2 minutes', staleAfter: (/qpe(3|24|72)h/.test(prod) ? 150 : 15) * MIN,
      limitations: 'Radar-only estimate, not gauge-corrected. CONUS only. Snapshot is frozen when fetched (valid time in the layer list); press Refresh to update.',
      describe: d => 'MRMS ' + (d && d.meta && d.meta.valid ? 'valid ' + new Date(d.meta.valid).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : 'snapshot'),
      async fetch() { if (!NS.MRMS) throw new Error('MRMS reader not loaded.'); return NS.MRMS.snapshot(prod); }
    })),
    {
      id: 'us-counties', group: 'Boundaries', name: 'U.S. county boundaries', mode: 'geojson-static', style: { color: '#FFFFFF', kind: 'line', opacity: 0.25 },
      url: 'https://cdn.jsdelivr.net/npm/us-atlas@3.0.1/counties-10m.json',
      supplies: 'Simplified Census county boundaries (1:10m).', attribution: 'US Census Bureau via us-atlas', updateFreq: 'Static',
      limitations: 'Simplified geometry; edges are coarse when zoomed in.',
      async fetch() {
        const d = await fetchJSON(this.url, 45000);
        const f = topoToFC(d); return f;
      }
    },
    wpcQpf('rain-fcst', 'Rainfall forecast (WPC QPF, Day 1)', 1, '24 h, Day 1'),
    wpcQpf('rain-fcst-d2', 'Rainfall forecast (WPC QPF, Day 2)', 2, '24 h, Day 2'),
    wpcQpf('rain-fcst-d3', 'Rainfall forecast (WPC QPF, Day 3)', 3, '24 h, Day 3'),
    wpcQpf('rain-fcst-d45', 'Rainfall forecast (WPC QPF, Days 4-5)', 4, '48 h, Days 4-5'),
    wpcQpf('rain-fcst-d67', 'Rainfall forecast (WPC QPF, Days 6-7)', 5, '48 h, Days 6-7'),
    wpcQpf('rain-fcst-t2', 'Rainfall forecast (WPC QPF, 2-day total)', 8, '48 h accumulation, Days 1-2'),
    wpcQpf('rain-fcst-t3', 'Rainfall forecast (WPC QPF, 3-day total)', 9, '72 h accumulation, Days 1-3'),
    wpcQpf('rain-fcst-t5', 'Rainfall forecast (WPC QPF, 5-day total)', 10, '120 h accumulation, Days 1-5'),
    wpcQpf('rain-fcst-7d', 'Rainfall forecast (WPC QPF, 7-day total)', 11, '168 h accumulation, Days 1-7'),
    wpcEro('ero-d1', 'Excessive Rainfall Outlook (WPC, Day 1)', 0, 'Day 1'),
    wpcEro('ero-d2', 'Excessive Rainfall Outlook (WPC, Day 2)', 1, 'Day 2'),
    wpcEro('ero-d3', 'Excessive Rainfall Outlook (WPC, Day 3)', 2, 'Day 3'),
    wpcEro('ero-d4', 'Excessive Rainfall Outlook (WPC, Day 4)', 3, 'Day 4'),
    wpcEro('ero-d5', 'Excessive Rainfall Outlook (WPC, Day 5)', 4, 'Day 5'),
    wpcSnow('snow-fcst', 'Snowfall outlook (WPC, 4+ in, Day 1)', 1, 'Day 1'),
    wpcSnow('snow-fcst-d2', 'Snowfall outlook (WPC, 4+ in, Day 2)', 6, 'Day 2'),
    wpcSnow('snow-fcst-d3', 'Snowfall outlook (WPC, 4+ in, Day 3)', 11, 'Day 3'),
    spcOutlook('spc-d1-overview', 'SPC Day 1 Overview', 1, 'overview', 'Day 1'),
    spcOutlook('spc-d1-tornado-lik', 'SPC Day 1 Tornado Likelihood', 3, 'likelihood', 'Day 1'),
    spcOutlook('spc-d1-tornado-int', 'SPC Day 1 Tornado Intensity', 2, 'intensity', 'Day 1'),
    spcOutlook('spc-d1-hail-lik', 'SPC Day 1 Hail Likelihood', 5, 'likelihood', 'Day 1'),
    spcOutlook('spc-d1-hail-int', 'SPC Day 1 Hail Intensity', 4, 'intensity', 'Day 1'),
    spcOutlook('spc-d1-wind-lik', 'SPC Day 1 Wind Likelihood', 7, 'likelihood', 'Day 1'),
    spcOutlook('spc-d1-wind-int', 'SPC Day 1 Wind Intensity', 6, 'intensity', 'Day 1'),
    spcOutlook('spc-d2-overview', 'SPC Day 2 Overview', 9, 'overview', 'Day 2'),
    spcOutlook('spc-d2-tornado-lik', 'SPC Day 2 Tornado Likelihood', 11, 'likelihood', 'Day 2'),
    spcOutlook('spc-d2-tornado-int', 'SPC Day 2 Tornado Intensity', 10, 'intensity', 'Day 2'),
    spcOutlook('spc-d2-hail-lik', 'SPC Day 2 Hail Likelihood', 13, 'likelihood', 'Day 2'),
    spcOutlook('spc-d2-hail-int', 'SPC Day 2 Hail Intensity', 12, 'intensity', 'Day 2'),
    spcOutlook('spc-d2-wind-lik', 'SPC Day 2 Wind Likelihood', 15, 'likelihood', 'Day 2'),
    spcOutlook('spc-d2-wind-int', 'SPC Day 2 Wind Intensity', 14, 'intensity', 'Day 2'),
    spcOutlook('spc-d3-overview', 'SPC Day 3 Overview', 17, 'overview', 'Day 3'),
    spcOutlook('spc-d3-severe-lik', 'SPC Day 3 Severe Likelihood (all hazards)', 19, 'likelihood', 'Day 3'),
    spcOutlook('spc-d3-severe-int', 'SPC Day 3 Severe Intensity (all hazards)', 18, 'intensity', 'Day 3'),
    spcOutlook('spc-d4-severe-lik', 'SPC Day 4 Severe Likelihood (all hazards)', 21, 'likelihood', 'Day 4'),
    spcOutlook('spc-d5-severe-lik', 'SPC Day 5 Severe Likelihood (all hazards)', 22, 'likelihood', 'Day 5'),
    spcOutlook('spc-d6-severe-lik', 'SPC Day 6 Severe Likelihood (all hazards)', 23, 'likelihood', 'Day 6'),
    spcOutlook('spc-d7-severe-lik', 'SPC Day 7 Severe Likelihood (all hazards)', 24, 'likelihood', 'Day 7'),
    spcOutlook('spc-d8-severe-lik', 'SPC Day 8 Severe Likelihood (all hazards)', 25, 'likelihood', 'Day 8'),
    spcTstm('spc-tstm', 'SPC Thunderstorm Outlook (current period)', 0),
    spcTstm('spc-tstm-next', 'SPC Thunderstorm Outlook (next period)', 1),
    ...[1, 2].map((d, i) => spcFire('fire-d' + d + '-dryt', 'SPC Day ' + d + ' Dry Thunderstorms', [2, 5][i], 'dryt', 'Day ' + d)),
    ...[3, 4, 5, 6, 7, 8].map((d, i) => spcFire('fire-d' + d + '-dryt', 'SPC Day ' + d + ' Dry Thunderstorms', [7, 10, 13, 16, 19, 22][i], 'dryt', 'Day ' + d)),
    ...[1, 2].map((d, i) => spcFire('fire-d' + d + '-wind', 'SPC Day ' + d + ' Wind/Relative Humidity', [1, 4][i], 'wind', 'Day ' + d)),
    ...[3, 4, 5, 6, 7, 8].map((d, i) => spcFire('fire-d' + d + '-wind', 'SPC Day ' + d + ' Wind/Relative Humidity', [8, 11, 14, 17, 20, 23][i], 'wind', 'Day ' + d)),
    ...[1, 2, 3].map(d => [0, 1, 2, 3].map(k => qpf6('rain-6h-d' + d + '-' + (k + 1), 'Rainfall forecast (WPC 6 h, Day ' + d + ', hours ' + ((d - 1) * 24 + k * 6) + '-' + ((d - 1) * 24 + k * 6 + 6) + ')', 13 + (d - 1) * 4 + k, ((d - 1) * 24 + k * 6) + '-' + ((d - 1) * 24 + k * 6 + 6)))).flat(),
    ...[['overall', 'Overall Impact', 1], ['snow', 'Snow Amount', 6], ['load', 'Snow Load', 11], ['ice', 'Ice Accumulation', 16], ['blow', 'Blowing Snow', 24]].map(([k, nm, base]) =>
      ['Day 1', 'Day 2', 'Day 3', 'Days 1-3'].map((sp, i) => wssi('wssi-' + k + '-' + ['d1', 'd2', 'd3', 'd13'][i], 'WSSI ' + nm + ' (' + sp + ')', base + i, nm.toLowerCase(), sp))).flat(),
    ...[1, 2, 3].map((d, i) => wpcWinter('snow8-d' + d, 'Snowfall outlook (WPC, 8+ in, Day ' + d + ')', [2, 7, 12][i], 'Day ' + d, 'at least 8 inches of snow', 'SNOW 8"+')),
    ...[1, 2, 3].map((d, i) => wpcWinter('snow12-d' + d, 'Snowfall outlook (WPC, 12+ in, Day ' + d + ')', [3, 8, 13][i], 'Day ' + d, 'at least 12 inches of snow', 'SNOW 12"+')),
    ...[1, 2, 3].map((d, i) => wpcWinter('ice-d' + d, 'Ice outlook (WPC, 0.25+ in, Day ' + d + ')', [4, 9, 14][i], 'Day ' + d, 'at least 0.25 inch of ice', 'ICE 0.25"+')),
    cpcOutlook('cpc-610-temp', 'CPC 6-10 Day Temperature Outlook', 'cpc_6_10_day_outlk', 0, 'temperature'),
    cpcOutlook('cpc-610-precip', 'CPC 6-10 Day Precipitation Outlook', 'cpc_6_10_day_outlk', 1, 'precipitation'),
    cpcOutlook('cpc-814-temp', 'CPC 8-14 Day Temperature Outlook', 'cpc_8_14_day_outlk', 0, 'temperature'),
    cpcOutlook('cpc-814-precip', 'CPC 8-14 Day Precipitation Outlook', 'cpc_8_14_day_outlk', 1, 'precipitation'),
    nhcTwo(),
    ...(NS.ModelProviders || []),   // HRRR / RRFS / GFS fields from NOAA Open Data on AWS (js/models.js)
    // Declared but intentionally unconfigured: shown as "Not configured" until a verified source is added.
    // Checked 2026-10-12: NOAA NDFD temperature MapServer is stale (time extent ends 2025-08-28); FEMA NFHL flood zones export rendered
    // blank in testing and is zoom-limited; no national authoritative wind-grid, evacuation-zone or historical-track service was found.
    ...[['wind-data', 'Wind data'], ['temp-data', 'Temperature data'],
        ['flood-zones', 'Flood zones'], ['storm-history', 'Historical storm tracks']].map(([id, name]) => ({
      id, group: 'Not configured', name, mode: 'none', supplies: name + '.', attribution: '', updateFreq: 'n/a', unconfigured: true,
      limitations: 'No verified data source is configured yet. Import GeoJSON from an authoritative source as a custom layer in the meantime.'
    }))
  ];

  /* Outlook families and products, in the order WeatherWise lists them: product family (SPC Convective/Severe Weather, SPC Thunderstorms,
     SPC Fire Weather, WPC Excessive Rainfall, WPC Precipitation Forecast, WPC WSSI, WPC Winter Weather, then CPC and NHC), each with its
     products (Categorical, Tornado, Wind, Hail…), each product holding its days. Map Studio's data-layer list is built from this. */
  const OUTLOOK_GROUPS = NS.OUTLOOK_GROUPS = [
    ['SPC Convective/Severe Weather', [['Categorical', /^spc-d[123]-overview$/], ['Tornado', /^spc-d[12]-tornado/], ['Wind', /^spc-d[12]-wind/], ['Hail', /^spc-d[12]-hail/], ['Probabilistic', /^spc-d[3-8]-severe/]]],
    ['SPC Thunderstorms', [['Thunderstorms', /^spc-tstm/]]],
    ['SPC Fire Weather', [['Dry Thunderstorms', /^fire-d\d-dryt$/], ['Wind/Relative Humidity', /^fire-d\d-wind$/]]],
    ['WPC Excessive Rainfall', [['Excessive Rainfall', /^ero-d/]]],
    ['WPC Precipitation Forecast', [['Daily', /^rain-fcst(-d\d+)?$/], ['Multi-Day', /^rain-fcst-(t\d|7d)$/], ['Day 1 (6 hours)', /^rain-6h-d1-/], ['Day 2 (6 hours)', /^rain-6h-d2-/], ['Day 3 (6 hours)', /^rain-6h-d3-/]]],
    ['WPC WSSI', [['Overall Impact', /^wssi-overall/], ['Snow Amount', /^wssi-snow/], ['Snow Load', /^wssi-load/], ['Ice Accumulation', /^wssi-ice/], ['Blowing Snow', /^wssi-blow/]]],
    ['WPC Winter Weather', [['Snowfall > 4"', /^snow-fcst/], ['Snowfall > 8"', /^snow8-/], ['Snowfall > 12"', /^snow12-/], ['Ice > 0.25"', /^ice-d/]]],
    ['WPC/CPC Hazards Outlooks', [['Week-ahead hazards', /^hazards-outlook$/]]],
    ['CPC Extended Outlooks', [['6-10 Day', /^cpc-610-/], ['8-14 Day', /^cpc-814-/]]],
    ['NHC Tropical', [['Active storms', /^nhc-tropical$/], ['7-Day Outlook', /^nhc-two7$/]]],
    ['NOAA Models (AWS)', [['HRRR', /^model-hrrr-/], ['RRFS', /^model-rrfs-/], ['GFS', /^model-gfs-/]]],
    ['NWS Alerts', [['Warnings', /^nws-(tornado|svr|ffw|flood)$/], ['Any alert type', /^nws-custom$/]]],
    ['Radar', [['Radar', /^radar-/]]],
    ['Fire incidents', [['Perimeters', /^nifc-/], ['Burn scars', /^burn-\d{4}$/], ['Evacuations', /^evac-zones$/]]],
    ['Boundaries', [['Counties', /^us-counties$/]]]
  ];
  {
    const order = new Map(); let k = 0;
    OUTLOOK_GROUPS.forEach(([g, prods]) => prods.forEach(([prod, re]) => NS.Providers.forEach(p => { if (!p.product && re.test(p.id)) { p.group = g; p.product = prod; order.set(p, k++); } })));
    NS.Providers.forEach(p => { if (!p.product) { p.product = ''; order.set(p, 1e6 + order.size); } });
    NS.Providers.sort((a, b) => order.get(a) - order.get(b));   // family / product / day order; Array.sort is stable
  }

  // Minimal TopoJSON -> GeoJSON converter for the county file (arcs + transform), avoids another dependency.
  function topoToFC(t) {
    const sc = t.transform ? t.transform.scale : [1, 1], tr = t.transform ? t.transform.translate : [0, 0];
    const arcs = t.arcs.map(a => { let x = 0, y = 0; return a.map(p => { x += p[0]; y += p[1]; return [x * sc[0] + tr[0], y * sc[1] + tr[1]]; }); });
    const arc = i => i < 0 ? arcs[~i].slice().reverse() : arcs[i];
    const ring = idx => { const out = []; idx.forEach((i, k) => { const a = arc(i); out.push(...(k ? a.slice(1) : a)); }); return out; };
    const geom = g => g.type === 'Polygon' ? { type: 'Polygon', coordinates: g.arcs.map(ring) } : { type: 'MultiPolygon', coordinates: g.arcs.map(p => p.map(ring)) };
    const obj = t.objects.counties;
    // Draw only county outlines: converting each polygon to lines is enough for a boundary layer.
    return FC(obj.geometries.filter(g => g.arcs).map(g => ({ type: 'Feature', id: g.id, properties: { GEOID: String(g.id).padStart(5, '0'), NAME: g.properties && g.properties.name }, geometry: geom(g) })));
  }
  NS.topoToFC = topoToFC;
  NS.fetchJSON = fetchJSON;

  // Geocoding via Mapbox Geocoding v6 (same public token as the map).
  NS.geocode = async function (q, token, opts) {
    opts = opts || {};
    const u = 'https://api.mapbox.com/search/geocode/v6/forward?limit=6&q=' + encodeURIComponent(q) + (opts.country ? '&country=' + opts.country : '') + '&access_token=' + encodeURIComponent(token);
    const d = await fetchJSON(u, 12000);
    return (d.features || []).map(f => ({
      name: f.properties.full_address || f.properties.name_preferred || f.properties.name, type: f.properties.feature_type,
      center: f.geometry.coordinates, bbox: f.properties.bbox || f.bbox || null
    }));
  };
})();
