/**
 * Rim-Reaper-NZ — Geolocation, Reaction-Time Lookback, NZ Left-Hand Lane Engine & Corridor Scanner
 */

window.GeoLaneEngine = (function () {
  const VEHICLE_PROFILES = {
    Car: { name: 'Standard Passenger Car', gThreshold: 2.2, lookbackSec: 1.75 },
    '4WD/Ute': { name: '4WD / Dual-Cab Ute', gThreshold: 2.6, lookbackSec: 1.75 },
    'Motorcycle/EV': { name: 'Motorcycle / Low-Profile EV', gThreshold: 1.7, lookbackSec: 1.5 },
    'Heavy Truck': { name: 'Heavy Freight Truck / Campervan', gThreshold: 2.9, lookbackSec: 2.0 }
  };

  let currentProfile = 'Car';
  let gravelSuppression = false;
  let holidayPreset = false;
  let batterySaver = false;
  let watchId = null;
  let simTimer = null;
  let lastAutoBumpTime = 0;
  let chatterTimestamps = [];

  // Default telemetry state — positioned directly on Daniels Road, Redwood, Christchurch
  const state = {
    lat: -43.478316,
    lon: 172.617595,
    speedKmh: 0,
    heading: 92,
    cardinal: 'E',
    altitudeM: 18,
    accuracyM: 3.5,
    gForceZ: 1.0,
    wheelTrack: 'Center Lane',
    roadName: 'Daniels Road, Redwood, Christchurch',
    placeLabel: 'Daniels Road, Redwood, Christchurch',
    locationSource: 'Default (Daniels Rd)',
    hasRealGps: false,
    hasIpGps: false,
    speedLimitKmh: 50,
    isMoving: false,
    isSimulating: false,
    activeRoutePath: null
  };

  const recentLogTimestamps = new Map(); // id -> timestamp for 5-minute grace period

  function toRad(deg) {
    return (deg * Math.PI) / 180;
  }

  function toDeg(rad) {
    return (rad * 180) / Math.PI;
  }

  function computeBearing(lat1, lon1, lat2, lon2) {
    const φ1 = toRad(lat1);
    const φ2 = toRad(lat2);
    const Δλ = toRad(lon2 - lon1);
    const y = Math.sin(Δλ) * Math.cos(φ2);
    const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
    const θ = Math.atan2(y, x);
    return (toDeg(θ) + 360) % 360;
  }

  function headingToCardinal(deg) {
    const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    return dirs[Math.round(((deg % 360) / 22.5)) % 16];
  }

  function angleDiff(a, b) {
    return Math.abs(((a - b + 540) % 360) - 180);
  }

  /**
   * Reaction-Time Lookback Backtracking + NZ Keep-Left Lateral Vector Offset
   * Offsets logged GPS coordinate backward along travel heading by (speed * lookbackSec)
   * and shifts 1.8m left of road centerline for New Zealand Left-Hand Lane accuracy.
   */
  function computeBacktrackedLeftLanePosition(lat, lon, speedKmh, headingDeg) {
    const profile = VEHICLE_PROFILES[currentProfile] || VEHICLE_PROFILES.Car;
    const speedMs = Math.max(0, speedKmh / 3.6);
    const backtrackMeters = speedMs * profile.lookbackSec;

    // Reverse heading for backtrack
    const reverseRad = toRad((headingDeg + 180) % 360);
    // Left-hand lane lateral offset (-90 deg from forward heading in NZ)
    const leftLateralRad = toRad((headingDeg + 270) % 360);
    const leftOffsetMeters = 1.85;

    const metersPerDegLat = 111320;
    const metersPerDegLon = 111320 * Math.cos(toRad(lat));

    const dLatBack = (backtrackMeters * Math.cos(reverseRad)) / metersPerDegLat;
    const dLonBack = (backtrackMeters * Math.sin(reverseRad)) / metersPerDegLon;

    const dLatLeft = (leftOffsetMeters * Math.cos(leftLateralRad)) / metersPerDegLat;
    const dLonLeft = (leftOffsetMeters * Math.sin(leftLateralRad)) / metersPerDegLon;

    return {
      lat: Number((lat + dLatBack + dLatLeft).toFixed(6)),
      lon: Number((lon + dLonBack + dLonLeft).toFixed(6)),
      backtrackMeters: Number(backtrackMeters.toFixed(1)),
      laneSide: `${headingToCardinal(headingDeg)}-Bound Left-Hand Lane (LHL)`
    };
  }

  /**
   * Speed-Relative Proximity Profile (On Foot / Walking vs Urban vs Highway)
   * Scales alert & sonar lead distance cleanly whether walking past neighbour houses or driving 100 km/h.
   */
  function getProximityProfile(speedKmh = state.speedKmh) {
    const spd = Math.max(0, Number(speedKmh || 0));
    if (spd < 15) {
      return {
        mode: 'WALK',
        label: 'Walk Mode',
        sonarRangeM: 45,
        alertRangeM: 60,
        impactM: 12,
        passByM: 8,
        omnidirectional: true
      };
    }
    if (spd < 65) {
      const sonar = Math.round(100 + (spd - 15) * 2.2);
      return {
        mode: 'URBAN',
        label: 'Urban',
        sonarRangeM: sonar,
        alertRangeM: Math.round(sonar * 1.4),
        impactM: 45,
        passByM: 28,
        omnidirectional: false
      };
    }
    const sonar = Math.min(380, Math.round(210 + (spd - 65) * 3.8));
    return {
      mode: 'HIGHWAY',
      label: 'Highway',
      sonarRangeM: sonar,
      alertRangeM: Math.round(sonar * 1.4),
      impactM: 90,
      passByM: 42,
      omnidirectional: false
    };
  }

  /**
   * Scan ahead for approaching potholes relative to current speed (Walking 360° vs Driving Cone)
   * - Walk Test potholes bypass the 5-minute grace period so walking past neighbours' houses alerts immediately
   * - Groups 3+ potholes within 50m into a "Swiss Cheese Corridor" alert
   */
  function scanApproachingHazards(hazards) {
    const now = Date.now();
    const gracePeriodMs = 5 * 60 * 1000;
    const profile = getProximityProfile(state.speedKmh);
    const maxScanDist = Math.max(profile.alertRangeM + 100, profile.mode === 'WALK' ? 120 : 1200);
    const matches = [];

    for (const h of hazards) {
      if (h.status === 'Fixed' || h.status === 'Archived (90d Stale)') continue;

      const isWalkTest = Boolean(h.isWalkTest || (h.notes && String(h.notes).includes('Walk Test')));

      // 5-minute grace period check (bypassed for Walk Test potholes so instant walking tests work!)
      if (!isWalkTest) {
        const recentLogged = recentLogTimestamps.get(h.id);
        if (recentLogged && now - recentLogged < gracePeriodMs) continue;
        if (now - h.timestamp < gracePeriodMs && h.confirmations <= 1) continue;
      }

      const distM = window.NZ_DATA.haversineMeters(state.lat, state.lon, h.lat, h.lon);
      if (distM > maxScanDist) continue;

      const bearingToHazard = computeBearing(state.lat, state.lon, h.lat, h.lon);

      // In Walk Mode (<15 km/h) or for Walk Test pins, scan 360° omnidirectionally so footpath compass noise never blocks alerts
      if (!profile.omnidirectional && !isWalkTest) {
        const headingDelta = angleDiff(state.heading, Number(h.heading || 0));
        if (headingDelta > 50) continue;

        const aheadDelta = angleDiff(state.heading, bearingToHazard);
        if (aheadDelta > 80 && distM > 25) continue;
      }

      matches.push(Object.assign({}, h, { distanceM: Math.round(distM), bearingToHazard, isWalkTest }));
    }

    matches.sort((a, b) => a.distanceM - b.distanceM);

    // Check for Swiss-Cheese Pothole Cluster (3+ potholes within 50m of nearest hazard)
    let isCluster = false;
    let clusterCount = 0;
    if (matches.length >= 3) {
      const lead = matches[0];
      const nearby = matches.filter(
        (m) => window.NZ_DATA.haversineMeters(lead.lat, lead.lon, m.lat, m.lon) <= 55
      );
      if (nearby.length >= 3) {
        isCluster = true;
        clusterCount = nearby.length;
      }
    }

    return {
      nearest: matches[0] || null,
      approachingList: matches,
      isCluster,
      clusterCount,
      profile
    };
  }

  /**
   * Scan a Trip Route Corridor between two NZ towns/coordinates (250m corridor buffer along segment)
   */
  function scanTripCorridor(origin, destination, allHazards) {
    const totalDistKm = Number(
      (window.NZ_DATA.haversineMeters(origin.lat, origin.lon, destination.lat, destination.lon) / 1000).toFixed(1)
    );
    const routeBearing = computeBearing(origin.lat, origin.lon, destination.lat, destination.lon);

    // Point-to-segment distance check across 40 interpolated corridor steps
    const corridorHazards = [];
    for (const h of allHazards) {
      if (h.status === 'Fixed') continue;
      let minCorridorDistM = Infinity;
      const steps = 40;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const pLat = origin.lat + (destination.lat - origin.lat) * t;
        const pLon = origin.lon + (destination.lon - origin.lon) * t;
        const d = window.NZ_DATA.haversineMeters(pLat, pLon, h.lat, h.lon);
        if (d < minCorridorDistM) minCorridorDistM = d;
      }
      // Include hazards within 18km of straight-line corridor for winding NZ State Highways
      if (minCorridorDistM <= 18000) {
        corridorHazards.push(Object.assign({}, h, { corridorOffsetM: Math.round(minCorridorDistM) }));
      }
    }

    const rimBenders = corridorHazards.filter((h) => h.severity === 'Rim Bender').length;
    const slips = corridorHazards.filter((h) => h.hazardType && h.hazardType.includes('Slip')).length;
    const wetHazards = corridorHazards.filter((h) => h.wetWeatherRisk).length;

    let swissCheeseZones = 0;
    const visitedClusterIds = new Set();
    for (const h of corridorHazards) {
      if (visitedClusterIds.has(h.id)) continue;
      const cluster = corridorHazards.filter(
        (m) => window.NZ_DATA.haversineMeters(h.lat, h.lon, m.lat, m.lon) <= 55
      );
      if (cluster.length >= 3) {
        swissCheeseZones++;
        cluster.forEach((c) => visitedClusterIds.add(c.id));
      }
    }

    return {
      origin,
      destination,
      totalDistKm,
      routeBearing: Math.round(routeBearing),
      cardinal: headingToCardinal(routeBearing),
      corridorHazards,
      rimBenders,
      slips,
      wetHazards,
      swissCheeseZones
    };
  }

  let wakeLockSentinel = null;
  let telemetryCallback = null;
  let autoBumpCallback = null;
  let motionListenersAttached = false;

  async function acquireWakeLock() {
    if ('wakeLock' in navigator) {
      try {
        wakeLockSentinel = await navigator.wakeLock.request('screen');
        state.wakeLockActive = true;
      } catch (e) {
        state.wakeLockActive = false;
      }
    }
  }

  function attachMotionAndCompassListeners() {
    if (motionListenersAttached) return;
    motionListenersAttached = true;

    if (typeof window.DeviceMotionEvent !== 'undefined') {
      window.addEventListener('devicemotion', (event) => {
        const acc = event.accelerationIncludingGravity;
        if (!acc) return;
        const totalG = Math.sqrt((acc.x || 0) ** 2 + (acc.y || 0) ** 2 + (acc.z || 0) ** 2) / 9.81;
        state.gForceZ = Number(totalG.toFixed(2));

        if (Math.abs(acc.x || 0) > 2.2) {
          state.wheelTrack = (acc.x || 0) < 0 ? 'Left Wheel Track (Verge Side)' : 'Right Wheel Track (Centerline Side)';
        }

        const now = Date.now();
        // Automatic unsealed gravel vibration detector (>12 medium oscillations within 1.5s)
        if (totalG >= 1.35 && totalG < 2.2) {
          chatterTimestamps.push(now);
          chatterTimestamps = chatterTimestamps.filter((ts) => now - ts < 1500);
        }
        const autoGravelDetected = chatterTimestamps.length > 14;

        const profile = VEHICLE_PROFILES[currentProfile] || VEHICLE_PROFILES.Car;
        const threshold = holidayPreset ? profile.gThreshold * 0.85 : profile.gThreshold;

        if (
          !gravelSuppression &&
          !autoGravelDetected &&
          state.speedKmh >= 15 &&
          totalG >= threshold &&
          now - lastAutoBumpTime >= 2500
        ) {
          lastAutoBumpTime = now;
          if (typeof autoBumpCallback === 'function') {
            autoBumpCallback(state.gForceZ, state.wheelTrack);
          }
        }
      });
    }

    if (typeof window.DeviceOrientationEvent !== 'undefined') {
      let lastCompassEmitAt = 0;
      window.addEventListener('deviceorientation', (event) => {
        // Never fight GPS/route heading or fire at 60fps while stationary (prevents Android map jerking!)
        if (state.isSimulating || state.hasRealGps || state.speedKmh >= 5) return;
        const now = Date.now();
        if (now - lastCompassEmitAt < 900) return;
        let compass = null;
        if (typeof event.webkitCompassHeading === 'number') {
          compass = event.webkitCompassHeading;
        } else if (typeof event.alpha === 'number' && event.absolute === true) {
          compass = (360 - event.alpha) % 360;
        }
        if (compass !== null && !isNaN(compass)) {
          const delta = Math.abs((((compass - state.heading) + 540) % 360) - 180);
          if (delta >= 18) {
            lastCompassEmitAt = now;
            state.heading = Math.round(smoothAngle(state.heading, compass, 0.25));
            state.cardinal = headingToCardinal(state.heading);
            if (typeof telemetryCallback === 'function') telemetryCallback(state);
          }
        }
      });
    }
  }

  /**
   * Explicitly request iOS/Android Accelerometer, Gyroscope, Compass & Screen Wake Lock permissions
   * Must be invoked inside a user tap handler (e.g. Splash Screen Power-On or Locate Me button)
   */
  async function requestMobileHardwarePermissions() {
    await acquireWakeLock();
    try {
      if (
        typeof window.DeviceMotionEvent !== 'undefined' &&
        typeof window.DeviceMotionEvent.requestPermission === 'function'
      ) {
        await window.DeviceMotionEvent.requestPermission();
      }
    } catch (e) {}

    try {
      if (
        typeof window.DeviceOrientationEvent !== 'undefined' &&
        typeof window.DeviceOrientationEvent.requestPermission === 'function'
      ) {
        await window.DeviceOrientationEvent.requestPermission();
      }
    } catch (e) {}

    attachMotionAndCompassListeners();
  }

  let lastReverseGeoLat = 0;
  let lastReverseGeoLon = 0;

  async function reverseGeocodeLocation(lat, lon) {
    if (window.NZ_DATA.haversineMeters(lastReverseGeoLat, lastReverseGeoLon, lat, lon) < 35 && state.placeLabel !== 'Locating Device...') {
      return;
    }
    lastReverseGeoLat = lat;
    lastReverseGeoLon = lon;

    try {
      const resp = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=18&addressdetails=1`,
        { headers: { Accept: 'application/json' } }
      );
      if (!resp.ok) return;
      const data = await resp.json();
      if (data && data.address) {
        const a = data.address;
        const road = a.road || a.pedestrian || a.highway || a.residential || a.suburb || '';
        const suburb = a.suburb || a.neighbourhood || a.village || a.town || '';
        const city = a.city || a.town || a.county || a.state_district || a.state || 'New Zealand';
        const parts = [road, suburb, city].filter((p, idx, arr) => p && arr.indexOf(p) === idx);
        if (parts.length > 0) {
          state.placeLabel = parts.join(', ');
          state.roadName = road ? `${road} (${city})` : parts.join(', ');
          if (typeof telemetryCallback === 'function') telemetryCallback(state);
        }
      }
    } catch (e) {}
  }

  async function fetchIpLocationFallback() {
    if (state.hasRealGps || state.isSimulating) return state;

    const providers = [
      async () => {
        const r = await fetch('https://ipwho.is/');
        const j = await r.json();
        if (j && j.success !== false && typeof j.latitude === 'number') {
          return { lat: j.latitude, lon: j.longitude, city: j.city, region: j.region };
        }
        return null;
      },
      async () => {
        const r = await fetch('https://get.geojs.io/v1/ip/geo.json');
        const j = await r.json();
        if (j && j.latitude && j.longitude) {
          return { lat: parseFloat(j.latitude), lon: parseFloat(j.longitude), city: j.city, region: j.region };
        }
        return null;
      },
      async () => {
        const r = await fetch('https://ipapi.co/json/');
        const j = await r.json();
        if (j && typeof j.latitude === 'number') {
          return { lat: j.latitude, lon: j.longitude, city: j.city, region: j.region };
        }
        return null;
      }
    ];

    for (const fn of providers) {
      try {
        const loc = await fn();
        if (loc && !isNaN(loc.lat) && !isNaN(loc.lon)) {
          if (state.hasRealGps) return state;
          state.lat = Number(loc.lat.toFixed(6));
          state.lon = Number(loc.lon.toFixed(6));
          state.hasIpGps = true;
          state.locationSource = 'Network';
          state.accuracyM = 25.0;
          const juris = window.NZ_DATA.resolveJurisdiction(state.lat, state.lon);
          const cityStr = [loc.city, loc.region].filter(Boolean).join(', ');
          state.placeLabel = cityStr || juris.council.name;
          state.roadName = cityStr ? `${cityStr} (${juris.council.name})` : `${juris.council.name} Road Corridor`;
          if (typeof telemetryCallback === 'function') telemetryCallback(state);
          reverseGeocodeLocation(state.lat, state.lon);
          return state;
        }
      } catch (e) {}
    }
    return null;
  }

  let lastRoadSnapTime = 0;
  let lastSnappedRoadPoint = null;
  let lastHeadingFixLat = null;
  let lastHeadingFixLon = null;

  function smoothAngle(prevDeg, nextDeg, alpha = 0.24) {
    const diff = (((nextDeg - prevDeg) + 540) % 360) - 180;
    return (prevDeg + diff * alpha + 360) % 360;
  }

  /**
   * Mathematically project a GPS coordinate onto the closest point along a real road polyline,
   * returning snapped [lat, lon], distance in meters, and exact road segment bearing.
   */
  function snapPointToPolyline(lat, lon, path) {
    if (!Array.isArray(path) || path.length < 2) return null;
    const cosLat = Math.cos(toRad(lat));
    let bestDistM = Infinity;
    let bestLat = lat;
    let bestLon = lon;
    let bestBearing = state.heading;

    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i];
      const b = path[i + 1];
      const ax = a[1] * cosLat;
      const ay = a[0];
      const bx = b[1] * cosLat;
      const by = b[0];
      const px = lon * cosLat;
      const py = lat;

      const dx = bx - ax;
      const dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      let t = lenSq > 0 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
      t = Math.max(0, Math.min(1, t));

      const projLat = a[0] + (b[0] - a[0]) * t;
      const projLon = a[1] + (b[1] - a[1]) * t;
      const dM = window.NZ_DATA.haversineMeters(lat, lon, projLat, projLon);
      if (dM < bestDistM) {
        bestDistM = dM;
        bestLat = projLat;
        bestLon = projLon;
        bestBearing = computeBearing(a[0], a[1], b[0], b[1]);
      }
    }

    return { lat: bestLat, lon: bestLon, distM: bestDistM, bearing: bestBearing };
  }

  const recentGpsTrack = [];
  let matchedRoadPolyline = null;
  let matchedRoadUpdatedAt = 0;

  function applySnappedRoadName(rawRoadName) {
    const clean = String(rawRoadName || '').trim();
    if (!clean) return;
    state.roadName = clean;
    if (state.placeLabel && state.placeLabel.includes(',')) {
      const parts = state.placeLabel.split(',').map((s) => s.trim()).filter(Boolean);
      const areaSuffix = parts.length > 1 ? parts.slice(1).join(', ') : '';
      state.placeLabel = areaSuffix && !clean.toLowerCase().includes(parts[1].toLowerCase()) ? `${clean}, ${areaSuffix}` : clean;
    } else {
      state.placeLabel = clean;
    }
  }

  async function snapGpsToRoad(lat, lon) {
    const now = Date.now();
    if (now - lastRoadSnapTime < 1400) return;
    lastRoadSnapTime = now;
    if (state.isSimulating) return;

    // 1. Prefer OSRM Map-Matching along recent GPS breadcrumb trace when moving (true real-road trajectory lock)
    if (recentGpsTrack.length >= 2) {
      try {
        const pts = recentGpsTrack.slice(-5);
        const coordStr = pts.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
        const radStr = pts.map((p) => Math.max(12, Math.min(45, Math.round(p.acc || 20)))).join(';');
        const mResp = await fetch(
          `https://router.project-osrm.org/match/v1/driving/${coordStr}?overview=full&geometries=geojson&radiuses=${radStr}&gaps=ignore`
        );
        if (mResp.ok) {
          const mData = await mResp.json();
          if (mData && mData.code === 'Ok' && Array.isArray(mData.matchings) && mData.matchings.length > 0) {
            const bestMatch = mData.matchings[0];
            if (bestMatch.geometry && Array.isArray(bestMatch.geometry.coordinates) && bestMatch.geometry.coordinates.length >= 2) {
              matchedRoadPolyline = bestMatch.geometry.coordinates.map((c) => [c[1], c[0]]);
              matchedRoadUpdatedAt = Date.now();
            }
            const tps = (mData.tracepoints || []).filter(Boolean);
            const lastTp = tps[tps.length - 1];
            if (lastTp && lastTp.location) {
              const [snappedLon, snappedLat] = lastTp.location;
              const dist = window.NZ_DATA.haversineMeters(lat, lon, snappedLat, snappedLon);
              if (dist <= 85 && !state.isSimulating) {
                lastSnappedRoadPoint = {
                  lat: Number(snappedLat.toFixed(6)),
                  lon: Number(snappedLon.toFixed(6)),
                  name: lastTp.name || '',
                  ts: Date.now()
                };
                state.lat = lastSnappedRoadPoint.lat;
                state.lon = lastSnappedRoadPoint.lon;
                if (matchedRoadPolyline) {
                  const seg = snapPointToPolyline(state.lat, state.lon, matchedRoadPolyline);
                  if (seg && seg.distM <= 45 && Number.isFinite(seg.bearing)) {
                    state.heading = Math.round(seg.bearing);
                    state.cardinal = headingToCardinal(state.heading);
                  }
                }
                if (lastSnappedRoadPoint.name) applySnappedRoadName(lastSnappedRoadPoint.name);
                if (typeof telemetryCallback === 'function') telemetryCallback(state);
                return;
              }
            }
          }
        }
      } catch (e) {}
    }

    // 2. Fallback / Stationary: OSRM Nearest (prefer closest named street over unnamed driveways)
    try {
      const resp = await fetch(`https://router.project-osrm.org/nearest/v1/driving/${lon},${lat}?number=3`);
      if (!resp.ok) return;
      const data = await resp.json();
      if (data && Array.isArray(data.waypoints) && data.waypoints.length > 0) {
        const named = data.waypoints.find((w) => w && w.name && w.distance <= 35);
        const wp = named || data.waypoints[0];
        if (wp && wp.location) {
          const [snappedLon, snappedLat] = wp.location;
          const dist = window.NZ_DATA.haversineMeters(lat, lon, snappedLat, snappedLon);
          if (dist <= 85 && !state.isSimulating) {
            lastSnappedRoadPoint = {
              lat: Number(snappedLat.toFixed(6)),
              lon: Number(snappedLon.toFixed(6)),
              name: wp.name || '',
              ts: Date.now()
            };
            state.lat = lastSnappedRoadPoint.lat;
            state.lon = lastSnappedRoadPoint.lon;
            if (lastSnappedRoadPoint.name) applySnappedRoadName(lastSnappedRoadPoint.name);
            if (typeof telemetryCallback === 'function') telemetryCallback(state);
          }
        }
      }
    } catch (e) {}
  }

  function applyGpsPosition(pos) {
    const rawLat = Number(pos.coords.latitude.toFixed(6));
    const rawLon = Number(pos.coords.longitude.toFixed(6));
    const accuracy = Number((pos.coords.accuracy || 6.0).toFixed(1));
    const rawSpeedKmh = pos.coords.speed !== null && !isNaN(pos.coords.speed) && pos.coords.speed >= 0 ? pos.coords.speed * 3.6 : 0;

    // 1. Reject noisy low-accuracy spikes once we already hold a clean GPS fix
    if (state.hasRealGps && accuracy > 45) {
      return;
    }

    const prevLat = state.lat;
    const prevLon = state.lon;
    const distFromCurrent = state.hasRealGps ? window.NZ_DATA.haversineMeters(prevLat, prevLon, rawLat, rawLon) : Infinity;

    // 2. Stationary deadband: eliminate indoor/parked GPS jitter completely
    if (state.hasRealGps && rawSpeedKmh < 3.5 && distFromCurrent < 7.5) {
      state.accuracyM = accuracy;
      state.speedKmh = 0;
      state.isMoving = false;
      return;
    }

    // Track GPS breadcrumb trail for OSRM real-road map matching
    const prevTrack = recentGpsTrack[recentGpsTrack.length - 1];
    if (!prevTrack || window.NZ_DATA.haversineMeters(prevTrack.lat, prevTrack.lon, rawLat, rawLon) >= 6) {
      recentGpsTrack.push({ lat: rawLat, lon: rawLon, acc: accuracy, ts: Date.now() });
      if (recentGpsTrack.length > 6) recentGpsTrack.shift();
    }

    // 3. Smooth EMA position filter (instant lock on first GPS fix or >120m jump)
    let nextLat = rawLat;
    let nextLon = rawLon;
    if (state.hasRealGps && distFromCurrent < 120) {
      const posAlpha = rawSpeedKmh >= 25 ? 0.65 : 0.42;
      nextLat = prevLat + (rawLat - prevLat) * posAlpha;
      nextLon = prevLon + (rawLon - prevLon) * posAlpha;
    }

    // 4. Strict real-road locking: active route polyline -> OSRM matched road polyline -> last snapped road point
    let roadLockedBearing = null;
    if (Array.isArray(state.activeRoutePath) && state.activeRoutePath.length >= 2) {
      const snapped = snapPointToPolyline(nextLat, nextLon, state.activeRoutePath);
      if (snapped && snapped.distM <= 95) {
        nextLat = snapped.lat;
        nextLon = snapped.lon;
        roadLockedBearing = snapped.bearing;
      }
    } else if (matchedRoadPolyline && Date.now() - matchedRoadUpdatedAt < 12000) {
      const snapped = snapPointToPolyline(nextLat, nextLon, matchedRoadPolyline);
      if (snapped && snapped.distM <= 55) {
        nextLat = snapped.lat;
        nextLon = snapped.lon;
        roadLockedBearing = snapped.bearing;
      }
    } else if (lastSnappedRoadPoint && Date.now() - lastSnappedRoadPoint.ts < 5000) {
      const dRoad = window.NZ_DATA.haversineMeters(nextLat, nextLon, lastSnappedRoadPoint.lat, lastSnappedRoadPoint.lon);
      if (dRoad <= 35) {
        nextLat = lastSnappedRoadPoint.lat;
        nextLon = lastSnappedRoadPoint.lon;
      }
    }

    state.lat = Number(nextLat.toFixed(6));
    state.lon = Number(nextLon.toFixed(6));
    state.accuracyM = accuracy;
    state.altitudeM = pos.coords.altitude ? Math.round(pos.coords.altitude) : state.altitudeM;
    state.hasRealGps = true;
    state.locationSource = 'GPS';

    // Smooth speed readout to prevent 0/4/1/0 flicker
    state.speedKmh = rawSpeedKmh < 2.5 ? 0 : Math.round(state.speedKmh * 0.35 + rawSpeedKmh * 0.65);
    state.isMoving = state.speedKmh > 10;

    // 5. Hysteresis + circular EMA heading smoothing (prevents 3D map spinning/jerking)
    if (roadLockedBearing !== null && state.speedKmh >= 4) {
      state.heading = Math.round(smoothAngle(state.heading, roadLockedBearing, 0.32));
    } else if (state.speedKmh >= 5) {
      if (pos.coords.heading !== null && !isNaN(pos.coords.heading) && pos.coords.heading >= 0) {
        state.heading = Math.round(smoothAngle(state.heading, pos.coords.heading, 0.25));
      } else if (
        lastHeadingFixLat !== null &&
        window.NZ_DATA.haversineMeters(lastHeadingFixLat, lastHeadingFixLon, state.lat, state.lon) >= 5
      ) {
        const course = computeBearing(lastHeadingFixLat, lastHeadingFixLon, state.lat, state.lon);
        state.heading = Math.round(smoothAngle(state.heading, course, 0.25));
        lastHeadingFixLat = state.lat;
        lastHeadingFixLon = state.lon;
      }
    }
    if (lastHeadingFixLat === null) {
      lastHeadingFixLat = state.lat;
      lastHeadingFixLon = state.lon;
    }
    state.cardinal = headingToCardinal(state.heading);

    const juris = window.NZ_DATA.resolveJurisdiction(state.lat, state.lon);
    if (!state.placeLabel || state.placeLabel === 'Locating Device...' || state.placeLabel === '1 Daniels Road, Redwood, Christchurch') {
      state.roadName = juris.isStateHighway
        ? `${juris.highwayCode} (${juris.council.name})`
        : `${juris.council.name} Road Corridor`;
      state.placeLabel = state.roadName;
    }

    // Always run real-road OSRM map-matching unless already strictly locked onto an active OSRM route
    if (!roadLockedBearing) {
      snapGpsToRoad(rawLat, rawLon);
    }
    reverseGeocodeLocation(state.lat, state.lon);
    if (typeof telemetryCallback === 'function') telemetryCallback(state);
  }

  function clearActiveJourneyRoute() {
    state.activeRoutePath = null;
    state.journeyOrigin = null;
    state.journeyDestination = null;
    if (typeof telemetryCallback === 'function') telemetryCallback(state);
  }

  function setActiveJourneyRoute(routeCoords, origin, destination) {
    if (!Array.isArray(routeCoords) || routeCoords.length < 2) return false;
    state.activeRoutePath = routeCoords;
    state.journeyOrigin = origin ? origin.name : null;
    state.journeyDestination = destination ? destination.name : null;
    // If not currently moving on live GPS, position car cleanly at the route start locked on the road
    if (!state.hasRealGps || state.speedKmh < 5) {
      state.lat = Number(routeCoords[0][0].toFixed(6));
      state.lon = Number(routeCoords[0][1].toFixed(6));
      state.heading = Math.round(
        computeBearing(routeCoords[0][0], routeCoords[0][1], routeCoords[1][0], routeCoords[1][1])
      );
      state.cardinal = headingToCardinal(state.heading);
    }
    if (origin && destination) {
      state.placeLabel = `${origin.name} → ${destination.name}`;
      state.roadName = `${origin.name} → ${destination.name}`;
    }
    if (typeof telemetryCallback === 'function') telemetryCallback(state);
    return true;
  }

  function startSensors(onTelemetryChange, onAutoBumpDetected) {
    telemetryCallback = onTelemetryChange;
    autoBumpCallback = onAutoBumpDetected;
    attachMotionAndCompassListeners();
    state.activeRoutePath = null;

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        acquireWakeLock();
      }
    });

    // Watch live hardware GPS when available; preserve 1 Daniels Road, Christchurch as default starting point
    if ('geolocation' in navigator && window.isSecureContext) {
      try {
        if (watchId !== null) navigator.geolocation.clearWatch(watchId);
        watchId = navigator.geolocation.watchPosition(
          (pos) => {
            if (state.isSimulating) return;
            applyGpsPosition(pos);
          },
          () => {},
          { enableHighAccuracy: true, maximumAge: 2000, timeout: 8000 }
        );
      } catch (e) {}
    }
  }

  /**
   * Auto-Locate & 1-Tap Real Device Location Lock ("📍 MY GPS")
   * 1. Attempts High-Accuracy Hardware GPS
   * 2. Falls back to Fast Wi-Fi/Cell Geolocation if indoor satellite fix times out
   * 3. Falls back to Multi-Provider Network/IP Geolocation if on plain HTTP LAN or permission blocked
   */
  function locateMeNow(callback) {
    requestMobileHardwarePermissions();

    const onSuccess = (pos) => {
      if (simTimer) {
        clearInterval(simTimer);
        simTimer = null;
        state.isSimulating = false;
      }
      applyGpsPosition(pos);
      if (callback) callback({ ok: true, isIpFallback: false, state });
    };

    const runNetworkFallback = async (errMsg) => {
      const ipState = await fetchIpLocationFallback();
      if (ipState) {
        if (callback) {
          callback({
            ok: true,
            isIpFallback: true,
            httpsRequired: !window.isSecureContext,
            state
          });
        }
      } else if (callback) {
        callback({
          ok: false,
          httpsRequired: !window.isSecureContext,
          message: errMsg || 'Unable to determine device location'
        });
      }
    };

    if (!('geolocation' in navigator) || !window.isSecureContext) {
      runNetworkFallback('Using Network Location (Switch to HTTPS for Satellite GPS)');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      onSuccess,
      () => {
        // Retry with low-accuracy / Wi-Fi / cached fix for instant indoor lock
        navigator.geolocation.getCurrentPosition(
          onSuccess,
          (err2) => {
            runNetworkFallback(err2 ? err2.message : 'GPS signal unavailable');
          },
          { enableHighAccuracy: false, maximumAge: 120000, timeout: 4000 }
        );
      },
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 4000 }
    );
  }

  function isFakeDataDisabled() {
    return typeof window.RimReaperDB !== 'undefined' && window.RimReaperDB.isFakeDataDisabled
      ? window.RimReaperDB.isFakeDataDisabled()
      : localStorage.getItem('rim_reaper_no_fake_data') === 'true';
  }

  function setNoFakeDataMode(disabled) {
    if (disabled) {
      if (simTimer) {
        clearInterval(simTimer);
        simTimer = null;
      }
      state.isSimulating = false;
      if (!state.hasRealGps) {
        state.speedKmh = 0;
        state.isMoving = false;
        state.roadName = 'Awaiting Live GPS Signal...';
        state.placeLabel = 'Searching GPS Satellites...';
      }
    }
    if (typeof telemetryCallback === 'function') telemetryCallback(state);
  }

  /**
   * Built-In NZ Road-Locked Highway Telemetry Simulator
   * Traverses real OpenStreetMap / OSRM road polylines segment-by-segment so the vehicle marker
   * strictly stays on the road network like a real car.
   */
  function toggleDriveSimulation(corridorKey = 'CHCH-DANIELS', onTick) {
    if (simTimer) {
      clearInterval(simTimer);
      simTimer = null;
      state.isSimulating = false;
      state.speedKmh = 0;
      state.isMoving = false;
      if (typeof onTick === 'function') onTick(state);
      return false;
    }

    if (isFakeDataDisabled()) {
      state.isSimulating = false;
      state.speedKmh = 0;
      state.isMoving = false;
      if (typeof onTick === 'function') onTick(state);
      return false;
    }

    const presets = {
      'CHCH-DANIELS': {
        lat: -43.478197,
        lon: 172.617501,
        heading: 38,
        speed: 50,
        roadName: '1 Daniels Road → Main North Rd, Christchurch',
        limit: 50
      },
      'WAIMATE-TOWN': {
        lat: -44.7335,
        lon: 171.0468,
        heading: 102,
        speed: 86,
        roadName: 'Waimate (Queen St) → SH82 Studholme → SH1 Makikihi',
        limit: 100
      },
      'WAIMATE-SH82': {
        lat: -44.7335,
        lon: 171.0468,
        heading: 240,
        speed: 92,
        roadName: 'SH82 Waimate → Waihao Downs → Ikawai → Kurow',
        limit: 100
      },
      'SH1-DOME': { lat: -36.3815, lon: 174.6373, heading: 345, speed: 94, roadName: 'SH1 Dome Valley (Northbound)', limit: 100 },
      'SH1-DESERT': { lat: -39.2702, lon: 175.7377, heading: 185, speed: 98, roadName: 'SH1 Desert Road (Southbound)', limit: 100 },
      'SH73-OTIRA': { lat: -42.9109, lon: 171.5595, heading: 280, speed: 78, roadName: 'SH73 Otira Viaduct (Westbound)', limit: 80 },
      'SH2-REMUTAKA': { lat: -41.1140, lon: 175.2183, heading: 60, speed: 65, roadName: 'SH2 Remutaka Hill (Eastbound)', limit: 80 }
    };

    const chosen = presets[corridorKey] || presets['CHCH-DANIELS'];
    const roadPath =
      window.NZ_ROAD_ROUTES && Array.isArray(window.NZ_ROAD_ROUTES[corridorKey]) && window.NZ_ROAD_ROUTES[corridorKey].length >= 2
        ? window.NZ_ROAD_ROUTES[corridorKey]
        : null;

    let segIdx = 0;
    let segDistM = 0;

    if (roadPath) {
      state.lat = roadPath[0][0];
      state.lon = roadPath[0][1];
      state.heading = Math.round(computeBearing(roadPath[0][0], roadPath[0][1], roadPath[1][0], roadPath[1][1]));
      state.activeRoutePath = roadPath;
    } else {
      state.lat = chosen.lat;
      state.lon = chosen.lon;
      state.heading = chosen.heading;
      state.activeRoutePath = null;
    }

    state.cardinal = headingToCardinal(state.heading);
    state.speedKmh = chosen.speed;
    state.speedLimitKmh = chosen.limit;
    state.roadName = chosen.roadName;
    state.placeLabel = chosen.roadName;
    state.isMoving = true;
    state.isSimulating = true;

    simTimer = setInterval(() => {
      const stepMeters = (state.speedKmh / 3.6) * 0.5; // 500ms tick along actual road

      if (roadPath && roadPath.length >= 2) {
        let remaining = stepMeters;
        while (remaining > 0) {
          const pA = roadPath[segIdx];
          const pB = roadPath[segIdx + 1];
          const segLen = Math.max(0.5, window.NZ_DATA.haversineMeters(pA[0], pA[1], pB[0], pB[1]));
          if (segDistM + remaining < segLen) {
            segDistM += remaining;
            const frac = segDistM / segLen;
            state.lat = Number((pA[0] + (pB[0] - pA[0]) * frac).toFixed(6));
            state.lon = Number((pA[1] + (pB[1] - pA[1]) * frac).toFixed(6));
            state.heading = Math.round(computeBearing(pA[0], pA[1], pB[0], pB[1]));
            state.cardinal = headingToCardinal(state.heading);
            remaining = 0;
          } else {
            remaining -= segLen - segDistM;
            segIdx++;
            segDistM = 0;
            if (segIdx >= roadPath.length - 1) {
              segIdx = 0; // Loop smoothly back to start of road corridor
            }
          }
        }
      } else {
        const rad = toRad(state.heading);
        state.lat = Number((state.lat + (stepMeters * Math.cos(rad)) / 111320).toFixed(6));
        state.lon = Number((state.lon + (stepMeters * Math.sin(rad)) / (111320 * Math.cos(toRad(state.lat)))).toFixed(6));
      }

      state.gForceZ = Number((1.0 + Math.random() * 0.35).toFixed(2));
      window.RimReaperDB.incrementStat('kmScanned', Number((stepMeters / 1000).toFixed(4)));
      if (typeof onTick === 'function') onTick(state);
    }, 500);

    if (typeof onTick === 'function') onTick(state);
    return true;
  }

  function setManualTelemetry(patch, onTick, shouldBroadcast = true) {
    Object.assign(state, patch);
    state.cardinal = headingToCardinal(state.heading);
    state.isMoving = state.speedKmh > 10;
    if (typeof onTick === 'function') onTick(state);
    if (shouldBroadcast !== false) {
      window.RimReaperDB.broadcast('telemetry_override', state);
    }
  }

  function markGracePeriod(id) {
    recentLogTimestamps.set(id, Date.now());
  }

  return {
    VEHICLE_PROFILES,
    getState: () => state,
    setProfile: (p) => {
      if (VEHICLE_PROFILES[p]) currentProfile = p;
      return currentProfile;
    },
    getProfile: () => currentProfile,
    setGravelSuppression: (val) => {
      gravelSuppression = Boolean(val);
      return gravelSuppression;
    },
    isGravelSuppressed: () => gravelSuppression,
    setHolidayPreset: (val) => {
      holidayPreset = Boolean(val);
      return holidayPreset;
    },
    isHolidayPreset: () => holidayPreset,
    setBatterySaver: (val) => {
      batterySaver = Boolean(val);
      document.body.classList.toggle('battery-saver-dim', batterySaver);
      return batterySaver;
    },
    isBatterySaver: () => batterySaver,
    computeBearing,
    headingToCardinal,
    computeBacktrackedLeftLanePosition,
    getProximityProfile,
    scanApproachingHazards,
    scanTripCorridor,
    startSensors,
    requestMobileHardwarePermissions,
    locateMeNow,
    toggleDriveSimulation,
    setActiveJourneyRoute,
    clearActiveJourneyRoute,
    snapPointToPolyline,
    setManualTelemetry,
    markGracePeriod,
    setNoFakeDataMode,
    isFakeDataDisabled
  };
})();
