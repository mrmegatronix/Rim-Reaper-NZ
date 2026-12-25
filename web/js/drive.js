/**
 * Rim-Reaper-NZ — Mode 1 Drive HUD, Boot Sequence, 1-Tap Logger, Geiger Bar & 3D NZ Lane Canvas
 */

window.RimReaperDrive = (function () {
  const { el, state, showToast, showView, toggleSettingsSheet, escapeHtml } = window.RimReaperCore;

  let splashCountdownInterval = null;
  let startupSeqRunId = 0;
  let lastSpokenSpeedLimit = null;
  let lastOverspeedAlertAt = 0;
  const spokenSignCooldowns = new Map();
  const spokenTreisCooldowns = new Map();

  let autoHideToolbarsEnabled = (() => {
    try {
      const saved = localStorage.getItem('rr_auto_hide_toolbars');
      return saved === null ? true : saved === 'true';
    } catch (e) {
      return true;
    }
  })();
  let drivingFocusActive = false;
  let toolbarsManuallyRevealed = false;
  let journeyStartedFocus = false;
  let passengerConfirmedAt = 0;
  let pendingProtectedAction = null;
  let stoppedSinceAt = 0;

  // v3.5.0: 3D Road Overlay, Lane Side, Standby Mode, Edge Alerts, Circular Radar Sweep, Home & Co-Pilot Check
  let roadOverlayEnabled = (() => {
    try {
      return localStorage.getItem('rr_road_overlay_enabled') === 'true';
    } catch (e) {
      return false;
    }
  })();
  let activeRoadLane = (() => {
    try {
      const saved = localStorage.getItem('rr_active_lane');
      return saved === 'Right Lane' ? 'Right Lane' : 'Left Lane';
    } catch (e) {
      return 'Left Lane';
    }
  })();
  let standbyActive = false;
  let activeRadarTarget = null;
  let activeRadarRangeM = 200;
  let activeRadarMode = 'URBAN';
  let activeProximityTarget = null;
  let activeProximityRangeM = 280;
  let activeProximityImpactM = 45;
  let circularSweepAngle = 0;
  let currentSpeedEdgeTier = null;
  let currentSpeedEdgeBadge = '';
  let lastOverspeedTier = null;
  let pendingHomeCoords = null;
  let activeJourneyArrivedPrompted = false;
  let activeCastConnection = null;
  let activeCastPopup = null;
  let sessionTravelledKm = 0;
  let lastOdoLat = null;
  let lastOdoLon = null;
  let activeJourneyTotalKm = 0;
  let activeJourneyDestCoords = null;

  function isRoadOverlayEnabled() {
    return roadOverlayEnabled;
  }

  function toggleRoadOverlay() {
    roadOverlayEnabled = !roadOverlayEnabled;
    try {
      localStorage.setItem('rr_road_overlay_enabled', roadOverlayEnabled ? 'true' : 'false');
    } catch (e) {}
    const c = el('road-3d-overlay-canvas');
    if (c) c.classList.toggle('active-overlay', roadOverlayEnabled);
    return roadOverlayEnabled;
  }

  function getActiveRoadLane() {
    return activeRoadLane;
  }

  function setActiveRoadLane(lane) {
    activeRoadLane = lane === 'Right Lane' ? 'Right Lane' : 'Left Lane';
    try {
      localStorage.setItem('rr_active_lane', activeRoadLane);
    } catch (e) {}
    document.querySelectorAll('.lane-side-btn').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-lane') === activeRoadLane);
    });
    return activeRoadLane;
  }

  function isStandbyActive() {
    return standbyActive;
  }

  function enterStandbyMode() {
    standbyActive = true;
    toggleSettingsSheet(false);
    const ov = el('standby-overlay');
    if (ov) ov.classList.add('open');
    refreshTelemetryAndHUD();
    showToast('Standby power saver active — tap anywhere to wake');
  }

  function exitStandbyMode() {
    if (!standbyActive) return;
    standbyActive = false;
    const ov = el('standby-overlay');
    if (ov) ov.classList.remove('open');
    if (window.RimReaperMaps && window.RimReaperMaps.invalidateRadar) {
      setTimeout(() => window.RimReaperMaps.invalidateRadar(), 60);
    }
  }

  function updateScreenEdgeAlert() {
    const edgeEl = el('screen-edge-alert');
    const badgeEl = el('screen-edge-badge');
    if (!edgeEl) return;

    edgeEl.classList.remove(
      'edge-yellow',
      'edge-orange',
      'edge-red',
      'edge-radar',
      'edge-prox-yellow',
      'edge-prox-orange',
      'edge-prox-red'
    );

    const tierRank = { yellow: 1, orange: 2, red: 3 };
    const speedRank = tierRank[currentSpeedEdgeTier] || 0;

    // 3-Tier Speed-Relative Proximity Screen-Edge Alert (Yellow Detected -> Orange Approaching -> Red Imminent)
    let proxTier = null;
    let proxBadge = '';
    const proxObj = activeProximityTarget || activeRadarTarget;
    if (proxObj && Number.isFinite(proxObj.distanceM) && proxObj.distanceM <= activeProximityRangeM) {
      const distM = Math.max(1, Math.round(proxObj.distanceM));
      const ratio = distM / Math.max(20, activeProximityRangeM);
      const sevLabel = String(proxObj.severity || 'POTHOLE').toUpperCase();
      const modePrefix = activeRadarMode === 'WALK' ? 'WALK' : 'PROXIMITY';

      if (distM <= activeProximityImpactM || ratio <= 0.30) {
        proxTier = 'red';
        proxBadge = `${modePrefix} IMMINENT · ${sevLabel} ${distM}M`;
      } else if (ratio <= 0.62) {
        proxTier = 'orange';
        proxBadge = `${modePrefix} APPROACHING · ${sevLabel} ${distM}M`;
      } else {
        proxTier = 'yellow';
        proxBadge = `${modePrefix} WARNING · ${sevLabel} ${distM}M`;
      }
    }
    const proxRank = tierRank[proxTier] || 0;

    if (speedRank === 0 && proxRank === 0) {
      if (badgeEl) badgeEl.textContent = '';
      return;
    }

    // Highest urgency wins; on tie, proximity hazard takes priority so potholes are never masked
    if (proxRank >= speedRank && proxTier) {
      edgeEl.classList.add(`edge-prox-${proxTier}`);
      if (badgeEl) badgeEl.textContent = proxBadge;
      exitStandbyMode();
    } else if (currentSpeedEdgeTier === 'red') {
      edgeEl.classList.add('edge-red');
      if (badgeEl) badgeEl.textContent = currentSpeedEdgeBadge || 'MEGA SPEED +20';
      exitStandbyMode();
    } else if (currentSpeedEdgeTier === 'orange') {
      edgeEl.classList.add('edge-orange');
      if (badgeEl) badgeEl.textContent = currentSpeedEdgeBadge || 'SUPER SPEED +10';
      exitStandbyMode();
    } else if (currentSpeedEdgeTier === 'yellow') {
      edgeEl.classList.add('edge-yellow');
      if (badgeEl) badgeEl.textContent = currentSpeedEdgeBadge || 'SPEED ALERT +5';
      exitStandbyMode();
    }
  }

  // --------------------------------------------------------------------------
  // WALK TEST MODE (Add Neighbour Houses & Walk Past With Phone)
  // --------------------------------------------------------------------------
  function renderWalkTestList() {
    const listEl = el('walk-test-list');
    if (!listEl) return;
    const t = window.GeoLaneEngine ? window.GeoLaneEngine.getState() : { lat: -43.4783, lon: 172.6176 };
    const walkItems = (state.cachedHazards || []).filter(
      (h) => h && (h.isWalkTest || (h.notes && String(h.notes).includes('Walk Test'))) && h.status !== 'Fixed'
    );
    if (walkItems.length === 0) {
      listEl.innerHTML = '<div style="font-size:12.5px;color:#94a3b8;text-align:center;padding:8px;">No walk-test potholes yet. Add a neighbour address or tap +25m / +50m / +80m above.</div>';
      return;
    }
    listEl.innerHTML = walkItems
      .map((h) => {
        const d = Math.round(window.NZ_DATA.haversineMeters(t.lat, t.lon, h.lat, h.lon));
        return `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:9px;background:#10131b;border:1px solid #2c3346;font-size:12.5px;">
          <div style="min-width:0;flex:1;">
            <div style="font-weight:700;color:#ffffff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(h.roadName || 'Walk Test Pothole')}</div>
            <div style="font-size:11.5px;color:#4edea3;font-family:var(--font-mono);">${d}m away · ${Number(h.lat).toFixed(5)}, ${Number(h.lon).toFixed(5)}</div>
          </div>
          <button type="button" class="btn btn-outline sh-btn-sm btn-walk-del" data-id="${escapeHtml(h.id)}">Remove</button>
        </div>`;
      })
      .join('');
    listEl.querySelectorAll('.btn-walk-del').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (id && window.RimReaperDB.deleteHazard) {
          await window.RimReaperDB.deleteHazard(id);
          state.cachedHazards = await window.RimReaperDB.getAllHazards();
          renderWalkTestList();
          refreshTelemetryAndHUD();
        }
      });
    });
  }

  function openWalkTestModal() {
    toggleSettingsSheet(false);
    renderWalkTestList();
    const m = el('walk-test-modal');
    if (m) m.classList.add('open');
  }

  function closeWalkTestModal() {
    if (window.AudioRadar && window.AudioRadar.stopVoicePrompt) window.AudioRadar.stopVoicePrompt();
    const m = el('walk-test-modal');
    if (m) m.classList.remove('open');
  }

  async function addWalkTestByAddress() {
    const inp = el('walk-addr-input');
    const addr = inp ? inp.value.trim() : '';
    if (!addr) {
      showToast('Enter a neighbour house address first.');
      return;
    }
    const t = window.GeoLaneEngine.getState();
    let lat = t.lat;
    let lon = t.lon;
    let geocoded = false;
    try {
      const q = encodeURIComponent(`${addr}, New Zealand`);
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${q}`, {
        headers: { Accept: 'application/json' }
      });
      if (res.ok) {
        const rows = await res.json();
        if (Array.isArray(rows) && rows[0]) {
          const pLat = parseFloat(rows[0].lat);
          const pLon = parseFloat(rows[0].lon);
          if (Number.isFinite(pLat) && Number.isFinite(pLon)) {
            lat = pLat;
            lon = pLon;
            geocoded = true;
          }
        }
      }
    } catch (e) {}

    if (!geocoded) {
      // Offline / unresolved address fallback: place 35m down current heading so user can immediately walk to test
      const rad = (Number(t.heading || 90) * Math.PI) / 180;
      const cosLat = Math.max(0.2, Math.cos((t.lat * Math.PI) / 180));
      lat = t.lat + (35 / 111320) * Math.cos(rad);
      lon = t.lon + (35 / (111320 * cosLat)) * Math.sin(rad);
    }

    await window.RimReaperDB.logHazard({
      lat,
      lon,
      heading: t.heading,
      cardinal: t.cardinal,
      laneSide: `${t.cardinal}-Bound Left-Hand Lane (LHL)`,
      wheelTrack: 'Center Lane',
      severity: 'Rim Bender',
      hazardType: 'Pothole',
      roadType: 'Local Road',
      roadName: `Walk Test: ${addr}`,
      isWalkTest: true,
      manualOverride: true,
      notes: `Walk Test neighbour house pothole (${addr}).`
    });
    if (inp) inp.value = '';
    state.cachedHazards = await window.RimReaperDB.getAllHazards();
    renderWalkTestList();
    refreshTelemetryAndHUD();
    if (window.RimReaperMaps && window.RimReaperMaps.updateRadarMap) window.RimReaperMaps.updateRadarMap(true);
    showToast(`Walk Test added: ${addr}${geocoded ? '' : ' (35m ahead)'}`);
  }

  async function dropWalkTestAhead(meters = 30) {
    const t = window.GeoLaneEngine.getState();
    const rad = (Number(t.heading || 90) * Math.PI) / 180;
    const cosLat = Math.max(0.2, Math.cos((t.lat * Math.PI) / 180));
    const lat = t.lat + (meters / 111320) * Math.cos(rad);
    const lon = t.lon + (meters / (111320 * cosLat)) * Math.sin(rad);

    await window.RimReaperDB.logHazard({
      lat,
      lon,
      heading: t.heading,
      cardinal: t.cardinal,
      laneSide: `${t.cardinal}-Bound Left-Hand Lane (LHL)`,
      wheelTrack: 'Center Lane',
      severity: 'Rim Bender',
      hazardType: 'Pothole',
      roadType: 'Local Road',
      roadName: `Walk Test (${meters}m ahead)`,
      isWalkTest: true,
      manualOverride: true,
      notes: `Walk Test street pin (${meters}m ahead on ${t.roadName || 'street'}).`
    });
    state.cachedHazards = await window.RimReaperDB.getAllHazards();
    renderWalkTestList();
    refreshTelemetryAndHUD();
    if (window.RimReaperMaps && window.RimReaperMaps.updateRadarMap) window.RimReaperMaps.updateRadarMap(true);
    showToast(`Dropped Walk Test pothole ${meters}m ahead — start walking!`);
  }

  async function clearWalkTestPotholes() {
    const walkItems = (state.cachedHazards || []).filter(
      (h) => h && (h.isWalkTest || (h.notes && String(h.notes).includes('Walk Test')))
    );
    for (const h of walkItems) {
      if (window.RimReaperDB.deleteHazard) await window.RimReaperDB.deleteHazard(h.id);
    }
    state.cachedHazards = await window.RimReaperDB.getAllHazards();
    renderWalkTestList();
    refreshTelemetryAndHUD();
    if (window.RimReaperMaps && window.RimReaperMaps.updateRadarMap) window.RimReaperMaps.updateRadarMap(true);
    showToast(`Cleared ${walkItems.length} walk test potholes.`);
  }

  // --------------------------------------------------------------------------
  // END-OF-JOURNEY / ARRIVAL MERGE-FOR-REVIEW PROMPT (MASTER DEVICE)
  // --------------------------------------------------------------------------
  function openJourneyMergeModal(reasonLabel = 'You have arrived at your destination.') {
    const modal = el('journey-merge-modal');
    const summaryEl = el('journey-merge-summary');
    const statusEl = el('merge-voice-status');
    if (!modal) return;
    const total = (state.cachedHazards || []).length;
    const copilotCnt = (state.cachedHazards || []).filter((h) => h.notes && /Co-Pilot/i.test(h.notes)).length;
    const sniperCnt = (state.cachedHazards || []).filter((h) => h.notes && /Sniper Mode/i.test(h.notes)).length;
    if (summaryEl) {
      summaryEl.textContent = `${reasonLabel} Collected ${total} local hazards (${copilotCnt} Co-Pilot, ${sniperCnt} Sniper). Merge nearby duplicates & open Log for review?`;
    }
    if (statusEl) statusEl.textContent = 'Listening for "Yes" or "No"...';
    modal.classList.add('open');

    if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
      window.AudioRadar.speakAnnouncement(
        `${reasonLabel} Would you like to merge collected pothole data for review? Say yes or no.`,
        true,
        'ready'
      );
    }
    if (window.AudioRadar && window.AudioRadar.listenOnceForVoice) {
      setTimeout(() => {
        if (!modal.classList.contains('open')) return;
        window.AudioRadar.listenOnceForVoice({
          mode: 'yesno',
          onResult: (ans, raw) => {
            if (statusEl) statusEl.textContent = `Heard: "${raw}"`;
            if (ans === 'yes') confirmMergeJourneyData();
            else if (ans === 'no') closeJourneyMergeModal();
          },
          onEnd: () => {
            if (statusEl && statusEl.textContent.startsWith('Listening')) {
              statusEl.textContent = 'Tap Yes or No below';
            }
          }
        });
      }, 2400);
    }
  }

  function closeJourneyMergeModal() {
    if (window.AudioRadar && window.AudioRadar.stopVoicePrompt) window.AudioRadar.stopVoicePrompt();
    const modal = el('journey-merge-modal');
    if (modal) modal.classList.remove('open');
  }

  async function confirmMergeJourneyData() {
    closeJourneyMergeModal();
    const all = await window.RimReaperDB.getAllHazards();
    const kept = [];
    let mergedCount = 0;

    for (const h of all) {
      if (!h) continue;
      const dup = kept.find(
        (k) =>
          k.status !== 'Fixed' &&
          h.status !== 'Fixed' &&
          window.NZ_DATA.haversineMeters(k.lat, k.lon, h.lat, h.lon) <= 12
      );
      if (dup) {
        const mergedConf = Number(dup.confirmations || 1) + Number(h.confirmations || 1);
        const bestPhoto = dup.photoDataUrl || h.photoDataUrl || null;
        await window.RimReaperDB.updateHazard(dup.id, {
          confirmations: mergedConf,
          photoDataUrl: bestPhoto,
          notes: `${dup.notes || ''} [Merged ${h.id}]`.trim()
        });
        if (window.RimReaperDB.deleteHazard) await window.RimReaperDB.deleteHazard(h.id);
        mergedCount++;
      } else {
        kept.push(h);
      }
    }

    if (window.GeoLaneEngine && window.GeoLaneEngine.clearActiveJourneyRoute) {
      window.GeoLaneEngine.clearActiveJourneyRoute();
    }
    try {
      localStorage.removeItem('rr_active_journey_v1');
    } catch (e) {}
    clearJourneyFocus();
    activeJourneyDestCoords = null;
    activeJourneyTotalKm = 0;
    if (el('nav-dest-label')) el('nav-dest-label').textContent = 'Where to next?';
    if (el('nav-dest-input')) el('nav-dest-input').value = '';
    if (el('nav-dest-eta')) el('nav-dest-eta').style.display = 'none';

    state.cachedHazards = await window.RimReaperDB.getAllHazards();
    refreshTelemetryAndHUD();
    showView(1, true);
    if (window.RimReaperLog && window.RimReaperLog.renderReviewTable) window.RimReaperLog.renderReviewTable();
    if (window.RimReaperMaps && window.RimReaperMaps.invalidateReview) {
      setTimeout(() => window.RimReaperMaps.invalidateReview(), 90);
    }
    showToast(`Journey merged (${mergedCount} duplicates combined) — ready for review.`);
    if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
      window.AudioRadar.speakAnnouncement('Journey data merged and ready for review.', true, 'bing');
    }
  }

  function endCurrentJourneyAndPromptMerge() {
    closeDestinationModal();
    activeJourneyArrivedPrompted = true;
    openJourneyMergeModal('Journey ended.');
  }

  function evaluateJourneyArrival(t) {
    if (!t || !t.journeyDestination || activeJourneyArrivedPrompted) return;
    const dest = t.journeyDestination;
    if (!Number.isFinite(dest.lat) || !Number.isFinite(dest.lon)) return;
    const distM = window.NZ_DATA.haversineMeters(t.lat, t.lon, dest.lat, dest.lon);
    if (distM <= 65) {
      activeJourneyArrivedPrompted = true;
      openJourneyMergeModal(`Arrived at ${dest.name || 'destination'}.`);
    }
  }

  // --------------------------------------------------------------------------
  // CAST COCKPIT (Web Presentation API / Chromecast / Second Display)
  // --------------------------------------------------------------------------
  function updateCastUI(casting, label) {
    const pill = el('cast-status-pill');
    const stopBtn = el('btn-cast-stop');
    const topBtn = el('btn-cast-screen');
    if (pill) {
      pill.textContent = label || (casting ? 'Casting Active' : 'Ready to Cast');
      pill.className = casting ? 'status-pill sev-bump' : 'status-pill stat-fixed';
    }
    if (stopBtn) stopBtn.style.display = casting ? 'inline-flex' : 'none';
    if (topBtn) topBtn.style.borderColor = casting ? '#4edea3' : '';
  }

  function openCastModal() {
    toggleSettingsSheet(false);
    const m = el('cast-modal');
    if (m) m.classList.add('open');
  }

  function closeCastModal() {
    const m = el('cast-modal');
    if (m) m.classList.remove('open');
  }

  async function startScreenCast() {
    const castUrl = `${window.location.origin}${window.location.pathname}?view=0`;
    // 1. Standard W3C Presentation API (Chromecast / Android Wireless Display / Edge & Chrome Cast)
    if (typeof window.PresentationRequest === 'function') {
      try {
        const req = new window.PresentationRequest([castUrl]);
        const conn = await req.start();
        activeCastConnection = conn;
        updateCastUI(true, 'Casting to External Display');
        conn.addEventListener('close', () => {
          activeCastConnection = null;
          updateCastUI(false, 'Ready to Cast');
        });
        conn.addEventListener('terminate', () => {
          activeCastConnection = null;
          updateCastUI(false, 'Ready to Cast');
        });
        showToast('Casting Drive Cockpit to external display.');
        closeCastModal();
        return;
      } catch (err) {
        if (err && err.name === 'NotAllowedError') {
          showToast('Cast cancelled.');
          return;
        }
      }
    }
    // 2. Fallback: Dedicated External Display Window + Fullscreen
    openExternalFullscreenCast();
  }

  function openExternalFullscreenCast() {
    closeCastModal();
    const castUrl = `${window.location.origin}${window.location.pathname}?view=0`;
    if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
    try {
      activeCastPopup = window.open(castUrl, 'RimReaperCastDisplay', 'width=1280,height=720,menubar=no,toolbar=no,location=no');
    } catch (e) {}
    updateCastUI(true, 'External Display Active');
    showToast('External Display opened — drag to TV/monitor or use browser Cast tab.');
  }

  function stopScreenCast() {
    if (activeCastConnection) {
      try {
        activeCastConnection.terminate();
      } catch (e) {}
      activeCastConnection = null;
    }
    if (activeCastPopup && !activeCastPopup.closed) {
      try {
        activeCastPopup.close();
      } catch (e) {}
      activeCastPopup = null;
    }
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    updateCastUI(false, 'Ready to Cast');
    showToast('Stopped casting.');
  }

  // Home Address Persistence & First-Run Prompt
  function getSavedHomeAddress() {
    try {
      const raw = localStorage.getItem('rr_home_address');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.label && Number.isFinite(parsed.lat) && Number.isFinite(parsed.lon)) {
        return parsed;
      }
    } catch (e) {}
    return null;
  }

  function updateHomeAddressUI() {
    const home = getSavedHomeAddress();
    const disp = el('settings-home-display');
    const editBtn = el('btn-edit-home');
    if (disp) {
      disp.textContent = home
        ? `${home.label} (${home.lat.toFixed(4)}, ${home.lon.toFixed(4)})`
        : 'Not set yet — tap Set Home to save a 1-tap Home route.';
    }
    if (editBtn) {
      editBtn.textContent = home ? 'Edit Home' : 'Set Home';
    }
    const chips = el('dest-quick-chips');
    if (chips) {
      let homeChip = el('btn-dest-home-chip');
      if (home) {
        if (!homeChip) {
          homeChip = document.createElement('button');
          homeChip.id = 'btn-dest-home-chip';
          homeChip.type = 'button';
          homeChip.className = 'btn btn-primary dest-quick-btn';
          homeChip.addEventListener('click', () => {
            const latestHome = getSavedHomeAddress();
            if (latestHome) {
              selectDestinationForDrive({
                name: `Home (${latestHome.label})`,
                lat: latestHome.lat,
                lon: latestHome.lon,
                region: 'Home'
              });
            }
          });
          chips.prepend(homeChip);
        }
        homeChip.textContent = `Home: ${home.label.slice(0, 22)}`;
      } else if (homeChip) {
        homeChip.remove();
      }
    }
  }

  function openHomeAddressModal(autoVoice = true) {
    const modal = el('home-address-modal');
    const input = el('home-address-input');
    const status = el('home-voice-status');
    const saved = getSavedHomeAddress();
    pendingHomeCoords = saved ? { lat: saved.lat, lon: saved.lon } : null;
    if (input) input.value = saved ? saved.label : '';
    if (status) status.textContent = 'Tap mic or speak address';
    if (modal) modal.classList.add('open');

    if (autoVoice && window.AudioRadar && window.AudioRadar.listenOnceForVoice) {
      if (status) status.textContent = 'Listening for home address...';
      window.AudioRadar.listenOnceForVoice({
        mode: 'text',
        onResult: (transcript) => {
          if (input && transcript) input.value = transcript;
          if (status) status.textContent = `Heard: "${transcript}"`;
        },
        onEnd: () => {
          if (status && status.textContent === 'Listening for home address...') {
            status.textContent = 'Tap mic to speak or type address';
          }
        }
      });
    }
  }

  function closeHomeAddressModal() {
    if (window.AudioRadar && window.AudioRadar.stopVoicePrompt) {
      window.AudioRadar.stopVoicePrompt();
    }
    const modal = el('home-address-modal');
    if (modal) modal.classList.remove('open');
  }

  function skipHomeAddress() {
    try {
      localStorage.setItem('rr_home_prompt_skipped', 'true');
    } catch (e) {}
    closeHomeAddressModal();
  }

  function useCurrentGpsForHome() {
    const t = window.GeoLaneEngine ? window.GeoLaneEngine.getState() : null;
    if (!t) return;
    pendingHomeCoords = { lat: t.lat, lon: t.lon };
    const input = el('home-address-input');
    const lbl = t.placeLabel && t.placeLabel !== 'Locating Device...' ? t.placeLabel : t.roadName || 'Current Location';
    if (input) input.value = lbl;
    showToast(`Captured current GPS: ${lbl}`);
  }

  async function saveHomeAddress() {
    const input = el('home-address-input');
    const label = input ? input.value.trim() : '';
    if (!label) {
      showToast('Enter or speak a home address, or tap Skip.');
      return;
    }
    const t = window.GeoLaneEngine ? window.GeoLaneEngine.getState() : { lat: -43.4782, lon: 172.6175 };
    let lat = pendingHomeCoords ? pendingHomeCoords.lat : t.lat;
    let lon = pendingHomeCoords ? pendingHomeCoords.lon : t.lon;

    // Best-effort NZ geocode via OSM Nominatim when user typed/spoke a custom address
    if (!pendingHomeCoords) {
      try {
        const q = encodeURIComponent(`${label}, New Zealand`);
        const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${q}`, {
          headers: { Accept: 'application/json' }
        });
        if (res.ok) {
          const rows = await res.json();
          if (Array.isArray(rows) && rows[0]) {
            const pLat = parseFloat(rows[0].lat);
            const pLon = parseFloat(rows[0].lon);
            if (Number.isFinite(pLat) && Number.isFinite(pLon)) {
              lat = pLat;
              lon = pLon;
            }
          }
        }
      } catch (e) {}
    }

    try {
      localStorage.setItem('rr_home_address', JSON.stringify({ label, lat, lon, savedAt: Date.now() }));
      localStorage.removeItem('rr_home_prompt_skipped');
    } catch (e) {}
    pendingHomeCoords = null;
    updateHomeAddressUI();
    closeHomeAddressModal();
    showToast(`Home saved: ${label}`);
    if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
      window.AudioRadar.speakAnnouncement(`Home address saved as ${label}.`, false, 'bing');
    }
  }

  function maybePromptHomeAddress() {
    updateHomeAddressUI();
    const saved = getSavedHomeAddress();
    let skipped = false;
    try {
      skipped = localStorage.getItem('rr_home_prompt_skipped') === 'true';
    } catch (e) {}
    if (!saved && !skipped) {
      openHomeAddressModal(true);
    }
  }

  // Post-Journey Co-Pilots Present Check (Reads 6-digit PIN out loud on YES)
  function openCopilotCheckModal() {
    const modal = el('copilot-check-modal');
    const status = el('copilot-voice-status');
    if (!modal) return;
    if (status) status.textContent = 'Listening for "Yes" or "No"...';
    modal.classList.add('open');

    if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
      window.AudioRadar.speakAnnouncement(
        'Are any co-pilots present for this journey? Say yes to hear the pairing PIN, or no.',
        true,
        'bing'
      );
    }
    if (window.AudioRadar && window.AudioRadar.listenOnceForVoice) {
      setTimeout(() => {
        if (!modal.classList.contains('open')) return;
        window.AudioRadar.listenOnceForVoice({
          mode: 'yesno',
          onResult: (answer, raw) => {
            if (status) status.textContent = `Heard: "${raw}"`;
            if (answer === 'yes') handleCopilotYes();
            else if (answer === 'no') handleCopilotNo();
          },
          onEnd: () => {
            if (status && status.textContent.startsWith('Listening')) {
              status.textContent = 'Tap Yes or No below';
            }
          }
        });
      }, 2200);
    }
  }

  function closeCopilotCheckModal() {
    if (window.AudioRadar && window.AudioRadar.stopVoicePrompt) {
      window.AudioRadar.stopVoicePrompt();
    }
    const modal = el('copilot-check-modal');
    if (modal) modal.classList.remove('open');
  }

  function handleCopilotYes() {
    closeCopilotCheckModal();
    const pin =
      window.RimReaperPinSync && window.RimReaperPinSync.ensureDriverPin
        ? window.RimReaperPinSync.ensureDriverPin()
        : '';
    if (pin && window.AudioRadar && window.AudioRadar.speakPinDigits) {
      window.AudioRadar.speakPinDigits(pin);
    }
    const pinModal = el('pin-pair-modal');
    if (pinModal) pinModal.classList.add('open');
    showToast(`Co-Pilot Pairing PIN: ${pin ? pin.slice(0, 3) + '-' + pin.slice(3) : 'Ready'}`);
  }

  function handleCopilotNo() {
    closeCopilotCheckModal();
    if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
      window.AudioRadar.speakAnnouncement('Solo drive active.', false, 'bing');
    }
  }

  // Turn-by-Turn Directional Arrow & Distance HUD
  function getManeuverSymbol(type, modifier) {
    const m = String(modifier || '').toLowerCase();
    const tp = String(type || '').toLowerCase();
    if (tp === 'arrive') return '🏁';
    if (tp === 'roundabout' || tp === 'rotary') return '↺';
    if (m.includes('uturn')) return '↶';
    if (m === 'sharp left') return '↙';
    if (m === 'slight left') return '↖';
    if (m.includes('left')) return '←';
    if (m === 'sharp right') return '↘';
    if (m === 'slight right') return '↗';
    if (m.includes('right')) return '→';
    return '↑';
  }

  function updateTurnByTurnNav(t) {
    const bar = el('nav-maneuver-bar');
    const arrowEl = el('nav-maneuver-arrow');
    const distEl = el('nav-maneuver-dist');
    const textEl = el('nav-maneuver-text');
    if (!bar) return;

    const steps =
      window.RimReaperMaps && window.RimReaperMaps.getLastRouteSteps
        ? window.RimReaperMaps.getLastRouteSteps()
        : [];
    if (!t || !t.journeyDestination || !steps || steps.length === 0) {
      bar.classList.remove('active-nav');
      return;
    }

    // Pick next maneuver step ahead (skip initial depart if another turn exists)
    let chosen = null;
    let chosenDist = Infinity;
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (i === 0 && s.type === 'depart' && steps.length > 1) continue;
      const d = window.NZ_DATA.haversineMeters(t.lat, t.lon, s.lat, s.lon);
      if (d > 22) {
        chosen = s;
        chosenDist = Math.round(d);
        break;
      }
    }
    if (!chosen) {
      chosen = steps[steps.length - 1];
      chosenDist = Math.round(window.NZ_DATA.haversineMeters(t.lat, t.lon, chosen.lat, chosen.lon));
    }

    const arrow = getManeuverSymbol(chosen.type, chosen.modifier);
    const modTxt = chosen.modifier ? chosen.modifier.replace(/^\w/, (c) => c.toUpperCase()) : '';
    let label = '';
    if (chosen.type === 'arrive') {
      label = `Arrive at ${t.journeyDestination.name || 'Destination'}`;
    } else if (chosen.type === 'roundabout' || chosen.type === 'rotary') {
      label = chosen.name ? `Roundabout onto ${chosen.name}` : 'Enter roundabout';
    } else if (chosen.name) {
      label = modTxt ? `${modTxt} onto ${chosen.name}` : `Continue on ${chosen.name}`;
    } else {
      label = modTxt ? `Turn ${modTxt}` : 'Continue straight';
    }

    if (arrowEl) arrowEl.textContent = arrow;
    if (distEl) distEl.textContent = formatDistLabel(chosenDist);
    if (textEl) textEl.textContent = label;
    bar.classList.add('active-nav');
  }

  function isVehicleInMotion() {
    const t = window.GeoLaneEngine ? window.GeoLaneEngine.getState() : null;
    if (!t) return false;
    return Number(t.speedKmh || 0) >= 10 || Boolean(t.isSimulating);
  }

  function setDrivingFocusMode(active) {
    const next = Boolean(active) && state.currentViewIdx === 0;
    if (next === drivingFocusActive) return;
    drivingFocusActive = next;
    document.body.classList.toggle('driving-focus-mode', drivingFocusActive);
    if (window.RimReaperMaps && window.RimReaperMaps.invalidateRadar) {
      setTimeout(() => {
        window.RimReaperMaps.invalidateRadar();
      }, 60);
    }
  }

  function evaluateMotionFocus(t) {
    if (!t) return;
    const now = Date.now();
    const inMotion = Number(t.speedKmh || 0) >= 10 || Boolean(t.isSimulating);
    const journeyActive = Boolean(t.journeyDestination) || journeyStartedFocus;

    if (inMotion) {
      stoppedSinceAt = 0;
    } else {
      if (!stoppedSinceAt) stoppedSinceAt = now;
      if (now - stoppedSinceAt > 30000) {
        passengerConfirmedAt = 0;
      }
    }

    if (!autoHideToolbarsEnabled || state.currentViewIdx !== 0) {
      setDrivingFocusMode(false);
      return;
    }

    if ((inMotion || journeyActive) && !toolbarsManuallyRevealed) {
      setDrivingFocusMode(true);
    } else if (!inMotion && !journeyActive && now - stoppedSinceAt >= 2500) {
      toolbarsManuallyRevealed = false;
      setDrivingFocusMode(false);
    }
  }

  function isAutoHideToolbarsEnabled() {
    return autoHideToolbarsEnabled;
  }

  function toggleAutoHideToolbars() {
    autoHideToolbarsEnabled = !autoHideToolbarsEnabled;
    try {
      localStorage.setItem('rr_auto_hide_toolbars', autoHideToolbarsEnabled ? 'true' : 'false');
    } catch (e) {}
    if (!autoHideToolbarsEnabled) {
      setDrivingFocusMode(false);
    } else {
      toolbarsManuallyRevealed = false;
      evaluateMotionFocus(window.GeoLaneEngine ? window.GeoLaneEngine.getState() : null);
    }
    return autoHideToolbarsEnabled;
  }

  function revealToolbarsTemporarily() {
    toolbarsManuallyRevealed = true;
    setDrivingFocusMode(false);
  }

  function clearJourneyFocus() {
    journeyStartedFocus = false;
    toolbarsManuallyRevealed = false;
    evaluateMotionFocus(window.GeoLaneEngine ? window.GeoLaneEngine.getState() : null);
  }

  function guardOperationWhileDriving(actionFn) {
    if (typeof actionFn !== 'function') return true;
    if (!isVehicleInMotion() || passengerConfirmedAt > 0) {
      actionFn();
      return true;
    }
    pendingProtectedAction = actionFn;
    const modal = el('driving-safety-modal');
    if (modal) modal.classList.add('open');
    if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
      window.AudioRadar.speakAnnouncement(
        'Vehicle in motion. Please ask a passenger to operate controls. Say yes if you are a passenger, or no to return to drive.',
        true,
        'bong'
      );
    }
    if (window.AudioRadar && window.AudioRadar.listenOnceForVoice) {
      setTimeout(() => {
        if (modal && modal.classList.contains('open')) {
          window.AudioRadar.listenOnceForVoice({
            mode: 'yesno',
            onResult: (ans) => {
              if (ans === 'yes') confirmPassengerSafety();
              else if (ans === 'no') dismissSafetyBackToDrive();
            }
          });
        }
      }, 2200);
    }
    return false;
  }

  function confirmPassengerSafety() {
    if (window.AudioRadar && window.AudioRadar.stopVoicePrompt) window.AudioRadar.stopVoicePrompt();
    passengerConfirmedAt = Date.now();
    const modal = el('driving-safety-modal');
    if (modal) modal.classList.remove('open');
    const fn = pendingProtectedAction;
    pendingProtectedAction = null;
    if (typeof fn === 'function') fn();
  }

  function dismissSafetyBackToDrive() {
    if (window.AudioRadar && window.AudioRadar.stopVoicePrompt) window.AudioRadar.stopVoicePrompt();
    pendingProtectedAction = null;
    const modal = el('driving-safety-modal');
    if (modal) modal.classList.remove('open');
    showView(0, true);
    toolbarsManuallyRevealed = false;
    evaluateMotionFocus(window.GeoLaneEngine ? window.GeoLaneEngine.getState() : null);
  }

  function collectRoadAlerts() {
    const t = window.GeoLaneEngine.getState();
    const alerts = [];

    // 1. Real-life Waka Kotahi NZTA Open Data Road Events & Area Warnings
    if (window.RimReaperLiveFeeds && window.RimReaperLiveFeeds.getLiveNZTAEvents) {
      const liveEvents = window.RimReaperLiveFeeds.getLiveNZTAEvents();
      liveEvents.slice(0, 40).forEach((ev) => {
        const distM = Math.round((ev.distKm || 0) * 1000);
        const untilLabel = ev.expectedResolution
          ? /^until/i.test(ev.expectedResolution)
            ? ev.expectedResolution
            : `Until ${ev.expectedResolution}`
          : '';
        const detailParts = [ev.impact, untilLabel, ev.comments ? ev.comments.slice(0, 140) : ''].filter(Boolean);
        alerts.push({
          id: `NZTA-${ev.id}`,
          kind: 'NZTA_LIVE',
          badge: `NZTA · ${ev.impact || ev.eventType}`,
          badgeCls: ev.severity === 'high' ? 'sev-rim' : 'sev-bump',
          title: `${ev.eventDescription} — ${ev.locationArea}`,
          detail: detailParts.join(' · '),
          lat: ev.lat,
          lon: ev.lon,
          distM,
          spoken: `Waka Kotahi alert: ${ev.eventDescription} on ${ev.locationArea}. ${ev.impact || ''}.`,
          chime: ev.severity === 'high' ? 'bong' : 'bing'
        });
      });
    }

    // 2. Driver / Co-Pilot Logged Potholes & Hazards
    (state.cachedHazards || []).forEach((h) => {
      if (h.status === 'Fixed') return;
      const distM = Math.round(window.NZ_DATA.haversineMeters(t.lat, t.lon, h.lat, h.lon));
      alerts.push({
        id: h.id,
        kind: 'HAZARD',
        badge: h.severity === 'Rim Bender' ? 'Severe' : h.severity || 'Bump',
        badgeCls: h.severity === 'Rim Bender' ? 'sev-rim' : 'sev-bump',
        title: `${h.roadName} (${h.hazardType || 'Pothole'})`,
        detail: `${h.laneSide} · ${h.wheelTrack} · ${h.rammRef}`,
        lat: h.lat,
        lon: h.lon,
        distM,
        spoken: `Road alert: ${h.severity} on ${h.roadName}.`,
        chime: 'bong'
      });
    });

    alerts.sort((a, b) => a.distM - b.distM);
    return alerts;
  }

  function formatDistLabel(distM) {
    if (distM < 1000) return `${distM} m`;
    return `${(distM / 1000).toFixed(1)} km`;
  }

  function updateRoadAlertsButton(forceShow = false) {
    const alerts = collectRoadAlerts();
    const btn = el('btn-show-road-alerts');
    const cntEl = el('road-alerts-count');
    if (cntEl) cntEl.textContent = String(alerts.length);
    if (btn) {
      if (alerts.length > 0 || forceShow) {
        btn.style.display = 'inline-flex';
      }
    }
    return alerts;
  }

  function openRoadAlertsModal() {
    const modal = el('road-alerts-modal');
    const listEl = el('road-alerts-list');
    const countEl = el('road-alerts-modal-count');
    if (!modal || !listEl) return;

    const alerts = collectRoadAlerts();
    if (countEl) countEl.textContent = `${alerts.length} Active`;

    if (alerts.length === 0) {
      listEl.innerHTML = `<div class="sh-empty">
        <div class="sh-empty-icon">${window.RRIcon ? window.RRIcon('shield-check') : ''}</div>
        <div class="sh-empty-title">No active road alerts</div>
        <div class="sh-empty-desc">Live sensors are active with zero mock data. Logged hazards, roadworks overlays, or corridor signs will appear here automatically.</div>
      </div>`;
      modal.classList.add('open');
      return;
    }

    listEl.innerHTML = alerts
      .slice(0, 30)
      .map(
        (a, idx) => `
      <div class="road-alert-row" data-alert-idx="${idx}">
        <div class="road-alert-row-main">
          <div class="road-alert-row-top">
            <span class="status-pill ${a.badgeCls}">${escapeHtml(a.badge)}</span>
            <span class="road-alert-dist tabular-nums">${escapeHtml(formatDistLabel(a.distM))}</span>
          </div>
          <div class="road-alert-title wrap-text">${escapeHtml(a.title)}</div>
          <div class="road-alert-detail wrap-text">${escapeHtml(a.detail)}</div>
        </div>
        <div class="road-alert-actions">
          <button type="button" class="btn sh-btn-sm btn-outline btn-alert-focus" data-lat="${a.lat}" data-lon="${a.lon}" data-title="${escapeHtml(a.title)}">Focus</button>
          <button type="button" class="btn sh-btn-sm btn-secondary btn-alert-speak" data-idx="${idx}" title="Play Voice or Chime Alert">${window.RRIcon ? window.RRIcon('volume-2', 'rr-icon-sm') : 'Play'}</button>
        </div>
      </div>`
      )
      .join('');

    listEl.querySelectorAll('.btn-alert-focus').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lat = parseFloat(btn.getAttribute('data-lat'));
        const lon = parseFloat(btn.getAttribute('data-lon'));
        const title = btn.getAttribute('data-title') || 'Road Alert';
        closeRoadAlertsModal();
        showView(0, true);
        if (window.RimReaperMaps && window.RimReaperMaps.panRadarMapTo) {
          window.RimReaperMaps.panRadarMapTo(lat, lon);
        }
        showToast(`📍 Focused Alert: ${title}`);
      });
    });

    listEl.querySelectorAll('.btn-alert-speak').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = alerts[Number(btn.getAttribute('data-idx'))];
        if (item && window.AudioRadar && window.AudioRadar.speakAnnouncement) {
          window.AudioRadar.speakAnnouncement(item.spoken, true, item.chime || 'bong');
        }
      });
    });

    modal.classList.add('open');
  }

  function closeRoadAlertsModal() {
    const modal = el('road-alerts-modal');
    if (modal) modal.classList.remove('open');
  }

  function triggerMainDisplayBootAnimation() {
    const shell = document.querySelector('.app-shell');
    const splitWrap = el('radar-display-split');
    const scanline = el('cockpit-boot-scanline');

    [shell, splitWrap].forEach((node) => {
      if (!node) return;
      node.classList.remove('cockpit-booting');
      void node.offsetWidth;
      node.classList.add('cockpit-booting');
    });
    if (scanline) {
      scanline.classList.remove('active-sweep');
      void scanline.offsetWidth;
      scanline.classList.add('active-sweep');
    }

    setTimeout(() => {
      if (shell) shell.classList.remove('cockpit-booting');
      if (splitWrap) splitWrap.classList.remove('cockpit-booting');
      if (scanline) scanline.classList.remove('active-sweep');
    }, 2400);
  }

  async function runPostBootStartupSequence() {
    const runId = ++startupSeqRunId;
    const banner = el('startup-voice-banner');
    const statusText = el('startup-voice-text');
    const progressFill = el('startup-voice-progress');
    const alertBtn = el('btn-show-road-alerts');

    const setBannerState = (label, pct) => {
      if (runId !== startupSeqRunId) return;
      if (banner) banner.classList.add('visible');
      if (statusText) statusText.textContent = label;
      if (progressFill) progressFill.style.width = `${pct}%`;
    };

    const say = async (phrase, chimeKind, maxMs = 2500) => {
      if (runId !== startupSeqRunId) return;
      if (window.AudioRadar && window.AudioRadar.speakAndWait) {
        await window.AudioRadar.speakAndWait(phrase, chimeKind, maxMs);
      }
    };

    // 1. "System updating" + live background weather, NZTA & map tile cache download
    setBannerState('Checking local weather & Waka Kotahi NZTA feed...', 20);
    let liveFeedPromise = Promise.resolve({ weather: null, events: [] });
    if (window.RimReaperLiveFeeds && window.RimReaperLiveFeeds.runBootCheck) {
      liveFeedPromise = window.RimReaperLiveFeeds.runBootCheck(false).catch(() => ({ weather: null, events: [] }));
    }
    let cachePromise = Promise.resolve({ downloaded: 0, total: 0 });
    if (window.RimReaperMaps && window.RimReaperMaps.downloadOfflineMapPack) {
      cachePromise = window.RimReaperMaps.downloadOfflineMapPack(5, { silent: true, maxTiles: 24 }).catch(() => ({
        downloaded: 0,
        total: 0
      }));
    }
    await say('System updating', 'bing', 1800);
    if (runId !== startupSeqRunId) return;

    const liveResult = await Promise.race([
      liveFeedPromise,
      new Promise((r) => setTimeout(() => r({ weather: window.RimReaperLiveFeeds ? window.RimReaperLiveFeeds.getWeather() : null, events: window.RimReaperLiveFeeds ? window.RimReaperLiveFeeds.getLiveNZTAEvents() : [] }), 2400))
    ]);
    await Promise.race([cachePromise, new Promise((r) => setTimeout(r, 1200))]);
    if (runId !== startupSeqRunId) return;

    // 2. Local Weather Status Check on Boot
    const weather = liveResult && liveResult.weather ? liveResult.weather : null;
    if (weather) {
      const wLine = `Local weather: ${Math.round(weather.tempC)}°C · ${weather.label} · ${weather.surface}`;
      setBannerState(wLine, 45);
      await say(`Local weather ${Math.round(weather.tempC)} degrees, ${weather.label}. ${weather.surface}.`, 'bing', 2800);
      if (runId !== startupSeqRunId) return;
    } else {
      setBannerState('Highway information download complete', 45);
      await say('Highway information download should be done', 'bing', 2400);
      if (runId !== startupSeqRunId) return;
    }

    // 3. Live Waka Kotahi NZTA Road Alerts Check
    const alerts = updateRoadAlertsButton(true);
    const nearbyNzta = alerts.filter((a) => a.kind === 'NZTA_LIVE' && a.distM <= 120000);
    if (alertBtn && nearbyNzta.length > 0) alertBtn.classList.add('alert-btn-pulse');
    const alertPhrase =
      nearbyNzta.length === 0
        ? 'Waka Kotahi highways clear nearby'
        : nearbyNzta.length === 1
        ? '1 live road alert detected'
        : `${nearbyNzta.length} live road alerts detected`;
    setBannerState(
      nearbyNzta.length > 0
        ? `${nearbyNzta.length} live NZTA road alerts detected — tap top banner to view`
        : 'Waka Kotahi highways clear nearby',
      72
    );
    await say(alertPhrase, nearbyNzta.length > 0 ? 'bong' : 'bing', 2200);
    if (runId !== startupSeqRunId) return;

    // 4. "Update complete" & "Drive mode initiated"
    setBannerState('Update complete · Drive mode initiated', 90);
    await say('Update complete. Drive mode initiated.', 'ready', 2200);
    if (runId !== startupSeqRunId) return;

    // 5. "Ready when you are driver"
    setBannerState('Ready when you are, driver', 100);
    await say('Ready when you are driver', 'ready', 2100);
    if (runId !== startupSeqRunId) return;

    const currentT = window.GeoLaneEngine.getState();
    if (!currentT.journeyDestination) {
      setBannerState('Cockpit ready · Tap "Where to next?" to set route', 100);
    }

    setTimeout(() => {
      if (runId !== startupSeqRunId) return;
      if (banner) banner.classList.remove('visible');
      if (alertBtn) alertBtn.classList.remove('alert-btn-pulse');
    }, 3000);
  }

  function populateDestinationModalSelect() {
    const sel = el('dest-modal-select');
    if (!sel || !window.NZ_DATA || !Array.isArray(window.NZ_DATA.TOWNS)) return;
    if (sel.options.length > 0) return;
    sel.innerHTML = window.NZ_DATA.TOWNS.map(
      (t, idx) => `<option value="${idx}">${escapeHtml(t.name)} (${escapeHtml(t.region)})</option>`
    ).join('');
    const waimateIdx = window.NZ_DATA.TOWNS.findIndex((t) => t.name.includes('Waimate Town'));
    if (waimateIdx >= 0) sel.value = String(waimateIdx);
  }

  function openDestinationModal(fromStartup = false) {
    populateDestinationModalSelect();
    const modal = el('dest-picker-modal');
    if (modal) modal.classList.add('open');
    if (!fromStartup && window.AudioRadar && window.AudioRadar.speakAnnouncement) {
      window.AudioRadar.speakAnnouncement('Where is your next destination?', true, 'bing');
    }
  }

  function closeDestinationModal() {
    const modal = el('dest-picker-modal');
    if (modal) modal.classList.remove('open');
  }

  async function selectDestinationForDrive(destTown) {
    if (!destTown) return;
    closeDestinationModal();
    const t = window.GeoLaneEngine.getState();
    const origin = {
      name: t.placeLabel || 'Current Position',
      lat: t.lat,
      lon: t.lon
    };
    showToast(`Routing to ${destTown.name}...`);
    const routeCoords =
      window.RimReaperMaps && window.RimReaperMaps.fetchRoadRoute
        ? await window.RimReaperMaps.fetchRoadRoute(origin, destTown)
        : [
            [origin.lat, origin.lon],
            [destTown.lat, destTown.lon]
          ];

    if (window.GeoLaneEngine && window.GeoLaneEngine.setActiveJourneyRoute) {
      window.GeoLaneEngine.setActiveJourneyRoute(routeCoords, origin, destTown);
    }

    const report = window.GeoLaneEngine.scanTripCorridor(origin, destTown, state.cachedHazards || []);
    const hazardCount = report.corridorHazards ? report.corridorHazards.length : 0;

    if (el('nav-dest-label')) {
      el('nav-dest-label').textContent = `To: ${destTown.name} (${report.totalDistKm} km)`;
    }
    if (el('nav-dest-input')) {
      el('nav-dest-input').value = destTown.name;
    }
    if (el('nav-dest-eta')) {
      el('nav-dest-eta').textContent = hazardCount > 0 ? `${hazardCount} POTHOLES` : `${report.totalDistKm} km`;
      el('nav-dest-eta').style.display = 'none';
    }
    hideDestinationSearchDropdown();

    // Persist & sync active journey info so Co-Pilot console displays live route & distance
    const journeyPayload = {
      destName: destTown.name,
      destLat: destTown.lat,
      destLon: destTown.lon,
      totalDistKm: report.totalDistKm,
      hazardCount,
      updatedAt: Date.now()
    };
    try {
      localStorage.setItem('rr_active_journey_v1', JSON.stringify(journeyPayload));
    } catch (e) {}
    if (window.RimReaperDB && window.RimReaperDB.broadcastUpdate) {
      window.RimReaperDB.broadcastUpdate('telemetry_override', Object.assign({}, window.GeoLaneEngine.getState(), { journeyInfo: journeyPayload }));
    }

    showView(0, true);
    activeJourneyArrivedPrompted = false;
    activeJourneyTotalKm = Number(report.totalDistKm) || 0;
    activeJourneyDestCoords = { name: destTown.name, lat: Number(destTown.lat), lon: Number(destTown.lon) };
    sessionTravelledKm = 0;
    lastOdoLat = t.lat;
    lastOdoLon = t.lon;
    journeyStartedFocus = true;
    toolbarsManuallyRevealed = false;
    refreshTelemetryAndHUD();
    if (window.RimReaperMaps) {
      setTimeout(() => {
        window.RimReaperMaps.invalidateRadar();
        window.RimReaperMaps.updateRadarMap(true);
      }, 90);
    }

    const voiceSummary =
      hazardCount > 0
        ? `Route to ${destTown.name} set. ${hazardCount} logged ${hazardCount === 1 ? 'pothole' : 'potholes'} ahead on your way.`
        : `Route to ${destTown.name} set. Road clear. Logging new potholes along the way.`;
    if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
      window.AudioRadar.speakAnnouncement(voiceSummary, true, hazardCount > 0 ? 'bong' : 'ready');
    }
    showToast(`Destination set: ${destTown.name} (${report.totalDistKm} km)`);

    // Post-Journey Co-Pilot Check: Ask if co-pilots are present -> read 6-digit PIN out loud on YES
    setTimeout(() => {
      openCopilotCheckModal();
    }, 1800);
  }

  let destSearchDebounce = null;

  function hideDestinationSearchDropdown() {
    const box = el('dest-search-results');
    if (box) {
      box.classList.remove('open');
      box.innerHTML = '';
    }
  }

  function getLocalDestinationMatches(queryText) {
    const q = String(queryText || '').trim().toLowerCase();
    const results = [];
    const savedHome = getSavedHomeAddress();
    if (savedHome && savedHome.lat && savedHome.lon) {
      const homeLabel = savedHome.label || 'Home';
      if (!q || 'home'.includes(q) || homeLabel.toLowerCase().includes(q)) {
        results.push({ name: `Home · ${homeLabel}`, lat: savedHome.lat, lon: savedHome.lon, tag: 'HOME' });
      }
    }
    const towns = (window.NZ_DATA && Array.isArray(window.NZ_DATA.TOWNS)) ? window.NZ_DATA.TOWNS : [];
    const nameHits = [];
    const regionHits = [];
    towns.forEach((t) => {
      const nameL = (t.name || '').toLowerCase();
      const regL = (t.region || '').toLowerCase();
      if (!q || nameL.includes(q)) {
        nameHits.push({ name: t.name, lat: t.lat, lon: t.lon, tag: t.region || 'NZ', exact: q && nameL.startsWith(q) ? 1 : 0 });
      } else if (regL.includes(q)) {
        regionHits.push({ name: t.name, lat: t.lat, lon: t.lon, tag: t.region || 'NZ', exact: 0 });
      }
    });
    nameHits.sort((a, b) => b.exact - a.exact);
    results.push(...nameHits, ...regionHits);
    return results.slice(0, 6);
  }

  function renderDestinationSearchDropdown(rawQuery) {
    const box = el('dest-search-results');
    if (!box) return;
    const q = String(rawQuery || '').trim();
    const localMatches = getLocalDestinationMatches(q);

    const drawRows = (rows) => {
      if (!rows.length) {
        box.innerHTML = `<button type="button" class="oled-dest-row-item" data-search-query="${escapeHtml(q)}"><span>Search NZ map for "${escapeHtml(q)}"</span><span class="oled-dest-tag">SEARCH</span></button>`;
      } else {
        box.innerHTML = rows
          .map(
            (r, idx) =>
              `<button type="button" class="oled-dest-row-item" data-dest-idx="${idx}">` +
              `<span class="oled-dest-row-name">${escapeHtml(r.name)}</span>` +
              `<span class="oled-dest-tag">${escapeHtml(r.tag || 'NZ')}</span>` +
              `</button>`
          )
          .join('');
      }
      box.classList.add('open');
      box.querySelectorAll('.oled-dest-row-item').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idxStr = btn.getAttribute('data-dest-idx');
          if (idxStr !== null && rows[Number(idxStr)]) {
            selectDestinationForDrive(rows[Number(idxStr)]);
          } else {
            searchAndSelectDestination(q);
          }
        });
      });
    };

    drawRows(localMatches);

    if (destSearchDebounce) clearTimeout(destSearchDebounce);
    if (q.length >= 3) {
      destSearchDebounce = setTimeout(async () => {
        try {
          const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=nz&limit=5&q=${encodeURIComponent(q)}`;
          const res = await fetch(url, { headers: { Accept: 'application/json' } });
          if (!res.ok) return;
          const json = await res.json();
          if (!Array.isArray(json) || !json.length) return;
          const remoteRows = json
            .map((item) => {
              const pLat = parseFloat(item.lat);
              const pLon = parseFloat(item.lon);
              if (!Number.isFinite(pLat) || !Number.isFinite(pLon)) return null;
              const shortName = String(item.display_name || q).split(',').slice(0, 3).join(', ');
              return { name: shortName, lat: pLat, lon: pLon, tag: 'NZ MAP' };
            })
            .filter(Boolean);
          const merged = [...localMatches.slice(0, 2), ...remoteRows].slice(0, 6);
          if (el('nav-dest-input') && el('nav-dest-input').value.trim() === q) {
            drawRows(merged);
          }
        } catch (e) {}
      }, 320);
    }
  }

  async function searchAndSelectDestination(rawQuery) {
    const q = String(rawQuery || '').trim();
    if (!q) {
      showToast('Type a destination address or NZ town.');
      return;
    }
    hideDestinationSearchDropdown();
    const localMatches = getLocalDestinationMatches(q);
    if (localMatches.length > 0 && (q.toLowerCase() === 'home' || localMatches[0].name.toLowerCase().includes(q.toLowerCase()))) {
      // If it looks like a street number/address (contains digits), geocode online first for exact street pin
      if (!/\d/.test(q)) {
        await selectDestinationForDrive(localMatches[0]);
        return;
      }
    }
    showToast(`Searching NZ for "${q}"...`);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=nz&limit=1&q=${encodeURIComponent(q)}`;
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (res.ok) {
        const rows = await res.json();
        if (Array.isArray(rows) && rows[0]) {
          const pLat = parseFloat(rows[0].lat);
          const pLon = parseFloat(rows[0].lon);
          if (Number.isFinite(pLat) && Number.isFinite(pLon)) {
            const shortName = String(rows[0].display_name || q).split(',').slice(0, 2).join(', ');
            await selectDestinationForDrive({ name: shortName, lat: pLat, lon: pLon });
            return;
          }
        }
      }
    } catch (e) {}

    if (localMatches.length > 0) {
      await selectDestinationForDrive(localMatches[0]);
      return;
    }
    showToast(`No NZ match found for "${q}". Try adding a suburb or town.`);
  }

  function dismissSplashIntoSplitMap() {
    if (splashCountdownInterval) {
      clearInterval(splashCountdownInterval);
      splashCountdownInterval = null;
    }
    if (window.AudioRadar && window.AudioRadar.clearBootTimers) {
      window.AudioRadar.clearBootTimers();
    }
    const splashEl = el('boot-splash-screen');
    if (splashEl) splashEl.classList.add('hidden-splash');

    triggerMainDisplayBootAnimation();

    setTimeout(() => {
      if (window.RimReaperMaps) window.RimReaperMaps.focusDeviceLocationOnMap(false, true);
      runPostBootStartupSequence().then(() => {
        maybePromptHomeAddress();
      });
    }, 180);
  }

  function runBootSequence(reopenSplash = false) {
    toggleSettingsSheet(false);
    window.GeoLaneEngine.requestMobileHardwarePermissions();
    if (el('splash-weather-status')) {
      el('splash-weather-status').textContent = 'WEATHER & NZTA · DOWNLOADING...';
    }
    if (window.RimReaperLiveFeeds && window.RimReaperLiveFeeds.runBootCheck) {
      window.RimReaperLiveFeeds.runBootCheck(false).then(() => {
        // Boot screen never displays live weather details — only background download state
        if (el('splash-weather-status')) {
          el('splash-weather-status').textContent = 'WEATHER & NZTA · SYNCED';
        }
      }).catch(() => {});
    }
    if (!window.isSecureContext && el('btn-https-switch')) {
      el('btn-https-switch').style.display = 'inline-flex';
    }

    const splashEl = el('boot-splash-screen');
    if (reopenSplash && splashEl) {
      splashEl.classList.remove('hidden-splash');
    }

    if (splashCountdownInterval) {
      clearInterval(splashCountdownInterval);
      splashCountdownInterval = null;
    }

    const bandIds = ['X', 'K', 'KA', 'LASER'];
    const bandProgress = { X: 25, K: 50, KA: 75, LASER: 92, READY: 100, COMPLETE: 100 };

    bandIds.forEach((b) => {
      const seg = el(`splash-seg-${b}`);
      if (seg) seg.classList.remove('lit-active', 'lit-passed');
    });
    if (el('splash-progress-fill')) el('splash-progress-fill').style.width = '8%';

    window.AudioRadar.playBootSequence((activeBand, statusLabel) => {
      if (el('splash-status-text') && statusLabel) {
        el('splash-status-text').textContent = statusLabel;
      }
      if (el('splash-progress-fill') && bandProgress[activeBand] !== undefined) {
        el('splash-progress-fill').style.width = `${bandProgress[activeBand]}%`;
      }

      const activeIdx = bandIds.indexOf(activeBand);
      bandIds.forEach((b, idx) => {
        const seg = el(`splash-seg-${b}`);
        if (!seg) return;
        seg.classList.remove('lit-active', 'lit-passed');
        if (b === activeBand) {
          seg.classList.add('lit-active');
        } else if (activeIdx > idx || activeBand === 'READY' || activeBand === 'COMPLETE') {
          seg.classList.add('lit-passed');
        }
      });

      if (activeBand === 'COMPLETE') {
        dismissSplashIntoSplitMap();
      }
    });
  }

  async function handleQuickLog(
    severity = 'Rim Bender',
    sourceLabel = '1-Tap HUD',
    hazardTypeOverride = null,
    photoDataUrlOverride = null
  ) {
    const t = window.GeoLaneEngine.getState();
    const backtracked = window.GeoLaneEngine.computeBacktrackedLeftLanePosition(
      t.lat,
      t.lon,
      t.speedKmh,
      t.heading
    );

    const hazardType = hazardTypeOverride || (el('quick-hazard-type') ? el('quick-hazard-type').value : 'Pothole');
    const roadType = el('quick-road-type') ? el('quick-road-type').value : 'State Highway';
    const wetRisk = el('quick-wet-flag') ? el('quick-wet-flag').checked : false;
    const resolvedLaneSide =
      activeRoadLane === 'Right Lane'
        ? `${t.cardinal}-Bound Right-Hand Lane (RHL)`
        : backtracked.laneSide;

    const result = await window.RimReaperDB.logHazard({
      lat: backtracked.lat,
      lon: backtracked.lon,
      heading: t.heading,
      cardinal: t.cardinal,
      laneSide: resolvedLaneSide,
      wheelTrack: t.wheelTrack,
      severity,
      hazardType,
      roadType,
      roadName: t.roadName,
      wetWeatherRisk: wetRisk,
      diameterCm: severity === 'Rim Bender' ? 62 : severity === 'Bump' ? 42 : 28,
      depthCm: severity === 'Rim Bender' ? 14 : severity === 'Bump' ? 9 : 5,
      gForce: severity === 'Rim Bender' ? Math.max(2.7, t.gForceZ) : Math.max(1.9, t.gForceZ),
      accuracyM: t.accuracyM,
      photoDataUrl: photoDataUrlOverride || state.pendingPhotoDataUrl || null,
      notes: `Logged via ${sourceLabel} (Backtracked ${backtracked.backtrackMeters}m to impact point in ${resolvedLaneSide}, ${t.wheelTrack}).`
    });

    if (result.rejected) {
      showToast(`LOG REJECTED: ${result.reason}`);
      return;
    }

    state.pendingPhotoDataUrl = null;
    if (el('review-photo-box')) el('review-photo-box').style.display = 'none';

    const logChime = severity === 'Rim Bender' ? 'bong' : severity === 'Bump' ? 'bleep' : 'bing';
    const spokenLabel = severity === 'Rim Bender' ? 'Severe rim bender' : severity === 'Bump' ? 'Moderate bump' : 'Minor pothole';
    if (window.AudioRadar.speakAnnouncement) {
      window.AudioRadar.speakAnnouncement(`${spokenLabel} logged.`, true, logChime);
    } else {
      window.AudioRadar.playLogConfirmationTone(severity);
    }
    window.GeoLaneEngine.markGracePeriod(result.record.id);

    await window.RimReaperDB.addDashcamBookmark({
      id: result.record.id,
      isoTime: new Date().toISOString(),
      roadName: result.record.roadName,
      lat: result.record.lat,
      lon: result.record.lon,
      severity: result.record.severity,
      rammRef: result.record.rammRef
    });

    state.cachedHazards = await window.RimReaperDB.getAllHazards();
    state.selectedHazardId = result.record.id;
    refreshTelemetryAndHUD();

    const actionVerb = result.deduplicated
      ? `MERGED DUPLICATE (≤8m, Conf #${result.record.confirmations})`
      : `LOGGED ${result.record.id}`;
    showToast(`${actionVerb} • ${result.record.laneSide} • ${result.record.rammRef}`);
  }

  function updateGeigerSegments(litCount) {
    for (let i = 1; i <= 10; i++) {
      const seg = el(`geiger-seg-${i}`);
      if (!seg) continue;
      seg.className = 'geiger-seg';
      if (i <= litCount) {
        if (i <= 3) seg.classList.add('lit-green');
        else if (i <= 7) seg.classList.add('lit-amber');
        else seg.classList.add('lit-red');
      }
    }
  }

  function triggerPassByPrompt(hazard) {
    state.passByPromptHazardId = hazard.id;
    const promptEl = el('passby-banner');
    const labelEl = el('passby-label');
    if (!promptEl || !labelEl) return;

    labelEl.textContent = `PASSING ${hazard.id} (${hazard.severity}): STILL THERE OR FIXED?`;
    promptEl.classList.add('visible');

    if (state.passByTimeout) clearTimeout(state.passByTimeout);
    state.passByTimeout = setTimeout(() => {
      promptEl.classList.remove('visible');
    }, 4500);
  }

  async function handlePassByResponse(choice) {
    const promptEl = el('passby-banner');
    if (promptEl) promptEl.classList.remove('visible');
    if (!state.passByPromptHazardId) return;

    if (choice === 'Fixed') {
      await window.RimReaperDB.updateHazard(state.passByPromptHazardId, {
        status: 'Fixed',
        fixedAt: Date.now()
      });
      if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
        window.AudioRadar.speakAnnouncement('Pothole marked fixed. Database updated.');
      }
      showToast(`MARKED ${state.passByPromptHazardId} AS FIXED!`);
    } else {
      const target = state.cachedHazards.find((h) => h.id === state.passByPromptHazardId);
      if (target) {
        await window.RimReaperDB.updateHazard(state.passByPromptHazardId, {
          confirmations: Number(target.confirmations || 1) + 1,
          lastConfirmedAt: Date.now()
        });
        if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
          window.AudioRadar.speakAnnouncement('Hazard confirmed still present.');
        }
        showToast(`CONFIRMED ${state.passByPromptHazardId} STILL THERE (+1 Confirmation)`);
      }
    }
    state.cachedHazards = await window.RimReaperDB.getAllHazards();
    refreshTelemetryAndHUD();
  }

  function renderApproachingMiniList(approachingList) {
    const list = approachingList.length > 0 ? approachingList.slice(0, 8) : state.cachedHazards.slice(0, 8);
    const html =
      list.length === 0
        ? `<tr><td colspan="5" style="text-align:center;padding:24px 10px;color:var(--muted-foreground);">No hazards logged yet. Live sensors armed.</td></tr>`
        : list
            .map((h) => {
              const distLabel = typeof h.distanceM === 'number' ? `${h.distanceM}m` : 'Corridor';
              const sevClass =
                h.severity === 'Rim Bender' ? 'sev-rim' : h.severity === 'Bump' ? 'sev-bump' : 'sev-ding';
              return `<tr data-id="${escapeHtml(h.id)}" style="cursor:pointer;">
                <td><span class="status-pill ${sevClass}">${escapeHtml(h.severity)}</span></td>
                <td>${escapeHtml(h.roadName)}</td>
                <td>${escapeHtml((h.wheelTrack || '').replace(/ \(.*\)/, ''))}</td>
                <td class="tabular-nums" style="font-family:var(--font-mono);font-weight:600;color:var(--status-warning);">${escapeHtml(distLabel)}</td>
                <td class="tabular-nums">${Number(h.confidenceScore || 90)}% (${Number(h.confirmations || 1)}x)</td>
              </tr>`;
            })
            .join('');

    ['approaching-tbody', 'sheet-approaching-tbody'].forEach((tid) => {
      const tbody = el(tid);
      if (!tbody) return;
      tbody.innerHTML = html;
      tbody.querySelectorAll('tr').forEach((row) => {
        row.addEventListener('click', () => {
          state.selectedHazardId = row.getAttribute('data-id');
          showToast(`Selected Hazard ${state.selectedHazardId}`);
        });
      });
    });
  }

  async function renderDriverStatsBar() {
    const stats = await window.RimReaperDB.getStats();
    const kmStr = `${Number(stats.kmScanned || 0).toFixed(1)} km`;
    const logStr = `${state.cachedHazards.length}`;
    const fixedStr = `${state.cachedHazards.filter((h) => h.status === 'Fixed').length}`;

    if (el('stat-km')) el('stat-km').textContent = kmStr;
    if (el('stat-logged')) el('stat-logged').textContent = logStr;
    if (el('stat-fixed')) el('stat-fixed').textContent = fixedStr;
    if (el('sheet-stat-km')) el('sheet-stat-km').textContent = kmStr;
    if (el('sheet-stat-logged')) el('sheet-stat-logged').textContent = logStr;
    if (el('sheet-stat-fixed')) el('sheet-stat-fixed').textContent = fixedStr;
  }

  function refreshTelemetryAndHUD() {
    const t = window.GeoLaneEngine.getState();
    const juris = window.NZ_DATA.resolveJurisdiction(t.lat, t.lon, t.roadName);

    if (el('map-loc-text')) {
      const rawTitle = t.placeLabel && t.placeLabel !== 'Locating Device...' ? t.placeLabel : t.roadName;
      const locTitle = (rawTitle || '').replace(/\s*\([^)]*\)/, '');
      el('map-loc-text').textContent = locTitle || 'Locating road...';
      el('map-loc-text').title = `${rawTitle} (${t.lat.toFixed(4)}, ${t.lon.toFixed(4)})`;
    }

    if (!window.isSecureContext && el('btn-https-switch')) {
      el('btn-https-switch').style.display = 'inline-flex';
    }

    const setTxt = (id, val) => {
      if (el(id)) el(id).textContent = val;
    };

    let activeLimitKmh = t.speedLimitKmh;
    let activeTreis = null;
    if (window.NZ_DATA && Array.isArray(window.NZ_DATA.TREIS_EVENTS)) {
      for (const ev of window.NZ_DATA.TREIS_EVENTS) {
        const dTreis = window.NZ_DATA.haversineMeters(t.lat, t.lon, ev.lat, ev.lon);
        if (dTreis <= 450) {
          activeLimitKmh = ev.tempLimitKmh || 30;
          activeTreis = Object.assign({ distM: Math.round(dTreis) }, ev);
          break;
        }
      }
    }

    evaluateRoadSignsAndSpeed(t, activeLimitKmh, activeTreis);
    updateRoadAlertsButton(false);
    if (window.RimReaperLiveFeeds && window.RimReaperLiveFeeds.updateDistancesFromGPS) {
      window.RimReaperLiveFeeds.updateDistancesFromGPS(t.lat, t.lon);
    }

    setTxt('hud-speed-val', `${t.speedKmh}`);
    setTxt('sheet-speed-val', `${t.speedKmh} km/h`);
    setTxt('min-speed-num', `${t.speedKmh}`);
    setTxt('standby-speed-num', `${t.speedKmh}`);
    setTxt('standby-zone-pill', `ZONE ${activeLimitKmh}`);
    setTxt('standby-road-text', el('map-loc-text') ? el('map-loc-text').textContent : t.roadName);
    setTxt('minimal-heading-pill', `${Math.round(t.heading)}° ${t.cardinal}`);
    const compassNeedle = el('hud-compass-needle');
    if (compassNeedle) {
      compassNeedle.style.transform = `rotate(${Math.round(t.heading || 0)}deg)`;
    }

    // Live Odometer & Center Journey Telemetry (Distance To Go, Travelled, Length of Journey, ETA Arrival)
    if (Number.isFinite(t.lat) && Number.isFinite(t.lon)) {
      if (lastOdoLat !== null && lastOdoLon !== null) {
        const stepM = window.NZ_DATA.haversineMeters(lastOdoLat, lastOdoLon, t.lat, t.lon);
        if (stepM >= 3 && stepM < 500) {
          sessionTravelledKm += stepM / 1000;
          lastOdoLat = t.lat;
          lastOdoLon = t.lon;
        }
      } else {
        lastOdoLat = t.lat;
        lastOdoLon = t.lon;
      }
    }

    const fmtDist = (km) => {
      if (!Number.isFinite(km) || km < 0) return '--';
      if (km < 1) return `${Math.round(km * 1000)}m`;
      return `${km.toFixed(1)}km`;
    };

    const destObj = activeJourneyDestCoords;
    if (destObj && Number.isFinite(destObj.lat) && Number.isFinite(destObj.lon)) {
      const remKm = window.NZ_DATA.haversineMeters(t.lat, t.lon, destObj.lat, destObj.lon) / 1000;
      const totalKm = Math.max(activeJourneyTotalKm || 0, remKm + sessionTravelledKm);
      const effSpeedKmh = Math.max(Number(t.speedKmh) || 0, activeLimitKmh ? activeLimitKmh * 0.85 : 50, 50);
      const etaMs = Date.now() + (remKm / effSpeedKmh) * 3600 * 1000;
      const etaDate = new Date(etaMs);
      const etaStr = `${String(etaDate.getHours()).padStart(2, '0')}:${String(etaDate.getMinutes()).padStart(2, '0')}`;
      setTxt('hud-dist-togo', fmtDist(remKm));
      setTxt('hud-dist-travelled', fmtDist(sessionTravelledKm));
      setTxt('hud-dist-total', fmtDist(totalKm));
      setTxt('hud-eta-arrival', etaStr);
    } else {
      setTxt('hud-dist-togo', '--');
      setTxt('hud-dist-travelled', fmtDist(sessionTravelledKm));
      setTxt('hud-dist-total', 'FREE');
      setTxt('hud-eta-arrival', '--:--');
    }

    setTxt('hud-speed-limit', `${activeLimitKmh}`);
    setTxt('nav-hud-speed-limit', `${activeLimitKmh}`);
    const statusChip = el('hud-radar-status-pill');
    if (statusChip) {
      if (activeRadarTarget && activeRadarTarget.distanceM <= activeRadarRangeM) {
        statusChip.textContent = `${activeRadarMode === 'WALK' ? 'WALK' : 'RADAR'} ${Math.round(activeRadarTarget.distanceM)}m`;
        statusChip.className = 'oled-status-chip status-alert';
      } else if (t.isSimulating) {
        statusChip.textContent = 'SIM DRIVE';
        statusChip.className = 'oled-status-chip status-sim';
      } else if (t.speedKmh < 15) {
        statusChip.textContent = 'WALK RADAR';
        statusChip.className = 'oled-status-chip status-live';
      } else {
        statusChip.textContent = 'RADAR LIVE';
        statusChip.className = 'oled-status-chip status-live';
      }
    }
    updateTurnByTurnNav(t);
    evaluateJourneyArrival(t);
    setTxt('hud-heading-val', `${t.heading}° ${t.cardinal}`);
    setTxt('sheet-heading-val', `${t.heading}° ${t.cardinal}`);
    setTxt('hud-coords-val', `${t.lat.toFixed(4)}, ${t.lon.toFixed(4)}`);
    setTxt('sheet-coords-val', `${t.lat.toFixed(5)}, ${t.lon.toFixed(5)}`);
    setTxt('hud-accuracy-val', `±${t.accuracyM.toFixed(1)}m (${t.altitudeM}m ASL)`);
    setTxt('hud-gforce-val', `${t.gForceZ.toFixed(2)} G`);
    setTxt('sheet-gforce-val', `${t.gForceZ.toFixed(2)} G`);
    setTxt('hud-road-badge', `${t.roadName} • ${juris.rammRef}`);
    setTxt('sheet-road-badge', `${t.roadName} • ${juris.rammRef}`);
    setTxt('hud-council-badge', `${juris.primaryAgency.name}`);
    setTxt('sheet-council-badge', `${juris.primaryAgency.name}`);
    setTxt('hud-lane-vector', `${t.cardinal}-Bound Left-Hand Lane (LHL)`);
    setTxt(
      'hud-divided-flag',
      juris.isDividedRoad
        ? 'DIVIDED MOTORWAY (OPPOSING CARRIAGEWAY IGNORED)'
        : 'SINGLE CARRIAGEWAY (±45° DIRECTIONAL FILTER ACTIVE)'
    );

    const locked = t.speedKmh > 10 && !state.coPilotUnlocked;
    ['review', 'planner', 'council'].forEach((v) => {
      const tab = el(`tab-${v}`);
      if (tab) tab.classList.toggle('locked-tab', locked);
    });
    if (locked && state.currentViewIdx !== 0) {
      showView(0, true);
    }

    updateApproachingAlerts();
  }

  function evaluateRoadSignsAndSpeed(t, activeLimitKmh, activeTreis) {
    const now = Date.now();
    const speedPill = el('minimal-speed-pill');
    const limitDisc = el('nav-hud-speed-limit');
    const signChip = el('hud-road-sign-chip');
    const signIconEl = el('hud-road-sign-icon');
    const signTextEl = el('hud-road-sign-text');
    const signDistEl = el('hud-road-sign-dist');

    const speedAlertsOn =
      !window.AudioRadar || !window.AudioRadar.isSpeedAlertsEnabled || window.AudioRadar.isSpeedAlertsEnabled();

    // 1. Speed Limit Change Alert (Voice or Google Maps Bing/Bong — respects Speed Alerts toggle)
    if (
      speedAlertsOn &&
      lastSpokenSpeedLimit !== null &&
      lastSpokenSpeedLimit !== activeLimitKmh &&
      (t.speedKmh >= 10 || t.isSimulating)
    ) {
      const isTemp = Boolean(activeTreis);
      const phrase = isTemp
        ? `Temporary speed limit ${activeLimitKmh} kilometres per hour. Roadworks zone.`
        : `Speed limit ${activeLimitKmh} kilometres per hour.`;
      if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
        window.AudioRadar.speakAnnouncement(phrase, false, isTemp ? 'bong' : 'bing');
      }
    }
    lastSpokenSpeedLimit = activeLimitKmh;

    // 2. 3-Tier Overspeed Screen-Edge Alert (+5 Yellow / +10 Orange / +20 Red)
    const overKmh = Number(t.speedKmh || 0) - Number(activeLimitKmh || 50);
    let tier = null;
    let badgeText = '';
    let spokenPhrase = '';

    if (speedAlertsOn && overKmh >= 20) {
      tier = 'red';
      badgeText = `MEGA SPEED +20 · ${Math.round(t.speedKmh)} IN ${activeLimitKmh} ZONE`;
      spokenPhrase = `Mega speed alert. ${Math.round(t.speedKmh)} in a ${activeLimitKmh} zone. Slow down immediately.`;
    } else if (speedAlertsOn && overKmh >= 10) {
      tier = 'orange';
      badgeText = `SUPER SPEED +10 · ${Math.round(t.speedKmh)} IN ${activeLimitKmh} ZONE`;
      spokenPhrase = `Super speed alert. ${Math.round(t.speedKmh)} in a ${activeLimitKmh} zone. Slow down.`;
    } else if (speedAlertsOn && overKmh >= 5) {
      tier = 'yellow';
      badgeText = `SPEED ALERT +5 · ${Math.round(t.speedKmh)} IN ${activeLimitKmh} ZONE`;
      spokenPhrase = `Speed alert. ${Math.round(t.speedKmh)} in a ${activeLimitKmh} zone.`;
    }

    currentSpeedEdgeTier = tier;
    currentSpeedEdgeBadge = badgeText;
    updateScreenEdgeAlert();

    if (speedPill) {
      speedPill.classList.remove('overspeed-alert', 'overspeed-yellow', 'overspeed-orange', 'overspeed-red');
      if (tier === 'red') speedPill.classList.add('overspeed-red', 'overspeed-alert');
      else if (tier === 'orange') speedPill.classList.add('overspeed-orange');
      else if (tier === 'yellow') speedPill.classList.add('overspeed-yellow');
    }
    if (limitDisc) limitDisc.classList.toggle('overspeed-alert', Boolean(tier));

    const tierEscalated = tier && tier !== lastOverspeedTier;
    lastOverspeedTier = tier;
    if (speedAlertsOn && tier && (tierEscalated || now - lastOverspeedAlertAt > 14000)) {
      lastOverspeedAlertAt = now;
      if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
        window.AudioRadar.speakAnnouncement(spokenPhrase, tier === 'red', tier === 'red' ? 'bong' : 'bleep');
      }
    }

    evaluateMotionFocus(t);

    // 3. Approaching NZ Road Signs & TREIS Signs (within 340m)
    let nearestSign = null;
    let nearestDist = Infinity;

    if (activeTreis) {
      nearestSign = {
        id: activeTreis.id,
        icon: '🚧',
        title: `TEMP ${activeTreis.tempLimitKmh || 30} KM/H ROADWORKS`,
        category: 'warning',
        chime: 'bong',
        spoken: `Roadworks sign ahead: ${activeTreis.title}. Temporary speed limit ${activeTreis.tempLimitKmh || 30} kilometres per hour.`
      };
      nearestDist = activeTreis.distM;
    } else if (window.NZ_DATA && Array.isArray(window.NZ_DATA.ROAD_SIGNS)) {
      window.NZ_DATA.ROAD_SIGNS.forEach((s) => {
        const d = window.NZ_DATA.haversineMeters(t.lat, t.lon, s.lat, s.lon);
        if (d <= 340 && d < nearestDist) {
          nearestDist = Math.round(d);
          nearestSign = s;
        }
      });
    }

    if (nearestSign) {
      if (signChip) {
        signChip.classList.add('visible');
        signChip.classList.toggle('sign-chip-speed', nearestSign.category === 'speed');
      }
      if (signIconEl) signIconEl.textContent = nearestSign.icon;
      if (signTextEl) signTextEl.textContent = nearestSign.title;
      if (signDistEl) signDistEl.textContent = `${nearestDist}m`;

      const mapRef = activeTreis ? spokenTreisCooldowns : spokenSignCooldowns;
      const lastSaid = mapRef.get(nearestSign.id) || 0;
      if (now - lastSaid > 30000 && (t.speedKmh >= 8 || t.isSimulating)) {
        mapRef.set(nearestSign.id, now);
        if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
          window.AudioRadar.speakAnnouncement(nearestSign.spoken, false, nearestSign.chime || 'bing');
        }
      }
    } else if (signChip) {
      signChip.classList.remove('visible');
    }
  }

  function updateLaneGuidance(scan, t) {
    const unitLeft = el('lane-unit-left');
    const unitCenter = el('lane-unit-center');
    const unitOpposing = el('lane-unit-opposing');
    const badge = el('lane-guidance-badge');
    const advisory = el('lane-tactical-advisory');
    const trackPill = el('lane-guidance-track-pill');
    const instruction = el('lane-guidance-instruction');
    const detail = el('lane-guidance-detail');

    if (!unitLeft || !instruction) return;

    // Reset lane units
    unitLeft.className = 'lane-unit lane-left-active';
    if (unitCenter) unitCenter.className = 'lane-unit lane-center';
    if (unitOpposing) unitOpposing.className = 'lane-unit lane-opposing';

    if (scan && scan.nearest) {
      const h = scan.nearest;
      const dist = h.distanceM || Math.round(window.NZ_DATA.haversineMeters(t.lat, t.lon, h.lat, h.lon));
      const trk = h.wheelTrack || '';
      const sev = (h.severity || 'Hazard').toUpperCase();
      const isLeftTrack = trk.includes('Left Wheel');
      const isRightTrack = trk.includes('Right Wheel');
      const isSlip = Boolean(h.hazardType && h.hazardType.includes('Slip'));

      if (isLeftTrack) {
        // Pothole on verge / left wheel track -> advise driver to bias right inside lane
        unitLeft.classList.add('hazard-alert-left');
        if (unitCenter) unitCenter.classList.add('guidance-recommended');

        if (badge) {
          badge.textContent = dist <= 60 ? '⚠️ BIAS RIGHT IN LANE' : '⚠️ WATCH LEFT VERGE';
          badge.className = h.severity === 'Rim Bender' ? 'lane-guidance-status-pill stat-danger' : 'lane-guidance-status-pill stat-warning';
        }
        if (advisory) advisory.textContent = 'BIAS CENTER-RIGHT';
        if (trackPill) trackPill.textContent = 'POTHOLE: LEFT TRACK';
        instruction.textContent = `${sev} ON LEFT VERGE (${dist}m) — BIAS RIGHT IN LANE`;
        if (detail) detail.textContent = 'Keep within left carriageway but bias right of lane to clear rim-bender crater.';
      } else if (isRightTrack) {
        // Pothole on centerline / right track -> advise driver to hug left verge
        unitLeft.classList.add('guidance-recommended');
        if (unitCenter) unitCenter.classList.add('hazard-alert-right');

        if (badge) {
          badge.textContent = dist <= 60 ? '⚠️ HUG LEFT VERGE' : '⚠️ WATCH CENTERLINE';
          badge.className = h.severity === 'Rim Bender' ? 'lane-guidance-status-pill stat-danger' : 'lane-guidance-status-pill stat-warning';
        }
        if (advisory) advisory.textContent = 'HUG VERGE';
        if (trackPill) trackPill.textContent = 'POTHOLE: RIGHT TRACK';
        instruction.textContent = `${sev} ON CENTERLINE TRACK (${dist}m) — HUG LEFT VERGE`;
        if (detail) detail.textContent = 'Keep left near verge to avoid centerline defect and oncoming traffic draft.';
      } else {
        // Center lane / both tracks / slip
        unitLeft.classList.add('guidance-recommended');

        if (badge) {
          badge.textContent = isSlip ? '⛔ SLIP / DROPOUT AHEAD' : '⛔ CENTER DEFECT';
          badge.className = 'lane-guidance-status-pill stat-danger';
        }
        if (advisory) advisory.textContent = 'REDUCE SPEED';
        if (trackPill) trackPill.textContent = isSlip ? 'ROAD DROPOUT' : 'CENTER CRATER';
        instruction.textContent = `${h.hazardType || 'POTHOLE'} AHEAD (${dist}m) — REDUCE SPEED & STRADDLE`;
        if (detail) detail.textContent = 'Full carriageway impact risk. Slow down and maintain directional control.';
      }
    } else {
      // Clear road cruise
      if (badge) {
        badge.textContent = '🟢 LANE CLEAR';
        badge.className = 'lane-guidance-status-pill stat-ok';
      }
      if (advisory) advisory.textContent = 'KEEP LEFT';
      if (trackPill) trackPill.textContent = `${t.wheelTrack ? t.wheelTrack.replace(/ \(.*\)/, '') : 'LEFT VERGE'}`;
      instruction.textContent = 'STAY IN LEFT LANE • ROAD CLEAR';
      if (detail) detail.textContent = `${t.cardinal}-Bound ${t.roadName || 'Road Corridor'} • NZ Rule 2.1: Drive on the left`;
    }
  }

  function updateApproachingAlerts() {
    const t = window.GeoLaneEngine.getState();
    const scan = window.GeoLaneEngine.scanApproachingHazards(state.cachedHazards);

    const banner = el('geiger-banner');
    const zoneTitle = el('geiger-zone-title');
    const distReadout = el('geiger-distance-readout');
    const detailLine = el('geiger-detail-line');

    const craterBand = el('band-CRATER');
    const bumpBand = el('band-BUMP');
    const slipBand = el('band-SLIP');
    const wetBand = el('band-WET');

    if (scan.nearest) {
      const alertInfo = window.AudioRadar.evaluateProximityAlert(
        scan.nearest.distanceM,
        t.speedKmh,
        scan.isCluster,
        t.isSimulating
      );
      if (banner) banner.className = `cockpit-hazard-toast has-hazard level-${alertInfo.level}`;
      if (zoneTitle) {
        zoneTitle.textContent = scan.isCluster
          ? `CLUSTER (${scan.clusterCount} POTHOLES)`
          : `${scan.nearest.severity.toUpperCase()} AHEAD`;
      }
      if (distReadout) distReadout.textContent = `${scan.nearest.distanceM} m`;
      if (detailLine) {
        const wetTag = scan.nearest.wetWeatherRisk ? ' • 🌧️ WATER-FILLED RISK' : '';
        detailLine.textContent = `${scan.nearest.roadName} • ${scan.nearest.wheelTrack} • Conf ${scan.nearest.confidenceScore}% (${scan.nearest.confirmations}x)${wetTag}`;
      }

      if (craterBand) craterBand.classList.toggle('active-danger', scan.nearest.severity === 'Rim Bender');
      if (bumpBand) bumpBand.classList.toggle('active-band', scan.nearest.severity === 'Bump');
      if (slipBand) {
        slipBand.classList.toggle(
          'active-danger',
          Boolean(scan.nearest.hazardType && scan.nearest.hazardType.includes('Slip'))
        );
      }
      if (wetBand) wetBand.classList.toggle('active-danger', Boolean(scan.nearest.wetWeatherRisk));

      updateGeigerSegments(alertInfo.level * 2);

      const prof = scan.profile || (window.GeoLaneEngine.getProximityProfile ? window.GeoLaneEngine.getProximityProfile(t.speedKmh) : { mode: 'URBAN', sonarRangeM: 200, alertRangeM: 280, impactM: 45, passByM: 32 });
      activeRadarRangeM = prof.sonarRangeM;
      activeRadarMode = prof.mode;
      activeProximityRangeM = prof.alertRangeM || prof.sonarRangeM;
      activeProximityImpactM = prof.impactM || 35;
      activeProximityTarget = scan.nearest.distanceM <= activeProximityRangeM ? scan.nearest : null;

      if (window.AudioRadar && window.AudioRadar.speakAnnouncement && scan.nearest.distanceM <= prof.alertRangeM) {
        const h = scan.nearest;
        const isLeft = Boolean(h.wheelTrack && h.wheelTrack.includes('Left Wheel'));
        const advice = prof.mode === 'WALK' ? `${Math.round(h.distanceM)} metres ahead.` : isLeft ? 'Steer right.' : 'Hug verge.';
        if (h.severity === 'Rim Bender' && (!state.lastSpokenHazardId || state.lastSpokenHazardId !== h.id)) {
          state.lastSpokenHazardId = h.id;
          window.AudioRadar.speakAnnouncement(
            prof.mode === 'WALK'
              ? `Pothole alert. ${h.roadName || 'Target'} ${advice}`
              : `Caution. Rim Bender ahead in ${isLeft ? 'left track' : 'centerline track'}. ${advice}`,
            false,
            'bong'
          );
        } else if (h.hazardType && h.hazardType.includes('Slip') && (!state.lastSpokenHazardId || state.lastSpokenHazardId !== h.id)) {
          state.lastSpokenHazardId = h.id;
          window.AudioRadar.speakAnnouncement(`Alert. Road slip ahead. Reduce speed.`, false, 'bong');
        } else if (scan.isCluster && (!state.lastSpokenClusterTime || Date.now() - state.lastSpokenClusterTime > 25000)) {
          state.lastSpokenClusterTime = Date.now();
          window.AudioRadar.speakAnnouncement('Warning. Degraded road surface. Crater cluster ahead.', false, 'bong');
        }
      }

      if (scan.nearest.distanceM <= prof.sonarRangeM) {
        activeRadarTarget = scan.nearest;
        const circCanvas = el('circular-radar-canvas');
        if (circCanvas) circCanvas.classList.add('active-sweep');
        if (window.AudioRadar && window.AudioRadar.playSubmarinePing) {
          window.AudioRadar.playSubmarinePing(scan.nearest.distanceM, false, prof.sonarRangeM);
        }
      } else {
        activeRadarTarget = null;
        const circCanvas = el('circular-radar-canvas');
        if (circCanvas) circCanvas.classList.remove('active-sweep');
      }
      updateScreenEdgeAlert();

      if (scan.nearest.distanceM <= prof.passByM && state.passByPromptHazardId !== scan.nearest.id) {
        triggerPassByPrompt(scan.nearest);
      }
    } else {
      activeRadarTarget = null;
      activeProximityTarget = null;
      const circCanvas = el('circular-radar-canvas');
      if (circCanvas) circCanvas.classList.remove('active-sweep');
      updateScreenEdgeAlert();

      if (state.lastSpokenHazardId) {
        state.lastSpokenHazardId = null;
      }
      if (banner) banner.className = 'cockpit-hazard-toast';
      if (zoneTitle) zoneTitle.textContent = 'CORRIDOR CLEAR';
      if (distReadout) distReadout.textContent = 'CLEAR';
      if (detailLine) {
        detailLine.textContent = `Scanning ${t.cardinal}-Bound Left-Hand Lane (±45° cone) • Opposite-lane potholes suppressed`;
      }
      if (craterBand) craterBand.classList.remove('active-danger');
      if (bumpBand) bumpBand.classList.remove('active-band');
      if (slipBand) slipBand.classList.remove('active-danger');
      if (wetBand) wetBand.classList.remove('active-danger');
      updateGeigerSegments(0);
    }

    updateLaneGuidance(scan, t);

    if (window.RimReaperMaps) window.RimReaperMaps.updateRadarMap();
    renderApproachingMiniList(scan.approachingList);
    renderDriverStatsBar();
  }

  function renderCircularRadarOverlay() {
    const circ = el('circular-radar-canvas');
    if (!circ) return;
    const rangeM = Math.max(30, Number(activeRadarRangeM) || 200);
    if (!activeRadarTarget || activeRadarTarget.distanceM > rangeM) {
      circ.classList.remove('active-sweep');
      return;
    }
    circ.classList.add('active-sweep');
    const rect = circ.parentElement.getBoundingClientRect();
    const tw = Math.max(240, Math.floor(rect.width));
    const th = Math.max(200, Math.floor(rect.height));
    if (circ.width !== tw || circ.height !== th) {
      circ.width = tw;
      circ.height = th;
    }
    const cctx = circ.getContext('2d');
    const cx = tw * 0.5;
    const cy = th * 0.75;
    const maxR = Math.min(tw * 0.46, th * 0.62);
    cctx.clearRect(0, 0, tw, th);

    // Subtle sonar backdrop tint inside radar disc
    const bgGrad = cctx.createRadialGradient(cx, cy, 4, cx, cy, maxR);
    bgGrad.addColorStop(0, 'rgba(10, 28, 22, 0.36)');
    bgGrad.addColorStop(1, 'rgba(6, 16, 14, 0.12)');
    cctx.fillStyle = bgGrad;
    cctx.beginPath();
    cctx.arc(cx, cy, maxR, 0, Math.PI * 2);
    cctx.fill();

    // 4 Dynamic Concentric Sonar Rings scaled relative to speed (Walk 45m / Urban 200m / Highway 350m)
    [0.25, 0.5, 0.75, 1.0].forEach((f, idx) => {
      cctx.strokeStyle = idx === 3 ? 'rgba(78, 222, 163, 0.65)' : 'rgba(78, 222, 163, 0.35)';
      cctx.lineWidth = idx === 3 ? 2 : 1.25;
      cctx.beginPath();
      cctx.arc(cx, cy, maxR * f, 0, Math.PI * 2);
      cctx.stroke();

      cctx.fillStyle = 'rgba(180, 245, 220, 0.85)';
      cctx.font = 'bold 11px monospace';
      cctx.fillText(`${Math.round(rangeM * f)}m`, cx + 4, cy - maxR * f + 12);
    });

    // Crosshairs
    cctx.strokeStyle = 'rgba(78, 222, 163, 0.22)';
    cctx.lineWidth = 1;
    cctx.beginPath();
    cctx.moveTo(cx - maxR, cy);
    cctx.lineTo(cx + maxR, cy);
    cctx.moveTo(cx, cy - maxR);
    cctx.lineTo(cx, cy + maxR);
    cctx.stroke();

    // Rotating 360° Circular Sonar Sweep Cone (accelerates as target gets closer)
    const distM = Math.max(3, Number(activeRadarTarget.distanceM || rangeM * 0.75));
    const speedStep = 0.045 + (1 - Math.min(1, distM / rangeM)) * 0.055;
    circularSweepAngle = (circularSweepAngle + speedStep) % (Math.PI * 2);

    const sweepGrad = cctx.createRadialGradient(cx, cy, 4, cx, cy, maxR);
    sweepGrad.addColorStop(0, 'rgba(78, 222, 163, 0.45)');
    sweepGrad.addColorStop(1, 'rgba(56, 189, 248, 0.06)');
    cctx.fillStyle = sweepGrad;
    cctx.beginPath();
    cctx.moveTo(cx, cy);
    cctx.arc(cx, cy, maxR, circularSweepAngle - 0.68, circularSweepAngle);
    cctx.closePath();
    cctx.fill();

    cctx.strokeStyle = '#4edea3';
    cctx.lineWidth = 2.5;
    cctx.beginPath();
    cctx.moveTo(cx, cy);
    cctx.lineTo(cx + Math.cos(circularSweepAngle) * maxR, cy + Math.sin(circularSweepAngle) * maxR);
    cctx.stroke();

    // Target Pothole Blip positioned by relative distance
    const frac = Math.max(0.08, Math.min(0.96, distM / rangeM));
    const trk = String(activeRadarTarget.wheelTrack || '');
    const lateralAngle = trk.includes('Left Wheel') ? -0.22 : trk.includes('Right Wheel') ? 0.22 : 0;
    const blipAngle = -Math.PI / 2 + lateralAngle;
    const bx = cx + Math.cos(blipAngle) * maxR * frac;
    const by = cy + Math.sin(blipAngle) * maxR * frac;
    const pulse = (Date.now() % 800) / 800;

    cctx.strokeStyle = 'rgba(239, 68, 68, ' + (1 - pulse).toFixed(2) + ')';
    cctx.lineWidth = 2.5;
    cctx.beginPath();
    cctx.arc(bx, by, 8 + pulse * 18, 0, Math.PI * 2);
    cctx.stroke();

    cctx.fillStyle = activeRadarTarget.severity === 'Rim Bender' ? '#ef4444' : '#f97316';
    cctx.beginPath();
    cctx.arc(bx, by, 8, 0, Math.PI * 2);
    cctx.fill();
    cctx.strokeStyle = '#ffffff';
    cctx.lineWidth = 2;
    cctx.stroke();

    cctx.fillStyle = '#ffffff';
    cctx.font = 'bold 12px monospace';
    cctx.fillText(`${Math.round(distM)}m`, bx + 12, by + 4);
  }

  function render3DRoadOverlay() {
    const ov = el('road-3d-overlay-canvas');
    if (!ov) return;
    if (!roadOverlayEnabled) {
      ov.classList.remove('active-overlay');
      return;
    }
    ov.classList.add('active-overlay');
    const rect = ov.parentElement.getBoundingClientRect();
    const tw = Math.max(240, Math.floor(rect.width));
    const th = Math.max(200, Math.floor(rect.height));
    if (ov.width !== tw || ov.height !== th) {
      ov.width = tw;
      ov.height = th;
    }
    const octx = ov.getContext('2d');
    octx.clearRect(0, 0, tw, th);

    const cx = tw * 0.5;
    const topY = th * 0.44;
    const botY = th * 0.96;
    const topHalfW = tw * 0.13;
    const botHalfW = tw * 0.42;

    const isRightLane = activeRoadLane === 'Right Lane';

    // Draw Left Lane & Right Lane perspective surfaces
    const drawLaneQuad = (xTop1, xTop2, xBot1, xBot2, fillStyle) => {
      octx.fillStyle = fillStyle;
      octx.beginPath();
      octx.moveTo(xTop1, topY);
      octx.lineTo(xTop2, topY);
      octx.lineTo(xBot2, botY);
      octx.lineTo(xBot1, botY);
      octx.closePath();
      octx.fill();
    };

    // Left Lane quad
    drawLaneQuad(
      cx - topHalfW,
      cx,
      cx - botHalfW,
      cx,
      !isRightLane ? 'rgba(78, 222, 163, 0.14)' : 'rgba(148, 163, 184, 0.06)'
    );
    // Right Lane quad
    drawLaneQuad(
      cx,
      cx + topHalfW,
      cx,
      cx + botHalfW,
      isRightLane ? 'rgba(78, 222, 163, 0.14)' : 'rgba(148, 163, 184, 0.06)'
    );

    // Highlight approaching pothole's lane position (Left / Middle / Right) only when a hazard is ahead
    if (activeRadarTarget && activeRadarTarget.distanceM <= 250) {
      const hTrk = String(activeRadarTarget.wheelTrack || '');
      const hIdx = hTrk.includes('Left Wheel') ? 0 : hTrk.includes('Right Wheel') ? 2 : 1;
      const hRightLane = String(activeRadarTarget.laneSide || '').includes('Right');
      const laneTopStart = hRightLane ? cx : cx - topHalfW;
      const laneBotStart = hRightLane ? cx : cx - botHalfW;
      drawLaneQuad(
        laneTopStart + (topHalfW / 3) * hIdx,
        laneTopStart + (topHalfW / 3) * (hIdx + 1),
        laneBotStart + (botHalfW / 3) * hIdx,
        laneBotStart + (botHalfW / 3) * (hIdx + 1),
        'rgba(239, 68, 68, 0.24)'
      );
    }

    // Road Edges & Yellow Centerline
    octx.strokeStyle = !isRightLane ? 'rgba(78, 222, 163, 0.85)' : 'rgba(148, 163, 184, 0.45)';
    octx.lineWidth = 2.5;
    octx.beginPath();
    octx.moveTo(cx - topHalfW, topY);
    octx.lineTo(cx - botHalfW, botY);
    octx.stroke();

    octx.strokeStyle = isRightLane ? 'rgba(78, 222, 163, 0.85)' : 'rgba(148, 163, 184, 0.45)';
    octx.lineWidth = 2.5;
    octx.beginPath();
    octx.moveTo(cx + topHalfW, topY);
    octx.lineTo(cx + botHalfW, botY);
    octx.stroke();

    octx.strokeStyle = 'rgba(250, 204, 21, 0.9)';
    octx.lineWidth = 2.5;
    octx.setLineDash([12, 10]);
    octx.beginPath();
    octx.moveTo(cx, topY);
    octx.lineTo(cx, botY);
    octx.stroke();
    octx.setLineDash([]);

    // Active lane label pill at bottom of overlay
    const pillText = `3D OVERLAY · ${activeRoadLane.toUpperCase()}`;
    octx.font = 'bold 11px monospace';
    const textW = octx.measureText(pillText).width + 18;
    octx.fillStyle = 'rgba(16, 19, 27, 0.88)';
    octx.fillRect(cx - textW / 2, botY - 26, textW, 20);
    octx.strokeStyle = '#4edea3';
    octx.lineWidth = 1;
    octx.strokeRect(cx - textW / 2, botY - 26, textW, 20);
    octx.fillStyle = '#4edea3';
    octx.fillText(pillText, cx - textW / 2 + 9, botY - 12);
  }

  function startRadarCanvasLoop() {
    const canvas = el('radar-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    function frame() {
      if (state.currentViewIdx !== 0 || standbyActive) {
        requestAnimationFrame(frame);
        return;
      }
      render3DRoadOverlay();
      renderCircularRadarOverlay();

      const splitWrap = el('radar-display-split');
      if (splitWrap && (splitWrap.classList.contains('mode-cockpit-clean') || splitWrap.classList.contains('mode-map-only'))) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        requestAnimationFrame(frame);
        return;
      }
      const rect = canvas.parentElement.getBoundingClientRect();
      const targetW = Math.max(180, Math.floor(rect.width));
      const targetH = Math.max(100, Math.floor(rect.height));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const w = canvas.width;
      const h = canvas.height;
      const horizonY = h * 0.14;
      const bottomY = h * 0.94;
      const cx = w * 0.5;

      ctx.clearRect(0, 0, w, h);

      const topHalfW = w * 0.12;
      const botHalfW = w * 0.44;
      const is3dCockpit = splitWrap && splitWrap.classList.contains('mode-3d-cockpit');

      if (is3dCockpit) {
        // 3D / Lanes Perspective NZ Keep-Left Overlay over 3D Road Map
        const laneTopY = h * 0.42;
        const laneTopHalfW = w * 0.11;
        const laneBotHalfW = w * 0.41;

        ctx.fillStyle = 'rgba(0, 245, 140, 0.08)';
        ctx.beginPath();
        ctx.moveTo(cx - laneTopHalfW, laneTopY);
        ctx.lineTo(cx, laneTopY);
        ctx.lineTo(cx, bottomY);
        ctx.lineTo(cx - laneBotHalfW, bottomY);
        ctx.closePath();
        ctx.fill();

        // Left Verge Neon Edge
        ctx.strokeStyle = 'rgba(0, 245, 140, 0.72)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(cx - laneTopHalfW, laneTopY);
        ctx.lineTo(cx - laneBotHalfW, bottomY);
        ctx.stroke();

        // Opposing Lane Subtle Right Edge
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(cx + laneTopHalfW, laneTopY);
        ctx.lineTo(cx + laneBotHalfW, bottomY);
        ctx.stroke();

        // NZ Yellow Dashed Centerline
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([12, 10]);
        ctx.beginPath();
        ctx.moveTo(cx, laneTopY);
        ctx.lineTo(cx, bottomY);
        ctx.stroke();
        ctx.setLineDash([]);

        // Distance Gates (100m & 250m)
        [
          { frac: 0.74, label: '100m' },
          { frac: 0.42, label: '250m' }
        ].forEach((m) => {
          const y = laneTopY + (bottomY - laneTopY) * m.frac;
          const halfW = laneTopHalfW + (laneBotHalfW - laneTopHalfW) * m.frac;
          ctx.strokeStyle = 'rgba(0, 212, 255, 0.24)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(cx - halfW, y);
          ctx.lineTo(cx + halfW, y);
          ctx.stroke();
          ctx.fillStyle = 'rgba(0, 212, 255, 0.8)';
          ctx.font = 'bold 10px monospace';
          ctx.fillText(m.label, cx - halfW + 6, y - 4);
        });

        // Dynamic Lane Guidance Trajectory Beam in 3D / Lanes View
        const scan = window.GeoLaneEngine.scanApproachingHazards(state.cachedHazards);
        let laneBiasX = 0;
        let alertLabel = '';
        if (scan && scan.nearest && scan.nearest.distanceM <= 350) {
          if (scan.nearest.wheelTrack && scan.nearest.wheelTrack.includes('Left Wheel')) {
            laneBiasX = w * 0.09; // Bias right in lane
            alertLabel = '⤹ BIAS RIGHT';
          } else if (scan.nearest.wheelTrack && scan.nearest.wheelTrack.includes('Right Wheel')) {
            laneBiasX = -w * 0.07; // Hug verge
            alertLabel = '⤸ HUG VERGE';
          }
        }

        const guideY1 = h * 0.62;
        const guideY2 = h * 0.92;
        const startX = cx - w * 0.17;
        const endX = cx - w * 0.06 + laneBiasX;

        ctx.strokeStyle = laneBiasX !== 0 ? 'rgba(0, 212, 255, 0.85)' : 'rgba(0, 245, 140, 0.65)';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(startX, guideY2);
        ctx.quadraticCurveTo(startX + (endX - startX) * 0.6, (guideY1 + guideY2) * 0.5, endX, guideY1);
        ctx.stroke();

        if (alertLabel) {
          ctx.fillStyle = '#00d4ff';
          ctx.font = 'bold 11px monospace';
          ctx.fillText(alertLabel, endX - 35, guideY1 - 8);
        }
      } else {
        ctx.fillStyle = 'rgba(0, 245, 140, 0.09)';
        ctx.beginPath();
        ctx.moveTo(cx - topHalfW, horizonY);
        ctx.lineTo(cx, horizonY);
        ctx.lineTo(cx, bottomY);
        ctx.lineTo(cx - botHalfW, bottomY);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
        ctx.beginPath();
        ctx.moveTo(cx, horizonY);
        ctx.lineTo(cx + topHalfW, horizonY);
        ctx.lineTo(cx + botHalfW, bottomY);
        ctx.lineTo(cx, bottomY);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = 'rgba(0, 245, 140, 0.75)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(cx - topHalfW, horizonY);
        ctx.lineTo(cx - botHalfW, bottomY);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(155, 176, 201, 0.35)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx + topHalfW, horizonY);
        ctx.lineTo(cx + botHalfW, bottomY);
        ctx.stroke();

        ctx.strokeStyle = '#ffb000';
        ctx.lineWidth = 3;
        ctx.setLineDash([14, 12]);
        ctx.beginPath();
        ctx.moveTo(cx, horizonY);
        ctx.lineTo(cx, bottomY);
        ctx.stroke();
        ctx.setLineDash([]);

        const distMarkers = [
          { d: 100, frac: 0.78, label: '100m BRACE' },
          { d: 250, frac: 0.56, label: '250m CAUTION' },
          { d: 450, frac: 0.36, label: '450m APPROACH' },
          { d: 700, frac: 0.2, label: '700m HORIZON' }
        ];

        distMarkers.forEach((m) => {
          const y = horizonY + (bottomY - horizonY) * m.frac;
          const halfW = topHalfW + (botHalfW - topHalfW) * m.frac;
          ctx.strokeStyle = 'rgba(0, 212, 255, 0.2)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(cx - halfW, y);
          ctx.lineTo(cx + halfW, y);
          ctx.stroke();

          ctx.fillStyle = 'rgba(155, 176, 201, 0.75)';
          ctx.font = 'bold 10px monospace';
          ctx.fillText(m.label, cx - halfW + 6, y - 4);
        });

        ctx.fillStyle = '#00f58c';
        ctx.font = 'bold 11px monospace';
        ctx.fillText('▲ NZ KEEP-LEFT LANE (ACTIVE)', cx - botHalfW + 10, bottomY - 10);
        ctx.fillStyle = 'rgba(155, 176, 201, 0.5)';
        ctx.fillText('▼ OPPOSING LANE (IGNORED)', cx + 14, bottomY - 10);
      }

      const t = window.GeoLaneEngine.getState();
      state.cachedHazards.forEach((hz) => {
        if (hz.status === 'Fixed') return;
        const distM = window.NZ_DATA.haversineMeters(t.lat, t.lon, hz.lat, hz.lon);
        if (distM > 800) return;

        const sameDirection = Math.abs(((t.heading - hz.heading + 540) % 360) - 180) <= 45;
        const progress = Math.max(0.05, Math.min(0.95, 1 - distM / 800));
        const y = horizonY + (bottomY - horizonY) * progress;
        const laneHalfW = topHalfW + (botHalfW - topHalfW) * progress;

        let trackOffset = -0.52;
        if (hz.wheelTrack && hz.wheelTrack.includes('Left Wheel')) trackOffset = -0.76;
        else if (hz.wheelTrack && hz.wheelTrack.includes('Right Wheel')) trackOffset = -0.25;

        const px = sameDirection ? cx + laneHalfW * trackOffset : cx + laneHalfW * 0.5;
        const radius = Math.max(5, 11 * progress);

        ctx.fillStyle = !sameDirection
          ? 'rgba(130, 150, 175, 0.3)'
          : hz.severity === 'Rim Bender'
          ? '#ff2a2a'
          : hz.severity === 'Bump'
          ? '#ffb000'
          : '#00d4ff';

        ctx.beginPath();
        ctx.ellipse(px, y, radius * 1.35, radius * 0.75, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        if (sameDirection) {
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 10px monospace';
          ctx.fillText(`${hz.severity.toUpperCase()} (${Math.round(distM)}m)`, px + radius + 6, y + 3);
        }
      });

      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  }

  return {
    runBootSequence,
    dismissSplashIntoSplitMap,
    runPostBootStartupSequence,
    openRoadAlertsModal,
    closeRoadAlertsModal,
    openDestinationModal,
    closeDestinationModal,
    selectDestinationForDrive,
    searchAndSelectDestination,
    renderDestinationSearchDropdown,
    hideDestinationSearchDropdown,
    handleQuickLog,
    refreshTelemetryAndHUD,
    handlePassByResponse,
    startRadarCanvasLoop,
    renderDriverStatsBar,
    isVehicleInMotion,
    isAutoHideToolbarsEnabled,
    toggleAutoHideToolbars,
    revealToolbarsTemporarily,
    clearJourneyFocus,
    guardOperationWhileDriving,
    confirmPassengerSafety,
    dismissSafetyBackToDrive,
    setDrivingFocusMode,
    isRoadOverlayEnabled,
    toggleRoadOverlay,
    getActiveRoadLane,
    setActiveRoadLane,
    isStandbyActive,
    enterStandbyMode,
    exitStandbyMode,
    getSavedHomeAddress,
    updateHomeAddressUI,
    openHomeAddressModal,
    closeHomeAddressModal,
    skipHomeAddress,
    useCurrentGpsForHome,
    saveHomeAddress,
    maybePromptHomeAddress,
    openCopilotCheckModal,
    closeCopilotCheckModal,
    handleCopilotYes,
    handleCopilotNo,
    openWalkTestModal,
    closeWalkTestModal,
    addWalkTestByAddress,
    dropWalkTestAhead,
    clearWalkTestPotholes,
    openJourneyMergeModal,
    closeJourneyMergeModal,
    confirmMergeJourneyData,
    endCurrentJourneyAndPromptMerge,
    openCastModal,
    closeCastModal,
    startScreenCast,
    stopScreenCast,
    openExternalFullscreenCast
  };
})();
