/**
 * Rim-Reaper-NZ — Real-Life NZTA Road Hazard Alerts & Local Weather Boot Check
 * Live Sources:
 *  - Waka Kotahi NZTA Open Data ArcGIS REST FeatureServer (Layers 0 & 1, CORS *, GeoJSON)
 *  - Open-Meteo Live Weather API (CORS *, zero API key)
 */

window.RimReaperLiveFeeds = (function () {
  const NZTA_BASE =
    'https://services.arcgis.com/CXBb7LAjgIIdcsPt/arcgis/rest/services/NZTA_Highway_Information/FeatureServer';
  const NZTA_FIELDS =
    'OBJECTID,eventId,status,eventType,eventDescription,impact,locationArea,eventComments,alternativeRoute,expectedResolution,eventIsland,directLineDistance1';
  const WEATHER_CACHE_KEY = 'rr_weather_cache_v1';
  const NZTA_CACHE_KEY = 'rr_nzta_events_cache_v1';

  const state = {
    weather: null,
    nztaEvents: [],
    lastWeatherAt: 0,
    lastNztaAt: 0,
    spokenEventIds: new Set(),
    refreshInterval: null
  };

  function el(id) {
    return document.getElementById(id);
  }

  function escapeHtml(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function getCurrentCoords() {
    if (window.GeoLaneEngine && window.GeoLaneEngine.getState) {
      const t = window.GeoLaneEngine.getState();
      if (t && Number.isFinite(t.lat) && Number.isFinite(t.lon)) {
        return { lat: t.lat, lon: t.lon, label: t.placeLabel || t.roadName || 'Current Location' };
      }
    }
    return { lat: -43.4782, lon: 172.6175, label: 'Christchurch, NZ' };
  }

  function decodeWMO(code, precipMm, tempC, windKmh) {
    const c = Number(code);
    let label = 'Clear';
    let icon = 'sun';
    let surface = 'Dry road surface';
    let level = 'clear';

    if (c === 0) {
      label = 'Clear';
      icon = 'sun';
    } else if (c >= 1 && c <= 3) {
      label = c === 3 ? 'Overcast' : 'Partly Cloudy';
      icon = 'cloud';
    } else if (c === 45 || c === 48) {
      label = 'Fog';
      icon = 'cloud-fog';
      surface = 'Low visibility · Fog caution';
      level = 'caution';
    } else if (c >= 51 && c <= 57) {
      label = 'Drizzle';
      icon = 'cloud-drizzle';
      surface = 'Damp seal · Extra braking room';
      level = 'wet';
    } else if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) {
      label = c >= 80 ? 'Showers' : 'Rain';
      icon = 'cloud-rain';
      surface = 'Wet road · Watch for water-filled potholes';
      level = 'wet';
    } else if (c >= 71 && c <= 77 || c === 85 || c === 86) {
      label = 'Snow / Ice';
      icon = 'snowflake';
      surface = 'Black ice & snow risk · Slow down';
      level = 'danger';
    } else if (c >= 95) {
      label = 'Storm';
      icon = 'cloud-lightning';
      surface = 'Heavy rain & surface flooding risk';
      level = 'danger';
    }

    if (Number.isFinite(tempC) && tempC <= 2.5 && level !== 'danger') {
      surface = 'Black ice / frost risk on shaded bends';
      level = 'danger';
    } else if (Number.isFinite(windKmh) && windKmh >= 50 && level === 'clear') {
      surface = 'Strong crosswinds · High-sided caution';
      level = 'caution';
    } else if (Number.isFinite(precipMm) && precipMm > 0.2 && level === 'clear') {
      label = 'Light Rain';
      icon = 'cloud-rain';
      surface = 'Wet road · Water hides deep craters';
      level = 'wet';
    }

    return { label, icon, surface, level };
  }

  function renderWeatherUI(w) {
    if (!w) return;
    const pill = el('btn-weather-status');
    const pillText = el('weather-pill-text');
    const pillIcon = el('weather-pill-icon');
    const tempStr = `${Math.round(w.tempC)}°C`;

    if (pillText) {
      pillText.textContent = tempStr;
    }
    if (el('weather-pill-cond')) {
      el('weather-pill-cond').textContent = w.label || 'Clear';
    }
    if (el('weather-pill-surface')) {
      el('weather-pill-surface').textContent = `${w.surface || 'Dry'} · ${Math.round(w.windKmh || 0)} km/h`;
    }
    if (pillIcon && window.RRIcon) {
      const iconName = w.icon === 'sun' ? 'sun' : w.icon === 'snowflake' ? 'snowflake' : w.icon.includes('rain') || w.icon.includes('drizzle') || w.icon.includes('lightning') ? 'cloud-rain' : 'cloud';
      pillIcon.innerHTML = window.RRIcon(iconName, 'rr-icon-sm');
    }
    if (pill) {
      pill.dataset.level = w.level || 'clear';
      pill.title = `${w.placeLabel}: ${tempStr} ${w.label} · ${w.surface}`;
    }

    const body = el('weather-modal-body');
    if (body) {
      const badgeClass =
        w.level === 'danger'
          ? 'status-pill sev-rim'
          : w.level === 'wet' || w.level === 'caution'
          ? 'status-pill sev-bump'
          : 'status-pill stat-fixed';
      body.innerHTML = `
        <div class="weather-hero-card">
          <div>
            <div class="weather-hero-temp">${escapeHtml(tempStr)}</div>
            <div class="weather-hero-cond">${escapeHtml(w.label)}</div>
            <div class="weather-hero-loc">${escapeHtml(w.placeLabel || 'New Zealand')}</div>
          </div>
          <span class="${badgeClass}">${escapeHtml(w.surface)}</span>
        </div>
        <div class="weather-metrics-grid">
          <div class="hud-metric-box">
            <span class="hud-metric-label">Feels Like</span>
            <span class="hud-metric-value">${Math.round(w.feelsLikeC)}°C</span>
          </div>
          <div class="hud-metric-box">
            <span class="hud-metric-label">Wind / Gusts</span>
            <span class="hud-metric-value">${Math.round(w.windKmh)} / ${Math.round(w.gustsKmh)} km/h</span>
          </div>
          <div class="hud-metric-box">
            <span class="hud-metric-label">Rainfall</span>
            <span class="hud-metric-value">${Number(w.precipMm || 0).toFixed(1)} mm</span>
          </div>
          <div class="hud-metric-box">
            <span class="hud-metric-label">Updated</span>
            <span class="hud-metric-value">${escapeHtml(w.updatedTime || 'Just now')}</span>
          </div>
        </div>
      `;
    }
  }

  async function fetchLocalWeather(lat, lon, placeLabel) {
    const coords = Number.isFinite(lat) && Number.isFinite(lon)
      ? { lat, lon, label: placeLabel || 'Current Area' }
      : getCurrentCoords();

    try {
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat.toFixed(4)}&longitude=${coords.lon.toFixed(4)}` +
        `&current=temperature_2m,apparent_temperature,precipitation,rain,weather_code,wind_speed_10m,wind_gusts_10m,is_day` +
        `&timezone=Pacific%2FAuckland`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const cur = json.current || {};
      const tempC = Number(cur.temperature_2m);
      const feelsLikeC = Number.isFinite(Number(cur.apparent_temperature)) ? Number(cur.apparent_temperature) : tempC;
      const windKmh = Number(cur.wind_speed_10m) || 0;
      const gustsKmh = Number(cur.wind_gusts_10m) || windKmh;
      const precipMm = Number(cur.precipitation) || Number(cur.rain) || 0;
      const decoded = decodeWMO(cur.weather_code, precipMm, tempC, gustsKmh);

      const weatherObj = {
        tempC: Number.isFinite(tempC) ? tempC : 15,
        feelsLikeC: Number.isFinite(feelsLikeC) ? feelsLikeC : 15,
        windKmh,
        gustsKmh,
        precipMm,
        code: cur.weather_code,
        label: decoded.label,
        icon: decoded.icon,
        surface: decoded.surface,
        level: decoded.level,
        placeLabel: coords.label,
        updatedTime: new Date().toLocaleTimeString('en-NZ', { hour: '2-digit', minute: '2-digit' })
      };

      state.weather = weatherObj;
      state.lastWeatherAt = Date.now();
      try {
        localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(weatherObj));
      } catch (_) {}
      renderWeatherUI(weatherObj);
      return weatherObj;
    } catch (_) {
      try {
        const cached = JSON.parse(localStorage.getItem(WEATHER_CACHE_KEY) || 'null');
        if (cached) {
          state.weather = cached;
          renderWeatherUI(cached);
          return cached;
        }
      } catch (_) {}
      if (el('weather-pill-text')) el('weather-pill-text').textContent = 'Offline Weather';
      return null;
    }
  }

  function extractFeatureCoord(geom) {
    if (!geom || !geom.coordinates) return null;
    if (geom.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
      return { lon: Number(geom.coordinates[0]), lat: Number(geom.coordinates[1]) };
    }
    if (geom.type === 'LineString' && Array.isArray(geom.coordinates[0])) {
      const mid = geom.coordinates[Math.floor(geom.coordinates.length / 2)];
      return { lon: Number(mid[0]), lat: Number(mid[1]) };
    }
    if (geom.type === 'MultiLineString' && Array.isArray(geom.coordinates[0]) && Array.isArray(geom.coordinates[0][0])) {
      const seg = geom.coordinates[0];
      const mid = seg[Math.floor(seg.length / 2)];
      return { lon: Number(mid[0]), lat: Number(mid[1]) };
    }
    return null;
  }

  function normalizeNZTAFeatures(features, refLat, refLon) {
    const byId = new Map();
    (features || []).forEach((ft) => {
      const p = ft.properties || {};
      const pt = extractFeatureCoord(ft.geometry);
      if (!pt || !Number.isFinite(pt.lat) || !Number.isFinite(pt.lon)) return;
      const key = String(p.eventId || p.OBJECTID || `${pt.lat.toFixed(4)}_${pt.lon.toFixed(4)}`);
      if (byId.has(key)) return;
      const distKm = haversineKm(refLat, refLon, pt.lat, pt.lon);
      const impact = String(p.impact || 'Caution').trim();
      const desc = String(p.eventDescription || p.eventType || 'Road Event').trim();
      const loc = String(p.locationArea || p.directLineDistance1 || 'NZ State Highway').trim();
      const isCritical =
        /closed|crash|flood|slip|ice|snow|blocked|washout/i.test(`${impact} ${desc} ${p.eventComments || ''}`);

      byId.set(key, {
        id: key,
        source: 'NZTA',
        eventType: String(p.eventType || 'Road Event').trim(),
        eventDescription: desc,
        impact,
        locationArea: loc,
        eventIsland: String(p.eventIsland || '').trim(),
        comments: String(p.eventComments || '').trim(),
        alternativeRoute: String(p.alternativeRoute || '').trim(),
        expectedResolution: String(p.expectedResolution || '').trim(),
        lat: pt.lat,
        lon: pt.lon,
        distKm,
        severity: isCritical ? 'high' : 'medium'
      });
    });

    return Array.from(byId.values()).sort((a, b) => a.distKm - b.distKm);
  }

  function renderNZTABanner(events) {
    const banner = el('btn-show-road-alerts');
    const textEl = el('nzta-banner-text');
    const actionEl = el('nzta-banner-action');
    const countBadge = el('road-alerts-count');
    const list = events || state.nztaEvents || [];

    const nearby = list.filter((e) => e.distKm <= 120);
    if (countBadge) countBadge.textContent = String(nearby.length || list.length);

    if (!banner || !textEl) return;

    if (nearby.length > 0) {
      const top = nearby[0];
      const distLabel = top.distKm < 1 ? `${Math.round(top.distKm * 1000)}m` : `${top.distKm.toFixed(1)} km`;
      banner.classList.remove('nzta-banner-clear');
      banner.classList.toggle('nzta-banner-critical', top.severity === 'high');
      textEl.textContent = `Live NZTA: ${top.eventDescription} on ${top.locationArea} · ${distLabel}`;
      if (actionEl) actionEl.textContent = nearby.length > 1 ? `View (${nearby.length})` : 'View';
    } else if (list.length > 0) {
      const nearest = list[0];
      banner.classList.add('nzta-banner-clear');
      banner.classList.remove('nzta-banner-critical');
      textEl.textContent = `NZTA Clear nearby · Nearest: ${nearest.locationArea} (${Math.round(nearest.distKm)} km)`;
      if (actionEl) actionEl.textContent = `All (${list.length})`;
    } else {
      banner.classList.add('nzta-banner-clear');
      banner.classList.remove('nzta-banner-critical');
      textEl.textContent = 'Live NZTA Feed Connected · No active highway closures nearby';
      if (actionEl) actionEl.textContent = 'View';
    }
  }

  async function fetchLiveNZTAAlerts(lat, lon) {
    const coords = Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : getCurrentCoords();
    const q0 = `${NZTA_BASE}/0/query?where=status%3D%27Active%27&outFields=${encodeURIComponent(NZTA_FIELDS)}&f=geojson`;
    const q1 = `${NZTA_BASE}/1/query?where=status%3D%27Active%27&outFields=${encodeURIComponent(NZTA_FIELDS)}&f=geojson`;

    try {
      const [r0, r1] = await Promise.all([
        fetch(q0, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { features: [] })).catch(() => ({ features: [] })),
        fetch(q1, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { features: [] })).catch(() => ({ features: [] }))
      ]);
      const combined = [...(r0.features || []), ...(r1.features || [])];
      const normalized = normalizeNZTAFeatures(combined, coords.lat, coords.lon);
      state.nztaEvents = normalized;
      state.lastNztaAt = Date.now();
      try {
        localStorage.setItem(NZTA_CACHE_KEY, JSON.stringify(normalized.slice(0, 80)));
      } catch (_) {}

      renderNZTABanner(normalized);
      if (window.RimReaperMaps && window.RimReaperMaps.renderLiveNZTAEvents) {
        window.RimReaperMaps.renderLiveNZTAEvents(normalized);
      }
      return normalized;
    } catch (_) {
      try {
        const cached = JSON.parse(localStorage.getItem(NZTA_CACHE_KEY) || '[]');
        if (Array.isArray(cached) && cached.length > 0) {
          cached.forEach((ev) => {
            ev.distKm = haversineKm(coords.lat, coords.lon, ev.lat, ev.lon);
          });
          cached.sort((a, b) => a.distKm - b.distKm);
          state.nztaEvents = cached;
          renderNZTABanner(cached);
          if (window.RimReaperMaps && window.RimReaperMaps.renderLiveNZTAEvents) {
            window.RimReaperMaps.renderLiveNZTAEvents(cached);
          }
          return cached;
        }
      } catch (_) {}
      renderNZTABanner([]);
      return [];
    }
  }

  function updateDistancesFromGPS(lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || state.nztaEvents.length === 0) return;
    state.nztaEvents.forEach((ev) => {
      ev.distKm = haversineKm(lat, lon, ev.lat, ev.lon);
    });
    state.nztaEvents.sort((a, b) => a.distKm - b.distKm);
    renderNZTABanner(state.nztaEvents);

    // Trigger spoken + chime alert when approaching within 2.0 km of a real active NZTA road event
    const closest = state.nztaEvents[0];
    if (closest && closest.distKm <= 2.0 && !state.spokenEventIds.has(closest.id)) {
      state.spokenEventIds.add(closest.id);
      const distStr = closest.distKm < 1 ? `${Math.round(closest.distKm * 1000)} metres` : `${closest.distKm.toFixed(1)} kilometres`;
      if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
        window.AudioRadar.speakAnnouncement(
          `Waka Kotahi live alert: ${closest.eventDescription} on ${closest.locationArea} in ${distStr}. ${closest.impact}.`
        );
      }
      if (window.AudioRadar && window.AudioRadar.playChime) {
        window.AudioRadar.playChime(closest.severity === 'high' ? 'danger' : 'warning');
      }
    }
  }

  function openWeatherModal() {
    const modal = el('weather-status-modal');
    if (!modal) return;
    if (!state.weather) {
      fetchLocalWeather();
    } else {
      renderWeatherUI(state.weather);
    }
    modal.classList.add('open');
  }

  function closeWeatherModal() {
    const modal = el('weather-status-modal');
    if (modal) modal.classList.remove('open');
  }

  async function runBootCheck(speakSummary = true) {
    const coords = getCurrentCoords();
    const [weather, events] = await Promise.all([
      fetchLocalWeather(coords.lat, coords.lon, coords.label),
      fetchLiveNZTAAlerts(coords.lat, coords.lon)
    ]);

    const nearbyCount = (events || []).filter((e) => e.distKm <= 120).length;
    if (speakSummary && window.AudioRadar && window.AudioRadar.speakAnnouncement) {
      const parts = [];
      if (weather) {
        parts.push(`Local weather ${Math.round(weather.tempC)} degrees, ${weather.label}. ${weather.surface}.`);
      }
      if (nearbyCount > 0) {
        parts.push(`${nearbyCount} live Waka Kotahi road ${nearbyCount === 1 ? 'alert' : 'alerts'} within 120 kilometres.`);
      } else {
        parts.push('Waka Kotahi highways clear nearby.');
      }
      if (parts.length > 0) {
        window.AudioRadar.speakAnnouncement(parts.join(' '));
      }
    }

    if (!state.refreshInterval) {
      state.refreshInterval = setInterval(() => {
        const c = getCurrentCoords();
        fetchLocalWeather(c.lat, c.lon, c.label);
        fetchLiveNZTAAlerts(c.lat, c.lon);
      }, 300000);
    }

    return { weather, events };
  }

  function getLiveNZTAEvents() {
    return state.nztaEvents || [];
  }

  function getWeather() {
    return state.weather;
  }

  return {
    fetchLocalWeather,
    fetchLiveNZTAAlerts,
    updateDistancesFromGPS,
    runBootCheck,
    openWeatherModal,
    closeWeatherModal,
    getLiveNZTAEvents,
    getWeather,
    renderNZTABanner
  };
})();
