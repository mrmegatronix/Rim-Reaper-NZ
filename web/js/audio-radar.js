/**
 * Rim-Reaper-NZ — Web Audio API Radar Detector Synthesizer, Haptics & Hands-Free Voice/Media Triggers
 * Zero external audio files required.
 */

window.AudioRadar = (function () {
  let ctx = null;
  let muted = false;
  let hapticOnly = false;
  let language = 'en'; // 'en' | 'mi'
  let lastBeepTime = 0;
  let lastSubPingTime = 0;
  let voiceRecognizer = null;
  let voiceActive = false;
  let activePromptRecognizer = null;

  function readBoolPref(key, fallback) {
    try {
      const saved = localStorage.getItem(key);
      return saved === null ? fallback : saved === 'true';
    } catch (e) {
      return fallback;
    }
  }

  function readNumPref(key, fallback) {
    try {
      const saved = parseFloat(localStorage.getItem(key));
      return Number.isFinite(saved) ? Math.max(0, Math.min(1, saved)) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  let voiceDesired = readBoolPref('rr_voice_alerts_enabled', true);
  let beepsEnabled = readBoolPref('rr_beeps_enabled', true);
  let speedAlertsEnabled = readBoolPref('rr_speed_alerts_enabled', true);
  let voiceVolume = readNumPref('rr_voice_volume', 1.0);
  let beepsVolume = readNumPref('rr_beeps_volume', 0.85);

  function ensureContext() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        ctx = new AudioCtx();
      }
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function playTone(freq, durationMs, type = 'sawtooth', gainVal = 0.22, startOffsetSec = 0) {
    if (muted || !beepsEnabled || beepsVolume <= 0.01 || hapticOnly) {
      if (hapticOnly && navigator.vibrate) {
        navigator.vibrate(Math.min(200, durationMs));
      }
      return;
    }
    const audio = ensureContext();
    if (!audio) return;

    const scaledGain = Math.max(0.002, gainVal * beepsVolume);
    const now = audio.currentTime + startOffsetSec;
    const osc = audio.createOscillator();
    const gain = audio.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(scaledGain, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationMs / 1000);

    osc.connect(gain);
    gain.connect(audio.destination);

    osc.start(now);
    osc.stop(now + durationMs / 1000 + 0.02);
  }

  /**
   * Authentic Submarine Sonar Ping scaled relative to speed range (45m walking -> 200m urban -> 380m highway)
   * Interval tightens as target gets closer (1750ms at edge -> 480ms at close range).
   */
  function playSubmarinePing(distanceM = 150, force = false, maxRangeM = 200) {
    if (muted || !beepsEnabled || beepsVolume <= 0.01) return false;
    const nowMs = Date.now();
    const range = Math.max(25, Number(maxRangeM) || 200);
    const clamped = Math.max(4, Math.min(range, Number(distanceM) || range * 0.75));
    const ratio = (clamped - 4) / Math.max(1, range - 4);
    const intervalMs = Math.round(480 + ratio * 1270);
    if (!force && nowMs - lastSubPingTime < intervalMs) return false;
    lastSubPingTime = nowMs;

    if (hapticOnly) {
      if (navigator.vibrate) navigator.vibrate(ratio < 0.3 ? [80, 40, 80] : 50);
      return true;
    }

    const audio = ensureContext();
    if (!audio) return false;
    const now = audio.currentTime;
    const vol = Math.max(0.02, 0.30 * beepsVolume);

    // Primary resonant 1320/1480 Hz submarine sonar pulse with long decay tail
    const osc1 = audio.createOscillator();
    const gain1 = audio.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(ratio < 0.3 ? 1480 : 1320, now);
    gain1.gain.setValueAtTime(0.0005, now);
    gain1.gain.exponentialRampToValueAtTime(vol, now + 0.014);
    gain1.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);
    osc1.connect(gain1);
    gain1.connect(audio.destination);
    osc1.start(now);
    osc1.stop(now + 0.75);

    // Subtle metallic harmonic echo shimmer
    const osc2 = audio.createOscillator();
    const gain2 = audio.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(clamped < 60 ? 2960 : 2640, now + 0.06);
    gain2.gain.setValueAtTime(0.0005, now + 0.06);
    gain2.gain.exponentialRampToValueAtTime(vol * 0.28, now + 0.08);
    gain2.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
    osc2.connect(gain2);
    gain2.connect(audio.destination);
    osc2.start(now + 0.06);
    osc2.stop(now + 0.58);

    if (navigator.vibrate && clamped < 90) navigator.vibrate(40);
    return true;
  }

  let bootTimers = [];

  function clearBootTimers() {
    bootTimers.forEach((id) => clearTimeout(id));
    bootTimers = [];
  }

  /**
   * Authentic Escort / Uniden / Valentine Radar Detector Band Tone Synthesizer
   * band: 'X' (10.525 GHz) | 'K' (24.150 GHz) | 'KA' (34.700 GHz) | 'LASER' (904nm LIDAR)
   */
  function playRadarBandTone(band) {
    if (muted || !beepsEnabled || beepsVolume <= 0.01) return;
    if (hapticOnly) {
      if (navigator.vibrate) navigator.vibrate(band === 'LASER' ? [35, 25, 35, 25, 35] : [45, 30, 45]);
      return;
    }
    const audio = ensureContext();
    if (!audio) return;

    if (band === 'X') {
      // Classic X-Band (10.525 GHz): warm metallic twin geiger chirp
      playTone(1040, 85, 'sawtooth', 0.16, 0);
      playTone(520, 85, 'square', 0.07, 0);
      playTone(1040, 85, 'sawtooth', 0.16, 0.12);
      playTone(520, 85, 'square', 0.07, 0.12);
    } else if (band === 'K') {
      // Classic K-Band (24.150 GHz): crisp bright dual pulse
      playTone(2380, 75, 'square', 0.13, 0);
      playTone(2380, 75, 'square', 0.13, 0.105);
      playTone(2380, 95, 'triangle', 0.15, 0.21);
    } else if (band === 'KA') {
      // Signature Ka-Band (34.700 GHz): urgent super-heterodyne FM brap-trill
      const now = audio.currentTime;
      const vol = Math.max(0.01, 0.17 * beepsVolume);
      const osc = audio.createOscillator();
      const lfo = audio.createOscillator();
      const lfoGain = audio.createGain();
      const gain = audio.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(3050, now);
      lfo.type = 'square';
      lfo.frequency.setValueAtTime(22, now);
      lfoGain.gain.setValueAtTime(360, now);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(vol, now + 0.015);
      gain.gain.setValueAtTime(vol, now + 0.27);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
      osc.connect(gain);
      gain.connect(audio.destination);
      osc.start(now);
      lfo.start(now);
      osc.stop(now + 0.36);
      lfo.stop(now + 0.36);
    } else if (band === 'LASER') {
      // Piercing LIDAR 904nm Laser strobe warble
      for (let i = 0; i < 4; i++) {
        playTone(i % 2 === 0 ? 4150 : 4720, 52, 'square', 0.13, i * 0.068);
      }
    }
  }

  /**
   * Authentic Radar Detector Power-On Self-Test (POST)
   * Sweeps hardware radar bands: X-BAND -> K-BAND -> KA-BAND -> LASER -> SYSTEM ARMED
   */
  function playBootSequence(onBandActive) {
    clearBootTimers();
    ensureContext();
    const steps = [
      { band: 'X', label: 'X-BAND · 10.525 GHz SELF-TEST', delayMs: 80 },
      { band: 'K', label: 'K-BAND · 24.150 GHz SELF-TEST', delayMs: 560 },
      { band: 'KA', label: 'KA-BAND · 34.700 GHz SUPER-HET', delayMs: 1060 },
      { band: 'LASER', label: 'LASER · 904 nm LIDAR ARMED', delayMs: 1580 }
    ];

    steps.forEach((step) => {
      bootTimers.push(
        setTimeout(() => {
          playRadarBandTone(step.band);
          if (typeof onBandActive === 'function') {
            onBandActive(step.band, step.label);
          }
        }, step.delayMs)
      );
    });

    bootTimers.push(
      setTimeout(() => {
        playTone(1568, 85, 'sine', 0.18, 0);
        playTone(2093, 140, 'sine', 0.20, 0.095);
        if (typeof onBandActive === 'function') {
          onBandActive('READY', 'GPS · POTHOLE RADAR · ARMED');
        }
      }, 2150)
    );

    bootTimers.push(
      setTimeout(() => {
        if (typeof onBandActive === 'function') {
          onBandActive('COMPLETE', 'SYSTEM ONLINE');
        }
      }, 2700)
    );
  }

  let lastVoiceText = '';
  let lastVoiceTime = 0;

  /**
   * Google Maps-Style Navigation Chimes ("bleeps, bings & bong")
   * Automatically used whenever Voice Mode is disabled (or as subtle cues).
   * kind: 'bing' | 'bleep' | 'bong' | 'ready'
   */
  function playNavChime(kind = 'bing') {
    if (muted) return;
    if (hapticOnly) {
      if (navigator.vibrate) {
        navigator.vibrate(kind === 'bong' || kind === 'bleep' ? [70, 45, 70] : 50);
      }
      return;
    }
    const audio = ensureContext();
    if (!audio) return;

    if (kind === 'bleep') {
      // Crisp Google Maps speed-limit / overspeed warning bleep (triple pulse)
      playTone(1174.66, 85, 'sine', 0.24, 0);
      playTone(987.77, 85, 'sine', 0.22, 0.11);
      playTone(1174.66, 110, 'triangle', 0.24, 0.22);
      if (navigator.vibrate) navigator.vibrate([55, 35, 55]);
    } else if (kind === 'bong') {
      // Deep resonant Google Maps caution / road-alert / sign warning bong
      playTone(392.0, 260, 'sine', 0.28, 0);
      playTone(587.33, 210, 'triangle', 0.14, 0.01);
      playTone(329.63, 300, 'sine', 0.22, 0.2);
      if (navigator.vibrate) navigator.vibrate([90, 50, 90]);
    } else if (kind === 'ready') {
      // Pleasant ascending 3-note "Drive Mode Ready" chime
      playTone(523.25, 110, 'sine', 0.22, 0);
      playTone(659.25, 120, 'sine', 0.22, 0.11);
      playTone(783.99, 210, 'sine', 0.25, 0.23);
      if (navigator.vibrate) navigator.vibrate(45);
    } else {
      // 'bing': Classic bright two-note Google Maps navigation ding/bing
      playTone(880.0, 105, 'sine', 0.22, 0);
      playTone(1318.51, 185, 'sine', 0.24, 0.11);
      if (navigator.vibrate) navigator.vibrate(40);
    }
  }

  function speakAnnouncement(text, priority = false, chimeKind = 'bing') {
    if (muted) return;
    if (hapticOnly) {
      if (navigator.vibrate) {
        navigator.vibrate(chimeKind === 'bong' || chimeKind === 'bleep' ? [70, 45, 70] : 45);
      }
      return;
    }
    const now = Date.now();
    // Debounce identical messages within 8s unless priority
    if (!priority && text === lastVoiceText && now - lastVoiceTime < 8000) {
      return;
    }
    lastVoiceText = text;
    lastVoiceTime = now;

    // Always play full Google Maps-style bleep, bing & bong sound effects (both in Voice Mode AND Chime-Only Mode!)
    playNavChime(chimeKind);

    // If Voice Mode is disabled, chimes only (no speech)
    if (!voiceDesired) {
      return;
    }

    // Brief 260ms gap so the bleep/bing/bong rings cleanly before voice speaks
    setTimeout(() => {
      if (muted || hapticOnly || !voiceDesired) return;

      // Primary Native Android APK TextToSpeech Bridge (works 100% offline in Android WebView)
      if (window.AndroidTTS && typeof window.AndroidTTS.speak === 'function') {
        try {
          window.AndroidTTS.speak(String(text), Boolean(priority));
          return;
        } catch (e) {}
      }

      if ('speechSynthesis' in window) {
        try {
          if (priority) window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(text);
          utter.lang = language === 'mi' ? 'mi-NZ' : 'en-NZ';
          utter.pitch = 0.92;
          utter.rate = 0.98;
          utter.volume = Math.max(0, Math.min(1, voiceVolume));

          const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
          if (voices && voices.length > 0) {
            const preferred =
              voices.find((v) => /en-nz|new zealand|google uk|google us|daniel|samantha/i.test(v.name + ' ' + v.lang)) ||
              voices.find((v) => v.lang && v.lang.startsWith('en'));
            if (preferred) utter.voice = preferred;
          }

          window.speechSynthesis.speak(utter);
        } catch (e) {}
      }
    }, 260);
  }

  /**
   * Speaks a single startup/nav step and resolves when finished.
   * Always plays the full bleep/bing/bong chime first, then speaks if Voice Mode is ON.
   */
  function speakAndWait(text, chimeKind = 'bing', maxWaitMs = 2800) {
    return new Promise((resolve) => {
      if (muted) {
        setTimeout(resolve, 650);
        return;
      }
      playNavChime(chimeKind);

      const hasNativeTts = Boolean(window.AndroidTTS && typeof window.AndroidTTS.speak === 'function');
      if (!voiceDesired || hapticOnly || (!hasNativeTts && !('speechSynthesis' in window))) {
        setTimeout(resolve, Math.min(1150, maxWaitMs));
        return;
      }

      if (hasNativeTts) {
        setTimeout(() => {
          try {
            window.AndroidTTS.speak(String(text), true);
          } catch (e) {}
        }, 250);
        const estMs = Math.max(1650, Math.min(maxWaitMs, String(text).length * 72 + 750));
        setTimeout(resolve, estMs);
        return;
      }

      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        setTimeout(resolve, 220);
      };
      const timer = setTimeout(finish, maxWaitMs + 260);

      setTimeout(() => {
        try {
          const utter = new SpeechSynthesisUtterance(text);
          utter.lang = language === 'mi' ? 'mi-NZ' : 'en-NZ';
          utter.pitch = 0.92;
          utter.rate = 0.98;
          utter.volume = Math.max(0, Math.min(1, voiceVolume));

          const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
          if (voices && voices.length > 0) {
            const preferred =
              voices.find((v) => /en-nz|new zealand|google uk|google us|daniel|samantha/i.test(v.name + ' ' + v.lang)) ||
              voices.find((v) => v.lang && v.lang.startsWith('en'));
            if (preferred) utter.voice = preferred;
          }

          utter.onend = finish;
          utter.onerror = finish;
          window.speechSynthesis.speak(utter);
        } catch (e) {
          finish();
        }
      }, 250);
    });
  }

  /**
   * Speed-Relative Proximity Alert Loop
   * - Scales cleanly for Walking / On Foot (<15 km/h: 60m detect, 35m approach, 12m close)
   * - Urban Driving (15–65 km/h) and Highway (65–110 km/h: up to 500m+ lead)
   */
  function evaluateProximityAlert(distanceM, speedKmh, isCluster = false, forceSim = false) {
    const spd = Math.max(0, Number(speedKmh || 0));
    let detectLimit = 60;
    let approachLimit = 35;
    let impactLimit = 12;

    if (spd >= 15 || forceSim) {
      const effSpd = Math.max(spd, forceSim ? 50 : 15);
      const scaleFactor = effSpd >= 95 ? 1.5 : effSpd >= 65 ? 1.2 : 0.7 + (effSpd - 15) * 0.01;
      detectLimit = Math.round(350 * scaleFactor);
      approachLimit = Math.round(220 * scaleFactor);
      impactLimit = Math.round(80 * scaleFactor);
    }

    if (distanceM > detectLimit) {
      return { level: 0, zoneName: spd < 15 ? 'WALK SCANNING' : 'CLEAR SCANNING' };
    }

    const now = performance.now();
    let intervalMs = 1400;
    let freq = 2400;
    let level = 1;
    let zoneName = spd < 15 ? 'WALK PROXIMITY' : 'DETECTION ZONE';

    if (distanceM <= impactLimit) {
      level = 5;
      intervalMs = 140;
      freq = isCluster ? 3200 : 2950;
      zoneName = isCluster ? 'SWISS CHEESE CORRIDOR AHEAD' : spd < 15 ? 'TARGET REACHED' : 'IMPACT ZONE — KEEP CLEAR';
    } else if (distanceM <= approachLimit) {
      const ratio = (distanceM - impactLimit) / Math.max(1, approachLimit - impactLimit);
      level = ratio < 0.4 ? 4 : ratio < 0.75 ? 3 : 2;
      intervalMs = 220 + ratio * 480;
      freq = 2650;
      zoneName = isCluster ? 'CLUSTER APPROACH' : spd < 15 ? 'WALKING APPROACH' : 'APPROACH ZONE';
    }

    if (now - lastBeepTime >= intervalMs) {
      lastBeepTime = now;
      playTone(freq, level === 5 ? 75 : 95, level === 5 ? 'square' : 'sawtooth', 0.22);
      if (navigator.vibrate) {
        navigator.vibrate(level === 5 ? [70, 40, 70] : 45);
      }
    }

    return { level, zoneName };
  }

  function playLogConfirmationTone(severity = 'Rim Bender') {
    if (severity === 'Rim Bender') {
      playTone(1900, 90, 'square', 0.28, 0);
      playTone(2850, 140, 'sawtooth', 0.28, 0.11);
    } else {
      playTone(1650, 120, 'sine', 0.24, 0);
    }
    if (navigator.vibrate) navigator.vibrate([90, 40, 90]);
  }

  /**
   * Steering-Wheel Media Button & Offline Voice Trigger Setup
   */
  function initHandsFreeTriggers(callbacks) {
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: 'Rim-Reaper-NZ Pothole Radar',
          artist: 'Left-Lane Hazard Scanner',
          album: 'Waka Kotahi & 67 Councils'
        });
        navigator.mediaSession.setActionHandler('nexttrack', () => {
          if (callbacks && callbacks.onQuickLog) callbacks.onQuickLog('Rim Bender', 'Bluetooth Media Button');
        });
        navigator.mediaSession.setActionHandler('previoustrack', () => {
          if (callbacks && callbacks.onQuickLog) callbacks.onQuickLog('Bump', 'Bluetooth Media Button');
        });
      } catch (e) {
        // Ignore if unsupported
      }
    }

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRec) {
      voiceRecognizer = new SpeechRec();
      voiceRecognizer.continuous = true;
      voiceRecognizer.interimResults = false;
      voiceRecognizer.lang = 'en-NZ';
      voiceRecognizer.onresult = (event) => {
        const last = event.results[event.results.length - 1];
        if (!last || !last[0]) return;
        const transcript = last[0].transcript.toLowerCase().trim();
        if (transcript.includes('big pothole') || transcript.includes('rim bender')) {
          if (callbacks.onQuickLog) callbacks.onQuickLog('Rim Bender', `Voice ("${transcript}")`);
        } else if (transcript.includes('pothole') || transcript.includes('bump')) {
          if (callbacks.onQuickLog) callbacks.onQuickLog('Bump', `Voice ("${transcript}")`);
        } else if (transcript.includes('slip') || transcript.includes('washout')) {
          if (callbacks.onQuickLog) callbacks.onQuickLog('Rim Bender', `Voice Slip ("${transcript}")`, 'Slip / Washout / Dropout');
        } else if (transcript.includes('fixed') || transcript.includes('repaired')) {
          if (callbacks.onPassByVerify) callbacks.onPassByVerify('Fixed');
        }
      };
      voiceRecognizer.onerror = () => {
        voiceActive = false;
      };
      voiceRecognizer.onend = () => {
        voiceActive = false;
        if (voiceDesired) {
          setTimeout(() => {
            if (voiceDesired && !voiceActive) {
              try {
                voiceRecognizer.start();
                voiceActive = true;
              } catch (e) {}
            }
          }, 900);
        }
      };
    }
  }

  function ensureVoiceArmed() {
    if (!voiceRecognizer || !voiceDesired || voiceActive) return voiceActive;
    try {
      voiceRecognizer.start();
      voiceActive = true;
    } catch (e) {
      voiceActive = false;
    }
    return voiceActive;
  }

  function toggleVoiceTrigger() {
    if (!voiceRecognizer) {
      voiceDesired = !voiceDesired;
      try {
        localStorage.setItem('rr_voice_alerts_enabled', voiceDesired ? 'true' : 'false');
      } catch (e) {}
      if (voiceDesired) {
        speakAnnouncement('Voice alerts enabled.', true, 'ready');
      } else {
        if ('speechSynthesis' in window) {
          try {
            window.speechSynthesis.cancel();
          } catch (e) {}
        }
        playNavChime('bing');
      }
      return voiceDesired;
    }
    if (voiceDesired || voiceActive) {
      voiceDesired = false;
      try {
        localStorage.setItem('rr_voice_alerts_enabled', 'false');
      } catch (e) {}
      try {
        if (voiceRecognizer) voiceRecognizer.stop();
      } catch (e) {}
      voiceActive = false;
      if ('speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch (e) {}
      }
      playNavChime('bing');
    } else {
      voiceDesired = true;
      try {
        localStorage.setItem('rr_voice_alerts_enabled', 'true');
      } catch (e) {}
      try {
        if (voiceRecognizer) {
          voiceRecognizer.start();
          voiceActive = true;
        }
      } catch (e) {
        voiceActive = false;
      }
      speakAnnouncement('Voice alerts enabled.', true, 'ready');
    }
    return voiceDesired;
  }

  function setBeepsEnabled(val) {
    beepsEnabled = Boolean(val);
    try {
      localStorage.setItem('rr_beeps_enabled', beepsEnabled ? 'true' : 'false');
    } catch (e) {}
    return beepsEnabled;
  }

  function toggleBeeps() {
    const next = setBeepsEnabled(!beepsEnabled);
    if (next) playNavChime('bing');
    return next;
  }

  function setVoiceVolume(val) {
    const num = Number(val);
    voiceVolume = Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : 1.0;
    try {
      localStorage.setItem('rr_voice_volume', String(voiceVolume));
    } catch (e) {}
    return voiceVolume;
  }

  function setBeepsVolume(val) {
    const num = Number(val);
    beepsVolume = Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : 0.85;
    try {
      localStorage.setItem('rr_beeps_volume', String(beepsVolume));
    } catch (e) {}
    return beepsVolume;
  }

  function speakPinDigits(pin) {
    const digits = String(pin || '').replace(/\D/g, '');
    if (!digits) return;
    const spaced = digits.split('').join(', ');
    speakAnnouncement(`Co-pilot PIN is ${spaced}. Repeat: ${spaced}.`, true, 'ready');
  }

  function stopVoicePrompt() {
    if (activePromptRecognizer) {
      try {
        activePromptRecognizer.stop();
      } catch (e) {}
      activePromptRecognizer = null;
    }
  }

  function listenOnceForVoice({ mode = 'text', onResult, onEnd } = {}) {
    stopVoicePrompt();
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      if (typeof onEnd === 'function') onEnd(false);
      return false;
    }
    try {
      const rec = new SpeechRec();
      rec.continuous = false;
      rec.interimResults = false;
      rec.lang = language === 'mi' ? 'mi-NZ' : 'en-NZ';
      activePromptRecognizer = rec;
      rec.onresult = (event) => {
        const transcript = (event.results && event.results[0] && event.results[0][0] ? event.results[0][0].transcript : '').trim();
        if (!transcript) return;
        if (mode === 'yesno') {
          const low = transcript.toLowerCase();
          if (/\b(yes|yeah|yep|yup|sure|ok|okay|confirm|present)\b/.test(low)) {
            if (typeof onResult === 'function') onResult('yes', transcript);
          } else if (/\b(no|nope|nah|none|skip|cancel|alone)\b/.test(low)) {
            if (typeof onResult === 'function') onResult('no', transcript);
          }
        } else {
          if (typeof onResult === 'function') onResult(transcript, transcript);
        }
      };
      rec.onend = () => {
        if (activePromptRecognizer === rec) activePromptRecognizer = null;
        if (typeof onEnd === 'function') onEnd(true);
      };
      rec.onerror = () => {
        if (activePromptRecognizer === rec) activePromptRecognizer = null;
        if (typeof onEnd === 'function') onEnd(false);
      };
      rec.start();
      return true;
    } catch (e) {
      if (typeof onEnd === 'function') onEnd(false);
      return false;
    }
  }

  function setSpeedAlertsEnabled(val) {
    speedAlertsEnabled = Boolean(val);
    try {
      localStorage.setItem('rr_speed_alerts_enabled', speedAlertsEnabled ? 'true' : 'false');
    } catch (e) {}
    return speedAlertsEnabled;
  }

  function toggleSpeedAlerts() {
    const next = setSpeedAlertsEnabled(!speedAlertsEnabled);
    if (next) {
      speakAnnouncement('Speed alerts enabled.', true, 'bing');
    } else {
      playNavChime('bing');
    }
    return next;
  }

  function setMuted(val) {
    muted = Boolean(val);
    return muted;
  }

  function setHapticOnly(val) {
    hapticOnly = Boolean(val);
    return hapticOnly;
  }

  function setLanguage(lang) {
    language = lang === 'mi' ? 'mi' : 'en';
    return language;
  }

  return {
    ensureContext,
    clearBootTimers,
    playBootSequence,
    evaluateProximityAlert,
    playLogConfirmationTone,
    playNavChime,
    playSubmarinePing,
    speakAnnouncement,
    speakAndWait,
    speakPinDigits,
    listenOnceForVoice,
    stopVoicePrompt,
    initHandsFreeTriggers,
    ensureVoiceArmed,
    toggleVoiceTrigger,
    setBeepsEnabled,
    toggleBeeps,
    setVoiceVolume,
    setBeepsVolume,
    setSpeedAlertsEnabled,
    toggleSpeedAlerts,
    setMuted,
    setHapticOnly,
    setLanguage,
    isMuted: () => muted,
    isBeepsEnabled: () => beepsEnabled,
    getVoiceVolume: () => voiceVolume,
    getBeepsVolume: () => beepsVolume,
    isHapticOnly: () => hapticOnly,
    isVoiceActive: () => voiceActive,
    isVoiceDesired: () => voiceDesired,
    isSpeedAlertsEnabled: () => speedAlertsEnabled
  };
})();
