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
  let voiceRecognizer = null;
  let voiceActive = false;
  let voiceDesired = true; // Voice trigger & announcements default ON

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
    if (muted || hapticOnly) {
      if (hapticOnly && navigator.vibrate) {
        navigator.vibrate(Math.min(200, durationMs));
      }
      return;
    }
    const audio = ensureContext();
    if (!audio) return;

    const now = audio.currentTime + startOffsetSec;
    const osc = audio.createOscillator();
    const gain = audio.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationMs / 1000);

    osc.connect(gain);
    gain.connect(audio.destination);

    osc.start(now);
    osc.stop(now + durationMs / 1000 + 0.02);
  }

  let bootTimers = [];

  function clearBootTimers() {
    bootTimers.forEach((id) => clearTimeout(id));
    bootTimers = [];
  }

  /**
   * 15-Second Hardware-Style Pothole Scanner Power-On Self-Test Boot Sequence
   * Sweeps Pothole Hazard Channels: CRATER, BUMP, RUT, SLIP, BRIDGE, WET, GPS, NZTA
   */
  function playBootSequence(onBandActive) {
    clearBootTimers();
    ensureContext();
    const steps = [
      { band: 'CRATER', label: 'CHECKING RIM-BENDER CRATER SENSOR...', delayMs: 0, freq: 880, dur: 160, type: 'sawtooth' },
      { band: 'BUMP', label: 'CALIBRATING Z-AXIS SUSPENSION G-FORCE...', delayMs: 1100, freq: 1180, dur: 160, type: 'sawtooth' },
      { band: 'RUT', label: 'LOADING WHEEL-TRACK RUT FILTER...', delayMs: 2200, freq: 1480, dur: 160, type: 'sawtooth' },
      { band: 'SLIP', label: 'SCANNING WASHOUT & SLIP CORRIDORS...', delayMs: 3300, freq: 1860, dur: 170, type: 'square' },
      { band: 'BRIDGE', label: 'VERIFYING ONE-LANE & BRIDGE DECK DB...', delayMs: 4400, freq: 2350, dur: 160, type: 'square' },
      { band: 'WET', label: 'ARMING WATER-FILLED CRATER ALERTS...', delayMs: 5500, freq: 2950, dur: 160, type: 'square' },
      { band: 'GPS', label: 'LOCKING NZ KEEP-LEFT LANE VECTOR (±45°)...', delayMs: 6600, freq: 1980, dur: 180, type: 'triangle' },
      { band: 'NZTA', label: '67 NZ COUNCILS + WAKA KOTAHI RAMM READY...', delayMs: 7700, freq: 2640, dur: 220, type: 'sine' }
    ];

    steps.forEach((step) => {
      bootTimers.push(
        setTimeout(() => {
          playTone(step.freq, step.dur, step.type, 0.25, 0);
          if (typeof onBandActive === 'function') {
            onBandActive(step.band, step.label);
          }
        }, step.delayMs)
      );
    });

    bootTimers.push(
      setTimeout(() => {
        playTone(3120, 110, 'sine', 0.22, 0);
        playTone(3520, 180, 'sine', 0.24, 0.12);
        if (typeof onBandActive === 'function') {
          onBandActive('READY', 'POTHOLE SCANNER ONLINE — OPENING 3D COCKPIT');
        }
        speakAnnouncement(
          language === 'mi'
            ? 'Kua rite te pūnaha Rim Reaper. Kei te matawai i ngā kōhao rori o Aotearoa.'
            : 'Rim Reaper New Zealand Online. Left-Hand Lane Radar Armed.',
          true
        );
      }, 8800)
    );

    bootTimers.push(
      setTimeout(() => {
        if (typeof onBandActive === 'function') {
          onBandActive('COMPLETE', '3D COCKPIT & NZ LEFT-LANE SCANNER ACTIVE');
        }
      }, 10000)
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

    // If Voice Mode is disabled, use Google Maps-style bleeps, bings & bong sound effects
    if (!voiceDesired) {
      playNavChime(chimeKind);
      return;
    }

    if ('speechSynthesis' in window) {
      try {
        if (priority) window.speechSynthesis.cancel();

        // Crisp subtle navigation cue before voice alert
        if (chimeKind === 'bleep') {
          playTone(1174.66, 55, 'sine', 0.14, 0);
          playTone(987.77, 55, 'sine', 0.14, 0.065);
        } else if (chimeKind === 'bong') {
          playTone(440, 120, 'sine', 0.16, 0);
        } else {
          playTone(1318.51, 55, 'sine', 0.12, 0);
        }

        setTimeout(() => {
          const utter = new SpeechSynthesisUtterance(text);
          utter.lang = language === 'mi' ? 'mi-NZ' : 'en-NZ';
          utter.pitch = 0.85;
          utter.rate = 0.98;
          utter.volume = 1.0;

          const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
          if (voices && voices.length > 0) {
            const preferred =
              voices.find((v) => /en-nz|new zealand|google uk|google us|daniel|samantha/i.test(v.name + ' ' + v.lang)) ||
              voices.find((v) => v.lang && v.lang.startsWith('en'));
            if (preferred) utter.voice = preferred;
          }

          window.speechSynthesis.speak(utter);
        }, 70);
      } catch (e) {
        playNavChime(chimeKind);
      }
    } else {
      playNavChime(chimeKind);
    }
  }

  /**
   * Speaks a single startup/nav step and resolves when finished (or plays Google Maps chime if voice is OFF).
   */
  function speakAndWait(text, chimeKind = 'bing', maxWaitMs = 2600) {
    return new Promise((resolve) => {
      if (muted) {
        setTimeout(resolve, 650);
        return;
      }
      if (!voiceDesired || hapticOnly || !('speechSynthesis' in window)) {
        playNavChime(chimeKind);
        setTimeout(resolve, Math.min(1150, maxWaitMs));
        return;
      }

      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        setTimeout(resolve, 220);
      };
      const timer = setTimeout(finish, maxWaitMs);

      try {
        if (chimeKind === 'bong') playTone(440, 110, 'sine', 0.15, 0);
        else if (chimeKind === 'ready') playTone(783.99, 95, 'sine', 0.14, 0);
        else playTone(1174.66, 65, 'sine', 0.12, 0);

        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = language === 'mi' ? 'mi-NZ' : 'en-NZ';
        utter.pitch = 0.85;
        utter.rate = 0.98;
        utter.volume = 1.0;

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
        playNavChime(chimeKind);
        finish();
      }
    });
  }

  /**
   * Geiger-Counter Proximity Alert Loop
   * - Auto-mutes below 15 km/h unless override is enabled
   * - Scales lead distance up to 800m at 100-110 km/h
   * - Supports Swiss-Cheese Cluster degraded road alerts
   */
  function evaluateProximityAlert(distanceM, speedKmh, isCluster = false, forceSim = false) {
    if (!forceSim && speedKmh < 15) {
      return { level: 0, zoneName: 'AUTO-MUTED (<15 KM/H)' };
    }

    const scaleFactor = speedKmh >= 95 ? 1.5 : speedKmh >= 70 ? 1.2 : 1.0;
    const detectLimit = 500 * scaleFactor;
    const approachLimit = 300 * scaleFactor;
    const impactLimit = 110 * scaleFactor;

    if (distanceM > detectLimit) {
      return { level: 0, zoneName: 'CLEAR SCANNING' };
    }

    const now = performance.now();
    let intervalMs = 1400;
    let freq = 2400;
    let level = 1;
    let zoneName = 'DETECTION ZONE';

    if (distanceM <= impactLimit) {
      level = 5;
      intervalMs = 115; // 9-10 beeps/sec continuous radar brap
      freq = isCluster ? 3200 : 2950;
      zoneName = isCluster ? 'SWISS CHEESE CORRIDOR AHEAD' : 'IMPACT ZONE — KEEP CLEAR';
    } else if (distanceM <= approachLimit) {
      const ratio = (distanceM - impactLimit) / Math.max(1, approachLimit - impactLimit);
      level = ratio < 0.4 ? 4 : ratio < 0.75 ? 3 : 2;
      intervalMs = 200 + ratio * 450; // 2 to 5 beeps/sec
      freq = 2650;
      zoneName = isCluster ? 'CLUSTER APPROACH' : 'APPROACH ZONE';
    }

    if (now - lastBeepTime >= intervalMs) {
      lastBeepTime = now;
      playTone(freq, level === 5 ? 75 : 95, level === 5 ? 'square' : 'sawtooth', 0.25);
      if (navigator.vibrate) {
        navigator.vibrate(level === 5 ? [70, 40, 70] : 50);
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
      if (voiceDesired) speakAnnouncement('Voice alerts enabled.', true, 'ready');
      else playNavChime('bing');
      return voiceDesired;
    }
    if (voiceDesired || voiceActive) {
      voiceDesired = false;
      try {
        voiceRecognizer.stop();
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
        voiceRecognizer.start();
        voiceActive = true;
      } catch (e) {
        voiceActive = false;
      }
      speakAnnouncement('Voice alerts enabled.', true, 'ready');
    }
    return voiceDesired;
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
    speakAnnouncement,
    speakAndWait,
    initHandsFreeTriggers,
    ensureVoiceArmed,
    toggleVoiceTrigger,
    setMuted,
    setHapticOnly,
    setLanguage,
    isMuted: () => muted,
    isHapticOnly: () => hapticOnly,
    isVoiceActive: () => voiceActive,
    isVoiceDesired: () => voiceDesired
  };
})();
