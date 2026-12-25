/**
 * Rim-Reaper-NZ — Main Application Orchestrator
 */

window.RimReaperApp = (function () {
  const {
    VIEWS,
    state,
    el,
    bind,
    updateClock,
    showToast,
    applyLanguage,
    showView,
    nextSlide,
    prevSlide,
    toggleSettingsSheet,
    initKeyboardControls
  } = window.RimReaperCore;

  async function init() {
    updateClock();
    setInterval(updateClock, 1000);

    state.cachedHazards = await window.RimReaperDB.getAllHazards();
    state.selectedHazardId = state.cachedHazards[0] ? state.cachedHazards[0].id : null;

    window.RimReaperLog.populateTownSelects();
    initKeyboardControls();
    window.RimReaperMaps.initLeafletMaps();
    window.RimReaperDrive.startRadarCanvasLoop();

    const isNativeCapacitor = Boolean(
      window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()
    );
    if (isNativeCapacitor) {
      document.querySelectorAll('.web-only-link').forEach((node) => {
        node.style.display = 'none';
      });
    }
    if ('serviceWorker' in navigator && !isNativeCapacitor) {
      let swReloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (swReloading) return;
        swReloading = true;
        window.location.reload();
      });
      navigator.serviceWorker
        .register('./sw.js', { scope: './' })
        .then((reg) => {
          if (reg && reg.update) reg.update().catch(() => {});
        })
        .catch(() => {});
    }

    window.RimReaperDB.onUpdate(async (type, payload) => {
      if (type === 'telemetry_override' && payload) {
        window.GeoLaneEngine.setManualTelemetry(payload, null, false);
      }
      state.cachedHazards = await window.RimReaperDB.getAllHazards();
      window.RimReaperDrive.refreshTelemetryAndHUD();
      if (state.currentViewIdx === 1) window.RimReaperLog.renderReviewTable();
      if (state.currentViewIdx === 2) window.RimReaperLog.runCorridorScan();
      if (state.currentViewIdx === 3) {
        window.RimReaperReport.renderCouncilPreview('email');
        window.RimReaperReport.renderLeagueTable();
      }
    });

    // Navigation Tabs (1. DRIVE, 2. LOG, 3. ROUTE, 4. REPORT) — Guard non-Drive tabs while moving
    VIEWS.forEach((v, idx) => {
      bind(`tab-${v}`, 'click', () => {
        if (idx === 0) {
          showView(0);
          return;
        }
        window.RimReaperDrive.guardOperationWhileDriving(() => showView(idx));
      });
    });

    // Settings Sheet Open/Close (Guarded while in motion -> asks for passenger)
    bind('btn-open-settings', 'click', () => {
      window.RimReaperDrive.guardOperationWhileDriving(() => toggleSettingsSheet());
    });
    bind('btn-drive-settings', 'click', () => {
      window.RimReaperDrive.guardOperationWhileDriving(() => toggleSettingsSheet(true));
    });
    bind('btn-close-settings', 'click', () => toggleSettingsSheet(false));
    bind('settings-sheet-backdrop', 'click', () => toggleSettingsSheet(false));

    // Driving Focus Restore Toolbars & Safety Warning Modal Controls
    bind('btn-restore-toolbars', 'click', () => {
      window.RimReaperDrive.guardOperationWhileDriving(() => {
        window.RimReaperDrive.revealToolbarsTemporarily();
      });
    });
    bind('btn-safety-back-drive', 'click', () => window.RimReaperDrive.dismissSafetyBackToDrive());
    bind('driving-safety-backdrop', 'click', () => window.RimReaperDrive.dismissSafetyBackToDrive());
    bind('btn-safety-confirm-passenger', 'click', () => window.RimReaperDrive.confirmPassengerSafety());

    // Splash Screen Power-On & Replay Boot
    bind('btn-splash-boot', 'click', () => {
      if (window.AudioRadar && window.AudioRadar.ensureVoiceArmed) window.AudioRadar.ensureVoiceArmed();
      window.RimReaperDrive.dismissSplashIntoSplitMap();
    });
    bind('splash-logo-img', 'click', () => {
      if (window.AudioRadar && window.AudioRadar.ensureVoiceArmed) window.AudioRadar.ensureVoiceArmed();
      window.RimReaperDrive.dismissSplashIntoSplitMap();
    });
    bind('btn-boot-sweep', 'click', () => window.RimReaperDrive.runBootSequence(true));

    // Transparent tap anywhere on splash unlocks mobile Web Audio, voice recognition & permissions
    const splashScreen = el('boot-splash-screen');
    if (splashScreen) {
      splashScreen.addEventListener('pointerdown', () => {
        if (window.AudioRadar && window.AudioRadar.ensureContext) window.AudioRadar.ensureContext();
        if (window.AudioRadar && window.AudioRadar.ensureVoiceArmed) window.AudioRadar.ensureVoiceArmed();
        if (window.GeoLaneEngine && window.GeoLaneEngine.requestMobileHardwarePermissions) {
          window.GeoLaneEngine.requestMobileHardwarePermissions();
        }
      }, { passive: true });
    }
    document.addEventListener(
      'pointerdown',
      () => {
        if (window.AudioRadar && window.AudioRadar.ensureContext) window.AudioRadar.ensureContext();
        if (window.AudioRadar && window.AudioRadar.ensureVoiceArmed) window.AudioRadar.ensureVoiceArmed();
      },
      { once: true, passive: true }
    );

    // Single Map/3D-Lane/Split Cycle Button on Map Corner
    bind('btn-cycle-view', 'click', () => window.RimReaperMaps.cycleRadarViewMode());

    // Single Location Bar on Map (Tap to Re-Locate Device)
    const triggerLocateMe = () => {
      if (window.RimReaperMaps && window.RimReaperMaps.focusDeviceLocationOnMap) {
        window.RimReaperMaps.focusDeviceLocationOnMap(false);
      }
      window.GeoLaneEngine.locateMeNow((res) => {
        if (res && res.ok) {
          window.RimReaperMaps.focusDeviceLocationOnMap(false);
          showToast(
            `📍 DEVICE LOCATED: ${res.state.placeLabel || res.state.roadName} (${res.state.lat.toFixed(5)}, ${res.state.lon.toFixed(5)})`
          );
        } else {
          if (res && res.httpsRequired && el('btn-https-switch')) {
            el('btn-https-switch').style.display = 'inline-flex';
          }
          showToast(res ? res.message : 'Location Lock Failed');
        }
      });
    };
    bind('map-device-location-bar', 'click', triggerLocateMe);
    bind('map-loc-text', 'click', triggerLocateMe);
    bind('btn-locate-me', 'click', triggerLocateMe);

    // Drive Simulator (Inside Settings Sheet & Desktop Side Panel)
    const toggleSimDrive = () => {
      if (window.RimReaperDB.isFakeDataDisabled && window.RimReaperDB.isFakeDataDisabled()) {
        showToast('Fake data & simulation disabled. Re-enable in Settings to run simulator.');
        return;
      }
      const corridor = el('sim-corridor-select') ? el('sim-corridor-select').value : 'CHCH-DANIELS';
      const active = window.GeoLaneEngine.toggleDriveSimulation(corridor, () => {
        window.RimReaperDrive.refreshTelemetryAndHUD();
      });
      if (el('btn-sim-drive')) {
        el('btn-sim-drive').textContent = active ? '⏹ STOP SIM DRIVE' : '▶ SIMULATE NZ DRIVE';
        el('btn-sim-drive').className = active ? 'btn btn-primary' : 'btn btn-success';
      }
      toggleSettingsSheet(false);
    };
    bind('btn-sim-drive', 'click', toggleSimDrive);

    // Toggle All Fake Data (Pure Live Sensors Mode)
    const updateFakeDataUI = (disabled) => {
      const btn = el('btn-toggle-fake-data');
      const badge = el('fake-data-badge');
      const note = el('fake-data-status-note');
      const simBtn = el('btn-sim-drive');

      if (disabled) {
        if (btn) {
          btn.textContent = 'Enable Demo Sandbox (15 Sample Hazards)';
          btn.className = 'btn btn-outline';
        }
        if (badge) {
          badge.textContent = 'Real Sensors Only';
          badge.className = 'status-pill stat-fixed';
        }
        if (note) {
          note.textContent = 'Zero mock data active. Database and radar operate 100% on live device GPS fixes and hardware motion sensors.';
        }
        if (simBtn) {
          simBtn.textContent = 'Simulator Locked (Real Mode)';
          simBtn.disabled = true;
          simBtn.className = 'btn btn-outline';
        }
      } else {
        if (btn) {
          btn.textContent = 'Disable Demo Sandbox & Purge Samples';
          btn.className = 'btn btn-destructive';
        }
        if (badge) {
          badge.textContent = 'Demo Sandbox Active';
          badge.className = 'status-pill sev-bump';
        }
        if (note) {
          note.textContent = 'Optional 15 sample hazards and road simulator enabled. Disable anytime to return to 100% live sensors.';
        }
        if (simBtn) {
          simBtn.textContent = 'Start Road Simulator';
          simBtn.disabled = false;
          simBtn.className = 'btn btn-primary';
        }
      }
    };

    const toggleFakeData = async () => {
      const isCurrentlyDisabled = window.RimReaperDB.isFakeDataDisabled();
      if (isCurrentlyDisabled) {
        await window.RimReaperDB.restoreFakeData();
        window.GeoLaneEngine.setNoFakeDataMode(false);
        updateFakeDataUI(false);
        if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
          window.AudioRadar.speakAnnouncement('Demo hazards and simulator restored.');
        }
        showToast('ℹ️ DEMO SEED HAZARDS & SIMULATOR RESTORED');
      } else {
        await window.RimReaperDB.purgeAllFakeData();
        window.GeoLaneEngine.setNoFakeDataMode(true);
        updateFakeDataUI(true);
        if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
          window.AudioRadar.speakAnnouncement('Pure sensor mode active. Fake data purged.');
        }
        showToast('🚫 ALL FAKE DATA PURGED — RUNNING 100% ON LIVE HARDWARE SENSORS');
      }
      state.cachedHazards = await window.RimReaperDB.getAllHazards();
      window.RimReaperDrive.refreshTelemetryAndHUD();
      if (window.RimReaperLog) {
        window.RimReaperLog.renderReviewTable();
        window.RimReaperLog.runCorridorScan();
      }
      if (window.RimReaperReport) {
        window.RimReaperReport.renderLeagueTable();
      }
      if (window.RimReaperMaps) {
        window.RimReaperMaps.updateRadarMap(true);
        window.RimReaperMaps.renderReviewMapMarkers();
      }
    };
    bind('btn-toggle-fake-data', 'click', toggleFakeData);
    if (window.RimReaperDB.isFakeDataDisabled) {
      updateFakeDataUI(window.RimReaperDB.isFakeDataDisabled());
    }

    // 3-Color Pothole Severity Buttons on Drive Screen (Yellow = Minor/Ding, Orange = Bump, Red = Severe/Rim Bender)
    bind('btn-log-yellow', 'click', () => window.RimReaperDrive.handleQuickLog('Ding', 'Yellow Minor Button'));
    bind('btn-log-bump', 'click', () => window.RimReaperDrive.handleQuickLog('Bump', 'Orange Bump Button'));
    bind('btn-log-rim', 'click', () => window.RimReaperDrive.handleQuickLog('Rim Bender', 'Red Severe Button'));
    bind('btn-log-slip', 'click', () =>
      window.RimReaperDrive.handleQuickLog('Rim Bender', '1-Tap Slip Button', 'Slip / Washout / Dropout')
    );

    // Real Typeable Top Destination Search Bar + Live Suggestions + Modal Search
    const topDestForm = el('top-dest-form');
    const topDestInput = el('nav-dest-input');
    if (topDestForm && topDestInput) {
      topDestForm.addEventListener('submit', (e) => {
        e.preventDefault();
        if (window.RimReaperDrive && window.RimReaperDrive.searchAndSelectDestination) {
          window.RimReaperDrive.searchAndSelectDestination(topDestInput.value);
        }
      });
      topDestInput.addEventListener('focus', () => {
        if (window.RimReaperDrive && window.RimReaperDrive.renderDestinationSearchDropdown) {
          window.RimReaperDrive.renderDestinationSearchDropdown(topDestInput.value);
        }
      });
      topDestInput.addEventListener('input', () => {
        if (window.RimReaperDrive && window.RimReaperDrive.renderDestinationSearchDropdown) {
          window.RimReaperDrive.renderDestinationSearchDropdown(topDestInput.value);
        }
      });
      document.addEventListener('click', (e) => {
        const wrap = topDestInput.closest('.oled-dest-wrap');
        if (wrap && !wrap.contains(e.target) && window.RimReaperDrive && window.RimReaperDrive.hideDestinationSearchDropdown) {
          window.RimReaperDrive.hideDestinationSearchDropdown();
        }
      });
    }

    bind('btn-dest-voice', 'click', () => {
      const btn = el('btn-dest-voice');
      if (window.AudioRadar && window.AudioRadar.listenOnceForVoice) {
        if (btn) btn.classList.add('listening');
        window.AudioRadar.listenOnceForVoice({
          mode: 'text',
          onResult: (transcript) => {
            if (topDestInput && transcript) {
              topDestInput.value = transcript;
              if (window.RimReaperDrive && window.RimReaperDrive.searchAndSelectDestination) {
                window.RimReaperDrive.searchAndSelectDestination(transcript);
              }
            }
          },
          onEnd: () => {
            if (btn) btn.classList.remove('listening');
          }
        });
      }
    });

    const modalDestForm = el('dest-modal-search-form');
    const modalDestInput = el('dest-modal-search-input');
    if (modalDestForm && modalDestInput) {
      modalDestForm.addEventListener('submit', (e) => {
        e.preventDefault();
        if (window.RimReaperDrive && window.RimReaperDrive.searchAndSelectDestination) {
          window.RimReaperDrive.searchAndSelectDestination(modalDestInput.value);
        }
      });
    }

    // "Where to next?" Saved Quick Picks / Modal Wiring (Guarded while moving)
    bind('btn-open-dest-modal', 'click', () => {
      window.RimReaperDrive.guardOperationWhileDriving(() => {
        if (window.RimReaperDrive && window.RimReaperDrive.openDestinationModal) {
          window.RimReaperDrive.openDestinationModal(false);
        }
      });
    });
    // Live Local Weather Status Modal Wiring
    bind('btn-weather-status', 'click', () => {
      if (window.RimReaperLiveFeeds && window.RimReaperLiveFeeds.openWeatherModal) {
        window.RimReaperLiveFeeds.openWeatherModal();
      }
    });
    bind('btn-close-weather-modal', 'click', () => {
      if (window.RimReaperLiveFeeds && window.RimReaperLiveFeeds.closeWeatherModal) {
        window.RimReaperLiveFeeds.closeWeatherModal();
      }
    });
    bind('weather-modal-backdrop', 'click', () => {
      if (window.RimReaperLiveFeeds && window.RimReaperLiveFeeds.closeWeatherModal) {
        window.RimReaperLiveFeeds.closeWeatherModal();
      }
    });
    bind('btn-refresh-weather', 'click', () => {
      if (window.RimReaperLiveFeeds && window.RimReaperLiveFeeds.runBootCheck) {
        showToast('Refreshing live weather & Waka Kotahi NZTA alerts...');
        window.RimReaperLiveFeeds.runBootCheck(false);
      }
    });
    bind('btn-close-dest-modal', 'click', () => {
      if (window.RimReaperDrive && window.RimReaperDrive.closeDestinationModal) {
        window.RimReaperDrive.closeDestinationModal();
      }
    });
    bind('dest-modal-backdrop', 'click', () => {
      if (window.RimReaperDrive && window.RimReaperDrive.closeDestinationModal) {
        window.RimReaperDrive.closeDestinationModal();
      }
    });
    bind('btn-free-drive-dest', 'click', () => {
      if (window.RimReaperDrive && window.RimReaperDrive.closeDestinationModal) {
        window.RimReaperDrive.closeDestinationModal();
      }
      if (window.GeoLaneEngine && window.GeoLaneEngine.clearActiveJourneyRoute) {
        window.GeoLaneEngine.clearActiveJourneyRoute();
      }
      if (window.RimReaperDrive && window.RimReaperDrive.clearJourneyFocus) {
        window.RimReaperDrive.clearJourneyFocus();
      }
      if (el('nav-dest-label')) el('nav-dest-label').textContent = 'Where to next?';
      if (el('nav-dest-input')) el('nav-dest-input').value = '';
      if (el('nav-dest-eta')) el('nav-dest-eta').style.display = 'none';
      if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
        window.AudioRadar.speakAnnouncement('Free drive active. Logging potholes as you go.', true, 'bing');
      }
    });
    bind('btn-confirm-dest', 'click', () => {
      const sel = el('dest-modal-select');
      const town = sel && window.NZ_DATA ? window.NZ_DATA.TOWNS[Number(sel.value) || 0] : null;
      if (town && window.RimReaperDrive && window.RimReaperDrive.selectDestinationForDrive) {
        window.RimReaperDrive.selectDestinationForDrive(town);
      }
    });
    document.querySelectorAll('.dest-quick-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const needle = btn.getAttribute('data-dest-name') || '';
        const town =
          window.NZ_DATA &&
          window.NZ_DATA.TOWNS.find((t) => t.name.toLowerCase().includes(needle.toLowerCase()));
        if (town && window.RimReaperDrive && window.RimReaperDrive.selectDestinationForDrive) {
          window.RimReaperDrive.selectDestinationForDrive(town);
        }
      });
    });

    // Default car position: middle of the left lane (no wheel track clutter)
    window.GeoLaneEngine.setManualTelemetry({ wheelTrack: 'Center Lane' }, null, false);

    // Active Road Lane Selector Buttons (Left Lane / Right Lane for 3D Overlay)
    document.querySelectorAll('.lane-side-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lane = btn.getAttribute('data-lane') || 'Left Lane';
        if (window.RimReaperDrive && window.RimReaperDrive.setActiveRoadLane) {
          window.RimReaperDrive.setActiveRoadLane(lane);
          showToast(`Active lane set: ${lane}`);
        }
      });
    });
    if (window.RimReaperDrive && window.RimReaperDrive.getActiveRoadLane) {
      const savedLane = window.RimReaperDrive.getActiveRoadLane();
      document.querySelectorAll('.lane-side-btn').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-lane') === savedLane);
      });
    }

    // Co-Pilot 10 km/h Lock-Out Override, Theme, Vehicle Profile, Gravel & Holiday Presets
    bind('btn-copilot-toggle', 'click', () => {
      state.coPilotUnlocked = !state.coPilotUnlocked;
      if (el('btn-copilot-toggle')) {
        el('btn-copilot-toggle').textContent = state.coPilotUnlocked ? 'CO-PILOT: UNLOCKED' : 'CO-PILOT: LOCKED';
        el('btn-copilot-toggle').className = state.coPilotUnlocked ? 'btn btn-success' : 'btn';
      }
      if (window.AudioRadar && window.AudioRadar.speakAnnouncement) {
        window.AudioRadar.speakAnnouncement(state.coPilotUnlocked ? 'Co-pilot unlocked.' : 'Co-pilot locked.');
      }
      window.RimReaperDrive.refreshTelemetryAndHUD();
    });

    bind('theme-select', 'change', (e) => {
      document.body.classList.remove('theme-night-red', 'theme-amber-v1', 'theme-colorblind');
      if (e.target.value !== 'default') document.body.classList.add(e.target.value);
    });

    bind('vehicle-profile-select', 'change', (e) => {
      window.GeoLaneEngine.setProfile(e.target.value);
      showToast(`Vehicle Calibration: ${e.target.value}`);
    });

    bind('chk-gravel-suppress', 'change', (e) => {
      window.GeoLaneEngine.setGravelSuppression(e.target.checked);
      showToast(e.target.checked ? 'Gravel Road Bump Suppression ACTIVE' : 'Gravel Suppression OFF');
    });

    bind('chk-holiday-preset', 'change', (e) => {
      window.GeoLaneEngine.setHolidayPreset(e.target.checked);
      showToast(e.target.checked ? 'NZ Holiday Road Toll High-Alert Preset ACTIVE' : 'Standard Alert Sensitivity');
    });

    bind('chk-treis-overlay', 'change', (e) => {
      if (window.RimReaperMaps && window.RimReaperMaps.setTreisOverlay) {
        window.RimReaperMaps.setTreisOverlay(e.target.checked);
      }
      showToast(e.target.checked ? '🚧 Waka Kotahi NZTA TREIS Roadworks Overlay ON' : 'TREIS Overlay OFF');
    });

    // Mobile 100dvh Sub-Tab Switcher for Views 2 (Log) & 4 (Report)
    document.querySelectorAll('.mobile-subtab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const group = btn.getAttribute('data-subview-group');
        const targetId = btn.getAttribute('data-subview-target');
        if (!group || !targetId) return;
        document.querySelectorAll(`.mobile-subtab-btn[data-subview-group="${group}"]`).forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        document.querySelectorAll(`[data-subview-card="${group}"]`).forEach((card) => {
          card.classList.toggle('mobile-subcard-hidden', card.id !== targetId);
        });
        if (targetId === 'review-card-map' && window.RimReaperMaps) {
          setTimeout(() => window.RimReaperMaps.invalidateReview(), 60);
        }
        if (targetId === 'council-card-qr' && window.RimReaperReport && window.RimReaperReport.renderShareQr) {
          window.RimReaperReport.renderShareQr(window.RimReaperReport.getActiveTargets().report, false);
        }
      });
    });

    bind('chk-battery-saver', 'change', (e) => {
      window.GeoLaneEngine.setBatterySaver(e.target.checked);
      showToast(e.target.checked ? '🔋 Battery Saver & Low-Glare Dimming ACTIVE' : 'Standard Power Mode');
    });

    bind('chk-large-text', 'change', (e) => {
      document.body.classList.toggle('large-text-mode', Boolean(e.target.checked));
      showToast(e.target.checked ? '🔎 Large-Text Accessibility Mode ACTIVE' : 'Standard Font Scale');
    });

    // Helper to sync ON/OFF Settings Toggle Switch Rows
    const syncToggleRow = (id, isOn) => {
      const btn = el(id);
      if (!btn) return;
      btn.classList.toggle('is-on', Boolean(isOn));
      btn.setAttribute('aria-checked', isOn ? 'true' : 'false');
      const pill = btn.querySelector('.settings-toggle-pill');
      if (pill) pill.textContent = isOn ? 'ON' : 'OFF';
    };

    const syncTopAudioPill = (id, isOn) => {
      const pillBtn = el(id);
      if (!pillBtn) return;
      pillBtn.classList.toggle('is-on', Boolean(isOn));
      pillBtn.setAttribute('aria-pressed', isOn ? 'true' : 'false');
    };

    // Separate Dedicated Toggles: Voice, Beeps & Pings (Sound), Speed Alerts (Alerts), Auto-Hide Toolbars, 3D Road Overlay
    const handleToggleSound = () => {
      const bOn = window.AudioRadar.toggleBeeps ? window.AudioRadar.toggleBeeps() : !window.AudioRadar.isMuted();
      syncToggleRow('btn-beeps-toggle', bOn);
      syncTopAudioPill('btn-top-sound', bOn);
      showToast(bOn ? 'Sound & sonar pings ON' : 'Sound & sonar pings OFF');
    };
    bind('btn-beeps-toggle', 'click', handleToggleSound);
    bind('btn-top-sound', 'click', handleToggleSound);

    const handleToggleSpeedAlerts = () => {
      const sOn = window.AudioRadar.toggleSpeedAlerts();
      syncToggleRow('btn-speed-alerts-toggle', sOn);
      syncTopAudioPill('btn-top-alerts', sOn);
      showToast(sOn ? 'Speed & road alerts ON' : 'Speed & road alerts OFF');
    };
    bind('btn-speed-alerts-toggle', 'click', handleToggleSpeedAlerts);
    bind('btn-top-alerts', 'click', handleToggleSpeedAlerts);

    bind('btn-motion-hide-toggle', 'click', () => {
      const mOn = window.RimReaperDrive.toggleAutoHideToolbars();
      syncToggleRow('btn-motion-hide-toggle', mOn);
      showToast(mOn ? 'Auto-hide toolbars in motion enabled' : 'Toolbars stay visible while driving');
    });

    bind('btn-road-overlay-toggle', 'click', () => {
      const rOn = window.RimReaperDrive.toggleRoadOverlay();
      syncToggleRow('btn-road-overlay-toggle', rOn);
      showToast(rOn ? '3D Road Overlay enabled' : '3D Road Overlay disabled');
    });

    // Volume Levels (Voice & Beeps/Pings)
    const voiceVolSlider = el('vol-voice-slider');
    const voiceVolVal = el('vol-voice-val');
    if (voiceVolSlider && window.AudioRadar.getVoiceVolume) {
      const vPct = Math.round(window.AudioRadar.getVoiceVolume() * 100);
      voiceVolSlider.value = String(vPct);
      if (voiceVolVal) voiceVolVal.textContent = `${vPct}%`;
      voiceVolSlider.addEventListener('input', (e) => {
        const pct = Number(e.target.value);
        window.AudioRadar.setVoiceVolume(pct / 100);
        if (voiceVolVal) voiceVolVal.textContent = `${pct}%`;
      });
    }

    const beepsVolSlider = el('vol-beeps-slider');
    const beepsVolVal = el('vol-beeps-val');
    if (beepsVolSlider && window.AudioRadar.getBeepsVolume) {
      const bPct = Math.round(window.AudioRadar.getBeepsVolume() * 100);
      beepsVolSlider.value = String(bPct);
      if (beepsVolVal) beepsVolVal.textContent = `${bPct}%`;
      beepsVolSlider.addEventListener('input', (e) => {
        const pct = Number(e.target.value);
        window.AudioRadar.setBeepsVolume(pct / 100);
        if (beepsVolVal) beepsVolVal.textContent = `${pct}%`;
      });
      beepsVolSlider.addEventListener('change', () => {
        if (window.AudioRadar.playSubmarinePing) window.AudioRadar.playSubmarinePing(120, true);
      });
    }

    // Standby Power Saver & Tap-to-Wake
    bind('btn-enter-standby', 'click', () => window.RimReaperDrive.enterStandbyMode());
    bind('standby-overlay', 'click', () => window.RimReaperDrive.exitStandbyMode());

    // Home Address Prompt & Settings Editor + Auto Voice Input
    bind('btn-edit-home', 'click', () => {
      toggleSettingsSheet(false);
      window.RimReaperDrive.openHomeAddressModal(true);
    });
    bind('btn-save-home', 'click', () => window.RimReaperDrive.saveHomeAddress());
    bind('btn-skip-home', 'click', () => window.RimReaperDrive.skipHomeAddress());
    bind('btn-skip-home-x', 'click', () => window.RimReaperDrive.skipHomeAddress());
    bind('home-address-backdrop', 'click', () => window.RimReaperDrive.skipHomeAddress());
    bind('btn-home-use-gps', 'click', () => window.RimReaperDrive.useCurrentGpsForHome());
    bind('btn-voice-home-addr', 'click', () => {
      const btn = el('btn-voice-home-addr');
      const status = el('home-voice-status');
      const input = el('home-address-input');
      if (window.AudioRadar && window.AudioRadar.listenOnceForVoice) {
        if (btn) btn.classList.add('listening');
        if (status) status.textContent = 'Listening for home address...';
        window.AudioRadar.listenOnceForVoice({
          mode: 'text',
          onResult: (transcript) => {
            if (input && transcript) input.value = transcript;
            if (status) status.textContent = `Heard: "${transcript}"`;
          },
          onEnd: () => {
            if (btn) btn.classList.remove('listening');
            if (status && status.textContent === 'Listening for home address...') {
              status.textContent = 'Tap mic to speak or type address';
            }
          }
        });
      }
    });

    // Auto Voice Input on Text Inputs (focus listens cleanly if Web Speech supported)
    ['man-road', 'man-notes'].forEach((inputId) => {
      const inp = el(inputId);
      if (!inp) return;
      inp.addEventListener('focus', () => {
        if (inp.value.trim().length > 0) return;
        if (window.AudioRadar && window.AudioRadar.listenOnceForVoice && window.AudioRadar.isVoiceDesired && window.AudioRadar.isVoiceDesired()) {
          window.AudioRadar.listenOnceForVoice({
            mode: 'text',
            onResult: (transcript) => {
              if (transcript && document.activeElement === inp) {
                inp.value = transcript;
                showToast(`Voice input: "${transcript}"`);
              }
            }
          });
        }
      });
    });

    // Post-Journey Co-Pilot Present Check Modal Controls
    bind('btn-copilot-yes', 'click', () => window.RimReaperDrive.handleCopilotYes());
    bind('btn-copilot-no', 'click', () => window.RimReaperDrive.handleCopilotNo());
    bind('btn-copilot-close', 'click', () => window.RimReaperDrive.closeCopilotCheckModal());
    bind('copilot-check-backdrop', 'click', () => window.RimReaperDrive.closeCopilotCheckModal());

    // Walk Test (Neighbour House Potholes) Modal Controls
    bind('btn-open-walk-test', 'click', () => window.RimReaperDrive.openWalkTestModal());
    bind('btn-close-walk-test', 'click', () => window.RimReaperDrive.closeWalkTestModal());
    bind('walk-test-backdrop', 'click', () => window.RimReaperDrive.closeWalkTestModal());
    bind('btn-walk-add-addr', 'click', () => window.RimReaperDrive.addWalkTestByAddress());
    bind('btn-walk-clear-all', 'click', () => window.RimReaperDrive.clearWalkTestPotholes());
    document.querySelectorAll('.btn-walk-drop').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = Number(btn.getAttribute('data-meters') || 30);
        window.RimReaperDrive.dropWalkTestAhead(m);
      });
    });
    bind('btn-voice-walk-addr', 'click', () => {
      const inp = el('walk-addr-input');
      const btn = el('btn-voice-walk-addr');
      if (window.AudioRadar && window.AudioRadar.listenOnceForVoice) {
        if (btn) btn.classList.add('listening');
        window.AudioRadar.listenOnceForVoice({
          mode: 'text',
          onResult: (transcript) => {
            if (inp && transcript) inp.value = transcript;
          },
          onEnd: () => {
            if (btn) btn.classList.remove('listening');
          }
        });
      }
    });

    // End-of-Journey / Arrival Merge Data for Review Modal Controls
    bind('btn-end-journey-review', 'click', () => window.RimReaperDrive.endCurrentJourneyAndPromptMerge());
    bind('btn-merge-yes', 'click', () => window.RimReaperDrive.confirmMergeJourneyData());
    bind('btn-merge-no', 'click', () => window.RimReaperDrive.closeJourneyMergeModal());
    bind('btn-merge-close', 'click', () => window.RimReaperDrive.closeJourneyMergeModal());
    bind('journey-merge-backdrop', 'click', () => window.RimReaperDrive.closeJourneyMergeModal());

    // Cast Cockpit Modal Controls
    bind('btn-cast-screen', 'click', () => window.RimReaperDrive.openCastModal());
    bind('btn-open-cast-settings', 'click', () => window.RimReaperDrive.openCastModal());
    bind('btn-close-cast-modal', 'click', () => window.RimReaperDrive.closeCastModal());
    bind('cast-modal-backdrop', 'click', () => window.RimReaperDrive.closeCastModal());
    bind('btn-cast-start', 'click', () => window.RimReaperDrive.startScreenCast());
    bind('btn-cast-fullscreen', 'click', () => window.RimReaperDrive.openExternalFullscreenCast());
    bind('btn-cast-stop', 'click', () => window.RimReaperDrive.stopScreenCast());

    bind('btn-haptic-mode', 'click', () => {
      const h = window.AudioRadar.setHapticOnly(!window.AudioRadar.isHapticOnly());
      if (el('btn-haptic-mode')) {
        el('btn-haptic-mode').textContent = h ? 'Haptic Only' : 'Haptic + Audio';
      }
    });

    const syncVoiceButtons = (voiceOn) => {
      syncToggleRow('btn-voice-trigger', Boolean(voiceOn));
      syncTopAudioPill('btn-hud-voice-mode', Boolean(voiceOn));
      if (el('btn-hud-voice-mode')) {
        el('btn-hud-voice-mode').classList.toggle('voice-on', Boolean(voiceOn));
        el('btn-hud-voice-mode').title = voiceOn
          ? 'Voice ON — Tap to turn Voice OFF'
          : 'Voice OFF — Tap to enable Voice';
      }
    };

    const handleToggleVoiceMode = () => {
      const v = window.AudioRadar.toggleVoiceTrigger();
      syncVoiceButtons(v);
      showToast(v ? 'Voice alerts ON' : 'Voice alerts OFF');
    };

    bind('btn-voice-trigger', 'click', handleToggleVoiceMode);
    bind('btn-hud-voice-mode', 'click', handleToggleVoiceMode);

    // Hands-Free Continuous Microphone & Voice Recognition Commands (Driver Cockpit)
    let handsFreeRec = null;
    let handsFreeActive = false;
    const setVoiceHud = (visible, msg) => {
      const hud = el('voice-cmd-hud');
      const txt = el('voice-cmd-text');
      const btn = el('btn-voice-command');
      if (btn) btn.classList.toggle('listening', Boolean(visible));
      if (hud) hud.classList.toggle('active', Boolean(visible));
      if (txt && msg) txt.textContent = msg;
    };

    const handleVoiceCommandText = (rawTranscript) => {
      const t = String(rawTranscript || '').trim();
      const lower = t.toLowerCase();
      if (!lower) return;
      setVoiceHud(true, `Heard: "${t}"`);

      const navMatch = lower.match(/(?:navigate|go|route|drive|take me)\s+to\s+(.+)/i);
      if (navMatch && navMatch[1]) {
        const dest = navMatch[1].trim();
        if (dest === 'home' && window.RimReaperDrive.getSavedHomeAddress) {
          const home = window.RimReaperDrive.getSavedHomeAddress();
          if (home && home.lat && home.lon) {
            window.RimReaperDrive.selectDestinationForDrive({ name: home.label || 'Home', lat: home.lat, lon: home.lon });
            return;
          }
        }
        if (window.RimReaperDrive.searchAndSelectDestination) {
          window.RimReaperDrive.searchAndSelectDestination(dest);
        }
        return;
      }

      if (lower.includes('go home') || lower.includes('take me home')) {
        const home = window.RimReaperDrive.getSavedHomeAddress ? window.RimReaperDrive.getSavedHomeAddress() : null;
        if (home && home.lat && home.lon) {
          window.RimReaperDrive.selectDestinationForDrive({ name: home.label || 'Home', lat: home.lat, lon: home.lon });
        } else {
          window.RimReaperDrive.openHomeAddressModal(true);
        }
      } else if (lower.includes('severe') || lower.includes('rim bender') || lower.includes('crater')) {
        window.RimReaperDrive.handleQuickLog('Rim Bender', 'Voice Command');
      } else if (lower.includes('bump') || lower.includes('moderate')) {
        window.RimReaperDrive.handleQuickLog('Bump', 'Voice Command');
      } else if (lower.includes('minor') || lower.includes('small') || lower.includes('ding')) {
        window.RimReaperDrive.handleQuickLog('Ding', 'Voice Command');
      } else if (lower.includes('pothole') || lower.includes('log')) {
        window.RimReaperDrive.handleQuickLog('Rim Bender', 'Voice Command');
      } else if (lower.includes('end journey') || lower.includes('arrived') || lower.includes('merge')) {
        window.RimReaperDrive.endCurrentJourneyAndPromptMerge();
      } else if (lower.includes('walk test')) {
        window.RimReaperDrive.openWalkTestModal();
      } else if (lower.includes('drop 25')) {
        window.RimReaperDrive.dropWalkTestAhead(25);
      } else if (lower.includes('drop 50')) {
        window.RimReaperDrive.dropWalkTestAhead(50);
      } else if (lower.includes('drop 80')) {
        window.RimReaperDrive.dropWalkTestAhead(80);
      } else if (lower.includes('sniper')) {
        window.open('./sniper.html', '_blank', 'noopener,noreferrer');
      } else if (lower.includes('cast')) {
        window.RimReaperDrive.openCastModal();
      } else if (lower.includes('standby')) {
        window.RimReaperDrive.enterStandbyMode();
      } else if (lower.includes('sound off') || lower.includes('mute')) {
        if (window.AudioRadar.isBeepsEnabled && window.AudioRadar.isBeepsEnabled()) handleToggleSound();
      } else if (lower.includes('sound on') || lower.includes('unmute')) {
        if (window.AudioRadar.isBeepsEnabled && !window.AudioRadar.isBeepsEnabled()) handleToggleSound();
      } else if (lower.includes('voice off')) {
        if (window.AudioRadar.isVoiceDesired && window.AudioRadar.isVoiceDesired()) handleToggleVoiceMode();
      } else if (lower.includes('voice on')) {
        if (window.AudioRadar.isVoiceDesired && !window.AudioRadar.isVoiceDesired()) handleToggleVoiceMode();
      } else if (lower.includes('alerts off')) {
        if (window.AudioRadar.isSpeedAlertsEnabled && window.AudioRadar.isSpeedAlertsEnabled()) handleToggleSpeedAlerts();
      } else if (lower.includes('alerts on')) {
        if (window.AudioRadar.isSpeedAlertsEnabled && !window.AudioRadar.isSpeedAlertsEnabled()) handleToggleSpeedAlerts();
      } else if (lower.includes('stop listening') || lower.includes('mic off')) {
        toggleHandsFreeVoiceCommands(false);
      }
    };

    const toggleHandsFreeVoiceCommands = (forceState) => {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) {
        showToast('Voice recognition is not supported in this browser.');
        return;
      }
      const next = typeof forceState === 'boolean' ? forceState : !handsFreeActive;
      if (!next) {
        handsFreeActive = false;
        if (handsFreeRec) {
          try { handsFreeRec.stop(); } catch (e) {}
        }
        setVoiceHud(false);
        showToast('Voice command microphone OFF');
        return;
      }

      handsFreeRec = new SR();
      handsFreeRec.lang = 'en-NZ';
      handsFreeRec.continuous = true;
      handsFreeRec.interimResults = true;
      handsFreeActive = true;
      setVoiceHud(true, 'Listening — say "Severe", "Bump", "Minor", "Navigate to..."');
      handsFreeRec.onresult = (ev) => {
        const last = ev.results[ev.results.length - 1];
        if (!last || !last[0]) return;
        const transcript = String(last[0].transcript || '').trim();
        if (!transcript) return;
        if (last.isFinal) {
          handleVoiceCommandText(transcript);
        } else {
          setVoiceHud(true, `Listening: "${transcript}"`);
        }
      };
      handsFreeRec.onerror = () => {};
      handsFreeRec.onend = () => {
        if (handsFreeActive) {
          try { handsFreeRec.start(); } catch (e) {}
        }
      };
      try {
        handsFreeRec.start();
        showToast('Voice command microphone ON');
      } catch (e) {
        handsFreeActive = false;
        setVoiceHud(false);
        showToast('Microphone permission denied or unavailable.');
      }
    };

    bind('btn-voice-command', 'click', () => toggleHandsFreeVoiceCommands());

    // Sync initial toggle states from persisted storage
    const initSoundOn = window.AudioRadar.isBeepsEnabled ? window.AudioRadar.isBeepsEnabled() : !window.AudioRadar.isMuted();
    syncToggleRow('btn-beeps-toggle', initSoundOn);
    syncTopAudioPill('btn-top-sound', initSoundOn);
    if (window.AudioRadar.isSpeedAlertsEnabled) {
      const initAlertsOn = window.AudioRadar.isSpeedAlertsEnabled();
      syncToggleRow('btn-speed-alerts-toggle', initAlertsOn);
      syncTopAudioPill('btn-top-alerts', initAlertsOn);
    }
    if (window.RimReaperDrive.isAutoHideToolbarsEnabled) {
      syncToggleRow('btn-motion-hide-toggle', window.RimReaperDrive.isAutoHideToolbarsEnabled());
    }
    if (window.RimReaperDrive.isRoadOverlayEnabled) {
      const rOn = window.RimReaperDrive.isRoadOverlayEnabled();
      syncToggleRow('btn-road-overlay-toggle', rOn);
      const ovCanvas = el('road-3d-overlay-canvas');
      if (ovCanvas) ovCanvas.classList.toggle('active-overlay', rOn);
    }
    if (window.RimReaperDrive.updateHomeAddressUI) {
      window.RimReaperDrive.updateHomeAddressUI();
    }

    // Road Alerts Viewer Button & Modal Controls
    bind('btn-show-road-alerts', 'click', () => {
      if (window.RimReaperDrive && window.RimReaperDrive.openRoadAlertsModal) {
        window.RimReaperDrive.openRoadAlertsModal();
      }
    });
    bind('btn-close-road-alerts', 'click', () => {
      if (window.RimReaperDrive && window.RimReaperDrive.closeRoadAlertsModal) {
        window.RimReaperDrive.closeRoadAlertsModal();
      }
    });
    bind('road-alerts-backdrop', 'click', () => {
      if (window.RimReaperDrive && window.RimReaperDrive.closeRoadAlertsModal) {
        window.RimReaperDrive.closeRoadAlertsModal();
      }
    });

    bind('btn-lang-toggle', 'click', () => {
      const nextLang = state.currentLang === 'en' ? 'mi' : 'en';
      applyLanguage(nextLang);
      if (el('btn-lang-toggle')) {
        el('btn-lang-toggle').textContent = nextLang === 'mi' ? '🌐 TE REO MĀORI' : '🌐 EN / MĀORI';
      }
    });

    // Pass-By Prompt Responses
    bind('btn-passby-still', 'click', () => window.RimReaperDrive.handlePassByResponse('StillThere'));
    bind('btn-passby-fixed', 'click', () => window.RimReaperDrive.handlePassByResponse('Fixed'));

    // Mode 2: Review Filter, Column Sorting, Manual Save, Scale Calculator & Camera Capture
    bind('review-filter-select', 'change', window.RimReaperLog.renderReviewTable);
    document.querySelectorAll('#view-review th[data-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const field = th.getAttribute('data-sort');
        if (field && window.RimReaperLog.setSortField) {
          window.RimReaperLog.setSortField(field);
        }
      });
    });
    bind('btn-manual-save', 'click', window.RimReaperLog.saveManualEntry);
    bind('btn-calc-scale', 'click', window.RimReaperLog.estimateReferenceScale);

    bind('btn-camera-hud', 'click', () => {
      state.cameraCaptureSource = 'hud';
      if (el('camera-file-input')) el('camera-file-input').click();
    });
    bind('btn-camera-review', 'click', () => {
      state.cameraCaptureSource = 'review';
      if (el('camera-file-input')) el('camera-file-input').click();
    });
    bind('btn-camera-after', 'click', () => {
      state.cameraCaptureSource = 'after';
      if (el('camera-file-input')) el('camera-file-input').click();
    });
    bind('camera-file-input', 'change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const dataUrl = await window.RimReaperLog.compressCameraImage(file);

      if (state.cameraCaptureSource === 'after') {
        if (el('review-photo-box')) el('review-photo-box').style.display = 'flex';
        if (el('review-after-photo-wrap')) el('review-after-photo-wrap').style.display = 'flex';
        if (el('review-after-photo-preview')) el('review-after-photo-preview').src = dataUrl;
        if (state.selectedHazardId) {
          await window.RimReaperDB.updateHazard(state.selectedHazardId, {
            afterPhotoDataUrl: dataUrl,
            status: 'Fixed',
            fixedAt: Date.now()
          });
          state.cachedHazards = await window.RimReaperDB.getAllHazards();
          window.RimReaperLog.renderReviewTable();
          window.RimReaperDrive.refreshTelemetryAndHUD();
          showToast(`✅ After-Repair Photo Attached & ${state.selectedHazardId} Marked Fixed!`);
        }
        e.target.value = '';
        return;
      }

      state.pendingPhotoDataUrl = dataUrl;
      if (el('review-photo-preview')) {
        el('review-photo-preview').src = dataUrl;
        el('review-photo-preview').style.display = 'block';
      }
      if (el('review-photo-box')) el('review-photo-box').style.display = 'flex';

      if (state.cameraCaptureSource === 'hud') {
        await window.RimReaperDrive.handleQuickLog('Rim Bender', 'Rear Camera Photo HUD', 'Pothole', dataUrl);
      } else if (state.selectedHazardId) {
        await window.RimReaperDB.updateHazard(state.selectedHazardId, { photoDataUrl: dataUrl });
        state.cachedHazards = await window.RimReaperDB.getAllHazards();
        window.RimReaperLog.renderReviewTable();
        window.RimReaperDrive.refreshTelemetryAndHUD();
        showToast(`📷 Photo Attached to Hazard ${state.selectedHazardId}`);
      }
      e.target.value = '';
    });

    // PWA Install Prompt
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      if (el('btn-install-pwa')) el('btn-install-pwa').style.display = 'inline-flex';
    });
    bind('btn-install-pwa', 'click', async () => {
      if (state.deferredInstallPrompt) {
        state.deferredInstallPrompt.prompt();
        await state.deferredInstallPrompt.userChoice;
        state.deferredInstallPrompt = null;
        if (el('btn-install-pwa')) el('btn-install-pwa').style.display = 'none';
      } else {
        showToast('Tap Browser Menu -> "Add to Home Screen"');
      }
    });

    // Mode 3: Trip Corridor Scanner, Load into Drive Mode & .SRT Dashcam Exporter
    bind('btn-scan-corridor', 'click', window.RimReaperLog.runCorridorScan);
    bind('btn-start-journey-drive', 'click', window.RimReaperLog.launchJourneyInDriveMode);
    bind('btn-export-srt', 'click', window.RimReaperLog.downloadDashcamSRT);

    // Mode 4: Report Generator, Share, Mailto & Unified Export Menu
    document.querySelectorAll('.btn-doc-mode').forEach((btn) => {
      btn.addEventListener('click', () => window.RimReaperReport.renderCouncilPreview(btn.getAttribute('data-mode')));
    });
    bind('btn-native-share', 'click', window.RimReaperReport.shareOrCopyReport);
    bind('btn-send-mailto', 'click', window.RimReaperReport.sendMailtoCouncil);
    bind('btn-export-csv', 'click', window.RimReaperReport.exportCsv);
    bind('btn-export-geojson', 'click', window.RimReaperReport.exportGeoJson);
    bind('btn-export-eml', 'click', window.RimReaperReport.exportEml);
    bind('btn-export-league', 'click', window.RimReaperReport.exportLeagueSummary);
    bind('btn-export-srt-report', 'click', window.RimReaperLog.downloadDashcamSRT);
    bind('btn-backup-db', 'click', window.RimReaperReport.exportBackupDb);
    bind('btn-restore-db', 'click', () => {
      if (el('restore-db-file-input')) el('restore-db-file-input').click();
    });
    bind('restore-db-file-input', 'change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const txt = await file.text();
        const parsed = JSON.parse(txt);
        const count = await window.RimReaperDB.importBackupBundle(parsed);
        state.cachedHazards = await window.RimReaperDB.getAllHazards();
        state.selectedHazardId = state.cachedHazards[0] ? state.cachedHazards[0].id : null;
        window.RimReaperDrive.refreshTelemetryAndHUD();
        window.RimReaperLog.renderReviewTable();
        window.RimReaperReport.renderCouncilPreview('email');
        window.RimReaperReport.renderLeagueTable();
        showToast(`✅ Restored ${count} Hazards from Backup Bundle`);
      } catch (err) {
        showToast(`Restore Failed: ${err.message || 'Invalid backup file'}`);
      }
      e.target.value = '';
    });

    // QR Code Share Suite & Modal Controls (1-Tap Top Bar + Settings + Report Tab)
    bind('btn-top-share', 'click', () => {
      window.RimReaperDrive.guardOperationWhileDriving(() => window.RimReaperReport.openShareModal('pwa'));
    });
    bind('btn-open-share', 'click', () => {
      toggleSettingsSheet(false);
      window.RimReaperReport.openShareModal('pwa');
    });
    bind('btn-close-qr-modal', 'click', () => window.RimReaperReport.closeShareModal());
    bind('qr-modal-backdrop', 'click', () => window.RimReaperReport.closeShareModal());

    document.querySelectorAll('.btn-qr-target').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.btn-qr-target').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const target = btn.getAttribute('data-target') || 'pwa';
        window.RimReaperReport.renderShareQr(target, false);
      });
    });

    document.querySelectorAll('.btn-modal-qr').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.btn-modal-qr').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const target = btn.getAttribute('data-target') || 'pwa';
        window.RimReaperReport.renderShareQr(target, true);
      });
    });

    bind('btn-copy-qr-link', 'click', () => {
      window.RimReaperReport.copyShareLink(window.RimReaperReport.getActiveTargets().report);
    });
    bind('btn-native-share-app', 'click', () => {
      window.RimReaperReport.shareAppLink(window.RimReaperReport.getActiveTargets().report);
    });
    bind('btn-modal-copy-link', 'click', () => {
      window.RimReaperReport.copyShareLink(window.RimReaperReport.getActiveTargets().modal);
    });
    bind('btn-modal-share-app', 'click', () => {
      window.RimReaperReport.shareAppLink(window.RimReaperReport.getActiveTargets().modal);
    });

    // 6-Digit PIN-Coded Driver–Passenger Live Sync (`pin-coded-access` Standard)
    let hudOtpController = null;
    if (window.RimReaperPinSync) {
      const initialPin = window.RimReaperPinSync.ensureDriverPin();
      hudOtpController = window.RimReaperPinSync.createOtpInput(el('hud-otp-container'), {
        length: 6,
        ariaLabel: 'Passenger Co-Pilot 6-digit pairing PIN',
        validate: (code) => {
          if (!/^\d{6}$/.test(code)) return false;
          const ok = window.RimReaperPinSync.connectToPinChannel(code);
          if (ok) {
            showToast(`🔐 Linked Driver & Co-Pilot on PIN ${code.slice(0, 3)}-${code.slice(3)}`);
            return `Verified • Linked to PIN ${code.slice(0, 3)}-${code.slice(3)}`;
          }
          return false;
        }
      });

      if (initialPin && el('driver-pin-display')) {
        el('driver-pin-display').textContent = `${initialPin.slice(0, 3)} - ${initialPin.slice(3)}`;
      }

      const renderPinPairQr = () => {
        const box = el('pin-pair-qr-box');
        if (box && window.RimReaperReport && window.RimReaperReport.generateQrCode) {
          const pairUrl = window.RimReaperPinSync.getPairRemoteUrl();
          window.RimReaperReport.generateQrCode(pairUrl, box);
        }
      };

      window.RimReaperPinSync.onStatusChange((info) => {
        if (el('driver-pin-display')) el('driver-pin-display').textContent = info.formattedPin;
        if (el('top-pair-label')) el('top-pair-label').textContent = `PIN ${info.pin || '------'}`;
        if (el('btn-open-pair')) {
          el('btn-open-pair').classList.toggle('paired-active', Boolean(info.isPaired));
        }
        renderPinPairQr();
      });

      bind('btn-open-pair', 'click', () => {
        renderPinPairQr();
        if (el('pin-pair-modal')) el('pin-pair-modal').classList.add('open');
      });
      bind('btn-close-pin-modal', 'click', () => {
        if (el('pin-pair-modal')) el('pin-pair-modal').classList.remove('open');
      });
      bind('pin-modal-backdrop', 'click', () => {
        if (el('pin-pair-modal')) el('pin-pair-modal').classList.remove('open');
      });
      bind('btn-regen-pin', 'click', () => {
        const nextPin = window.RimReaperPinSync.regenerateDriverPin();
        if (hudOtpController) hudOtpController.clear();
        showToast(`New Co-Pilot PIN: ${nextPin.slice(0, 3)}-${nextPin.slice(3)}`);
      });
      bind('btn-copy-pin-link', 'click', () => {
        const pairUrl = window.RimReaperPinSync.getPairRemoteUrl();
        if (navigator.clipboard) navigator.clipboard.writeText(pairUrl);
        showToast(`📋 Copied Co-Pilot Auto-Pair Link: ${pairUrl}`);
      });
      bind('btn-verify-hud-pin', 'click', () => {
        if (!hudOtpController) return;
        const val = hudOtpController.getValue();
        if (/^\d{6}$/.test(val)) {
          window.RimReaperPinSync.connectToPinChannel(val);
          hudOtpController.setSuccess(`Verified • Linked to PIN ${val.slice(0, 3)}-${val.slice(3)}`);
          showToast(`🔐 Linked to PIN ${val.slice(0, 3)}-${val.slice(3)}`);
        } else {
          hudOtpController.setError('Invalid code, enter 6 digits');
        }
      });
      bind('btn-clear-hud-pin', 'click', () => {
        if (hudOtpController) {
          hudOtpController.clear();
          hudOtpController.focus();
        }
      });
    }

    // Initialize Sensors & Hands-Free Media/Voice Triggers (Voice Default ON)
    window.AudioRadar.initHandsFreeTriggers({
      onQuickLog: (sev, src, hType) => window.RimReaperDrive.handleQuickLog(sev, src, hType),
      onPassByVerify: (choice) => window.RimReaperDrive.handlePassByResponse(choice)
    });
    if (window.AudioRadar.ensureVoiceArmed) {
      window.AudioRadar.ensureVoiceArmed();
    }
    if (window.AudioRadar.isVoiceDesired) {
      syncVoiceButtons(window.AudioRadar.isVoiceDesired());
    }
    window.GeoLaneEngine.startSensors(
      () => window.RimReaperDrive.refreshTelemetryAndHUD(),
      (gForce, track) => {
        window.RimReaperDrive.handleQuickLog(
          gForce >= 2.7 ? 'Rim Bender' : 'Bump',
          `Accelerometer Auto-Bump (${gForce}G, ${track})`
        );
      }
    );

    window.RimReaperDrive.refreshTelemetryAndHUD();

    // Parse PWA Shortcut, PIN Pairing & P2P QR Share Query Parameters
    const params = new URLSearchParams(window.location.search);
    const urlPin = params.get('pair') || params.get('pin');
    if (urlPin && /^\d{6}$/.test(urlPin) && window.RimReaperPinSync) {
      window.RimReaperPinSync.connectToPinChannel(urlPin);
      if (hudOtpController) {
        hudOtpController.setValue(urlPin);
        hudOtpController.setSuccess(`Verified • Linked to PIN ${urlPin.slice(0, 3)}-${urlPin.slice(3)}`);
      }
      showToast(`🔐 Paired with Co-Pilot PIN ${urlPin.slice(0, 3)}-${urlPin.slice(3)}`);
    }
    if (params.has('p2p')) {
      try {
        const p2pObj = JSON.parse(params.get('p2p'));
        if (p2pObj && p2pObj.cipher) {
          await window.RimReaperDB.importBackupBundle(p2pObj);
        } else if (p2pObj && typeof p2pObj.lat === 'number' && typeof p2pObj.lon === 'number') {
          await window.RimReaperDB.logHazard(Object.assign({}, p2pObj, { manualOverride: true }));
        }
        state.cachedHazards = await window.RimReaperDB.getAllHazards();
        window.RimReaperDrive.refreshTelemetryAndHUD();
        showToast(`📡 P2P Hazard Synced: ${p2pObj.id || 'New Hazard'}`);
      } catch (e) {}
    }

    if (params.has('view')) {
      const vIdx = parseInt(params.get('view'), 10);
      if (!isNaN(vIdx) && vIdx >= 0 && vIdx < VIEWS.length) {
        window.RimReaperDrive.dismissSplashIntoSplitMap();
        showView(vIdx, true);
        return;
      }
    }

    if (params.get('action') === 'quicklog') {
      window.RimReaperDrive.dismissSplashIntoSplitMap();
      await window.RimReaperDrive.handleQuickLog('Rim Bender', 'PWA Home Screen Shortcut');
      return;
    }

    // Run sleek 4.5s boot screen self-test -> animated 3D / Lanes cockpit reveal + startup voice/cache sequence
    window.RimReaperDrive.runBootSequence(false);
  }

  return {
    init,
    nextSlide,
    prevSlide,
    handleQuickLog: window.RimReaperDrive.handleQuickLog
  };
})();

window.addEventListener('DOMContentLoaded', () => {
  window.RimReaperApp.init();
});
