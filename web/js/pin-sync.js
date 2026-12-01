/**
 * Rim-Reaper-NZ — 6-Digit PIN-Coded Driver–Passenger Live Device Sync Engine
 * Implements the mandatory `pin-coded-access` OTP Input Standard:
 *  - createOtpInput(container, { length: 6, onChange, onComplete, validate })
 *  - Multi-Transport Real-Time Sync across separate physical smartphones (ntfy.sh SSE/JSON cloud relay)
 *    plus same-device BroadcastChannel fallback.
 */

window.RimReaperPinSync = (function () {
  const LS_PIN_KEY = 'rim_reaper_pair_pin_v1';
  const senderId = 'RR-' + Math.random().toString(36).slice(2, 10);

  let activePin = localStorage.getItem(LS_PIN_KEY) || '';
  let isPaired = false;
  let sseSource = null;
  let roomChannel = null;
  let peerCount = 0;
  let lastTelemetryPublishTime = 0;
  let applyingRemoteEvent = false;
  const statusListeners = [];
  const processedMsgIds = new Set();

  /**
   * Standard `pin-coded-access` 6-Digit OTP / PIN Input Component
   */
  function createOtpInput(container, options = {}) {
    const length = options.length || 6;
    const onChange = typeof options.onChange === 'function' ? options.onChange : null;
    const onComplete = typeof options.onComplete === 'function' ? options.onComplete : null;
    const validate = typeof options.validate === 'function' ? options.validate : null;

    if (!container) return null;
    container.innerHTML = '';

    const wrapper = document.createElement('div');
    wrapper.className = 'otp-widget';

    const row = document.createElement('div');
    row.className = 'otp-row';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', options.ariaLabel || 'One-time verification code');

    const statusEl = document.createElement('div');
    statusEl.className = 'otp-status';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');

    const cells = [];

    for (let i = 0; i < length; i++) {
      const input = document.createElement('input');
      input.type = 'text';
      input.inputMode = 'numeric';
      input.maxLength = 1;
      input.autocomplete = 'one-time-code';
      input.className = 'otp-cell';
      input.setAttribute('aria-label', `Digit ${i + 1}`);
      input.dataset.index = String(i);
      row.appendChild(input);
      cells.push(input);
    }

    wrapper.appendChild(row);
    wrapper.appendChild(statusEl);
    container.appendChild(wrapper);

    function syncFilledClasses() {
      cells.forEach((c) => {
        c.classList.toggle('filled', c.value.length > 0);
      });
    }

    function clearVisualValidation() {
      row.classList.remove('otp-success', 'otp-error', 'otp-shake');
      statusEl.className = 'otp-status';
      statusEl.textContent = '';
    }

    function getValue() {
      return cells.map((c) => c.value).join('');
    }

    async function checkCompletion() {
      const code = getValue();
      if (onChange) onChange(code);
      if (code.length === length && cells.every((c) => /^\d$/.test(c.value))) {
        if (onComplete) onComplete(code);
        if (validate) {
          try {
            const ok = await Promise.resolve(validate(code));
            if (ok) {
              setSuccess(typeof ok === 'string' ? ok : 'Verified • Live Sync Linked');
            } else {
              setError('Invalid code, try again');
            }
          } catch (err) {
            setError(err && err.message ? err.message : 'Invalid code, try again');
          }
        }
      }
    }

    function focusCell(idx) {
      const target = cells[Math.max(0, Math.min(length - 1, idx))];
      if (target) {
        target.focus();
        target.select();
      }
    }

    cells.forEach((cell, idx) => {
      cell.addEventListener('focus', () => {
        cell.select();
      });

      cell.addEventListener('keydown', (e) => {
        if (cell.readOnly && e.key !== 'Tab') return;

        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          if (idx > 0) focusCell(idx - 1);
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          if (idx < length - 1) focusCell(idx + 1);
          return;
        }
        if (e.key === 'Home') {
          e.preventDefault();
          focusCell(0);
          return;
        }
        if (e.key === 'End') {
          e.preventDefault();
          let lastFilled = 0;
          cells.forEach((c, i) => {
            if (c.value) lastFilled = i;
          });
          focusCell(lastFilled < length - 1 && cells[lastFilled].value ? lastFilled : length - 1);
          return;
        }
        if (e.key === 'Backspace') {
          e.preventDefault();
          clearVisualValidation();
          if (cell.value) {
            cell.value = '';
            syncFilledClasses();
            if (onChange) onChange(getValue());
          } else if (idx > 0) {
            cells[idx - 1].value = '';
            syncFilledClasses();
            focusCell(idx - 1);
            if (onChange) onChange(getValue());
          }
          return;
        }
        if (e.key === 'Delete') {
          e.preventDefault();
          clearVisualValidation();
          cell.value = '';
          syncFilledClasses();
          if (onChange) onChange(getValue());
          return;
        }
        // Allow pressing the exact same digit to overwrite and advance
        if (/^\d$/.test(e.key) && cell.value === e.key) {
          e.preventDefault();
          clearVisualValidation();
          cell.value = e.key;
          syncFilledClasses();
          if (idx < length - 1) {
            focusCell(idx + 1);
          }
          checkCompletion();
        }
      });

      cell.addEventListener('input', () => {
        if (cell.readOnly) return;
        clearVisualValidation();
        const digits = (cell.value || '').replace(/\D/g, '');
        if (!digits) {
          cell.value = '';
          syncFilledClasses();
          if (onChange) onChange(getValue());
          return;
        }
        cell.value = digits[0];
        syncFilledClasses();
        if (idx < length - 1) {
          focusCell(idx + 1);
        }
        checkCompletion();
      });
    });

    row.addEventListener('paste', (e) => {
      if (cells.some((c) => c.readOnly)) return;
      e.preventDefault();
      clearVisualValidation();
      const raw = (e.clipboardData || window.clipboardData).getData('text') || '';
      const digits = raw.replace(/\D/g, '').slice(0, length);
      if (!digits) return;

      const activeIdx = cells.indexOf(document.activeElement);
      const startIdx = activeIdx >= 0 ? activeIdx : 0;
      let lastIdx = startIdx;

      for (let i = 0; i < digits.length && startIdx + i < length; i++) {
        cells[startIdx + i].value = digits[i];
        lastIdx = startIdx + i;
      }
      syncFilledClasses();
      focusCell(Math.min(length - 1, lastIdx + 1));
      checkCompletion();
    });

    function setValue(str = '') {
      clearVisualValidation();
      const digits = String(str).replace(/\D/g, '').slice(0, length);
      cells.forEach((c, i) => {
        c.readOnly = false;
        c.value = digits[i] || '';
      });
      syncFilledClasses();
      if (onChange) onChange(getValue());
    }

    function clear() {
      clearVisualValidation();
      cells.forEach((c) => {
        c.readOnly = false;
        c.value = '';
      });
      syncFilledClasses();
      if (onChange) onChange('');
    }

    function focus() {
      const firstEmpty = cells.findIndex((c) => !c.value);
      focusCell(firstEmpty >= 0 ? firstEmpty : 0);
    }

    function setSuccess(message = 'Verified') {
      row.classList.remove('otp-error', 'otp-shake');
      row.classList.add('otp-success');
      cells.forEach((c) => {
        c.readOnly = true;
      });
      statusEl.className = 'otp-status status-success';
      statusEl.textContent = message;
    }

    function setError(message = 'Invalid code, try again') {
      cells.forEach((c) => {
        c.readOnly = false;
      });
      row.classList.remove('otp-success', 'otp-shake');
      void row.offsetWidth; // trigger reflow for shake replay
      row.classList.add('otp-error', 'otp-shake');
      statusEl.className = 'otp-status status-error';
      statusEl.textContent = message;
    }

    function reset() {
      clear();
    }

    return {
      getValue,
      setValue,
      clear,
      focus,
      setError,
      setSuccess,
      reset
    };
  }

  function notifyStatus() {
    const info = {
      pin: activePin,
      formattedPin: activePin ? `${activePin.slice(0, 3)}-${activePin.slice(3)}` : '------',
      isPaired,
      peerCount
    };
    statusListeners.forEach((fn) => {
      try {
        fn(info);
      } catch (e) {}
    });
  }

  function onStatusChange(cb) {
    statusListeners.push(cb);
    notifyStatus();
  }

  function generateRandomPin() {
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  function ensureDriverPin() {
    if (!/^\d{6}$/.test(activePin)) {
      activePin = generateRandomPin();
      localStorage.setItem(LS_PIN_KEY, activePin);
    }
    connectToPinChannel(activePin);
    return activePin;
  }

  function regenerateDriverPin() {
    activePin = generateRandomPin();
    localStorage.setItem(LS_PIN_KEY, activePin);
    peerCount = 0;
    connectToPinChannel(activePin);
    return activePin;
  }

  function disconnectPinChannel() {
    if (sseSource) {
      try {
        sseSource.close();
      } catch (e) {}
      sseSource = null;
    }
    if (roomChannel) {
      try {
        roomChannel.close();
      } catch (e) {}
      roomChannel = null;
    }
    isPaired = false;
    peerCount = 0;
    notifyStatus();
  }

  async function handleIncomingEnvelope(envelope) {
    if (!envelope || !envelope.type || envelope.senderId === senderId) return;
    if (envelope.msgId && processedMsgIds.has(envelope.msgId)) return;
    if (envelope.msgId) {
      processedMsgIds.add(envelope.msgId);
      if (processedMsgIds.size > 300) {
        const first = processedMsgIds.values().next().value;
        processedMsgIds.delete(first);
      }
    }

    isPaired = true;
    peerCount = Math.max(1, peerCount);
    notifyStatus();

    if (envelope.type === 'pair_hello') {
      const isDriver = !document.title.includes('Remote') && !document.title.includes('Admin');
      publishToPinRoom('pair_ack', { role: isDriver ? 'driver' : 'passenger' });
      if (isDriver && window.RimReaperDB && window.RimReaperDB.getAllHazards) {
        const all = await window.RimReaperDB.getAllHazards();
        const compactList = all.slice(0, 6).map((h) => ({
          id: h.id,
          lat: h.lat,
          lon: h.lon,
          heading: h.heading,
          cardinal: h.cardinal,
          laneSide: h.laneSide,
          wheelTrack: h.wheelTrack,
          severity: h.severity,
          hazardType: h.hazardType,
          roadName: h.roadName,
          status: h.status
        }));
        publishToPinRoom('sync_snapshot', compactList);
      }
      return;
    }

    if (envelope.type === 'pair_ack') {
      peerCount = Math.max(1, peerCount);
      notifyStatus();
      return;
    }

    applyingRemoteEvent = true;
    try {
      if (envelope.type === 'telemetry_override' && envelope.payload) {
        if (window.GeoLaneEngine && window.GeoLaneEngine.setManualTelemetry) {
          window.GeoLaneEngine.setManualTelemetry(envelope.payload, null, false);
        }
        if (window.RimReaperDrive && window.RimReaperDrive.refreshTelemetryAndHUD) {
          window.RimReaperDrive.refreshTelemetryAndHUD();
        }
      } else if (envelope.type === 'sync_snapshot' && Array.isArray(envelope.payload) && window.RimReaperDB) {
        for (const item of envelope.payload) {
          if (item && typeof item.lat === 'number' && typeof item.lon === 'number') {
            await window.RimReaperDB.logHazard(
              Object.assign({}, item, { manualOverride: true, _fromPinSync: true })
            );
          }
        }
      } else if (
        (envelope.type === 'hazard_added' || envelope.type === 'hazard_deduped') &&
        envelope.payload &&
        window.RimReaperDB
      ) {
        await window.RimReaperDB.logHazard(
          Object.assign({}, envelope.payload, { manualOverride: true, _fromPinSync: true })
        );
      } else if (envelope.type === 'hazard_updated' && envelope.payload && window.RimReaperDB) {
        await window.RimReaperDB.updateHazard(
          envelope.payload.id,
          Object.assign({}, envelope.payload, { _fromPinSync: true })
        );
      } else if (envelope.type === 'hazard_deleted' && envelope.payload && window.RimReaperDB) {
        await window.RimReaperDB.deleteHazard(envelope.payload.id);
      }
    } catch (e) {
    } finally {
      applyingRemoteEvent = false;
    }
  }

  function publishToPinRoom(type, payload) {
    if (applyingRemoteEvent || !/^\d{6}$/.test(activePin)) return;
    if (payload && payload._fromPinSync) return;

    // Rate-limit continuous slider telemetry to 350ms on cloud relay
    const now = Date.now();
    const isTelemetry = type === 'telemetry_override';

    const envelope = {
      msgId: `${senderId}-${now}-${Math.random().toString(36).slice(2, 6)}`,
      senderId,
      pin: activePin,
      type,
      payload,
      ts: now
    };

    if (roomChannel) {
      try {
        roomChannel.postMessage(envelope);
      } catch (e) {}
    }

    if (isTelemetry && now - lastTelemetryPublishTime < 350) {
      return;
    }
    if (isTelemetry) lastTelemetryPublishTime = now;

    // Zero-config cross-device mobile cloud pub/sub relay (enforce <3800 byte limit for ntfy.sh inline JSON)
    try {
      let cloudEnvelope = envelope;
      let bodyStr = JSON.stringify(cloudEnvelope);
      if (bodyStr.length > 3800 && payload && typeof payload === 'object') {
        const slimPayload = Object.assign({}, payload);
        delete slimPayload.photoDataUrl;
        delete slimPayload.afterPhotoDataUrl;
        cloudEnvelope = Object.assign({}, envelope, { payload: slimPayload });
        bodyStr = JSON.stringify(cloudEnvelope);
      }
      if (bodyStr.length <= 4000) {
        fetch(`https://ntfy.sh/rim-reaper-nz-pin-${activePin}`, {
          method: 'POST',
          body: bodyStr
        }).catch(() => {});
      }
    } catch (e) {}
  }

  function connectToPinChannel(pin) {
    const cleanPin = String(pin || '').replace(/\D/g, '');
    if (!/^\d{6}$/.test(cleanPin)) {
      return false;
    }

    if (sseSource) {
      try {
        sseSource.close();
      } catch (e) {}
      sseSource = null;
    }
    if (roomChannel) {
      try {
        roomChannel.close();
      } catch (e) {}
      roomChannel = null;
    }

    activePin = cleanPin;
    localStorage.setItem(LS_PIN_KEY, activePin);
    isPaired = true;

    if (typeof BroadcastChannel !== 'undefined') {
      roomChannel = new BroadcastChannel(`rim_reaper_nz_pin_${activePin}`);
      roomChannel.onmessage = (ev) => {
        if (ev.data) handleIncomingEnvelope(ev.data);
      };
    }

    if (typeof EventSource !== 'undefined') {
      try {
        sseSource = new EventSource(`https://ntfy.sh/rim-reaper-nz-pin-${activePin}/sse`);
        sseSource.onmessage = (ev) => {
          try {
            const outer = JSON.parse(ev.data);
            if (outer && outer.event === 'message' && outer.message) {
              const inner = JSON.parse(outer.message);
              handleIncomingEnvelope(inner);
            }
          } catch (e) {}
        };
      } catch (e) {}
    }

    notifyStatus();
    publishToPinRoom('pair_hello', { connectedAt: Date.now() });
    return true;
  }

  // Automatically forward local RimReaperDB events over the paired PIN channel
  if (window.RimReaperDB && window.RimReaperDB.onUpdate) {
    window.RimReaperDB.onUpdate((type, payload) => {
      if (applyingRemoteEvent || !isPaired) return;
      if (
        type === 'telemetry_override' ||
        type === 'hazard_added' ||
        type === 'hazard_deduped' ||
        type === 'hazard_updated' ||
        type === 'hazard_deleted'
      ) {
        publishToPinRoom(type, payload);
      }
    });
  }

  function getPairRemoteUrl(pin = activePin) {
    const isNative = Boolean(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    if (isNative) {
      return `https://mrmegatronix.github.io/Rim-Reaper-NZ/web/remote.html?pair=${pin}`;
    }
    const href = window.location.href.split('?')[0].split('#')[0];
    const dirHref = href.endsWith('.html') ? href.replace(/[^/]*$/, '') : href.endsWith('/') ? href : href + '/';
    const remoteUrl = new URL('./remote.html', dirHref).toString();
    return `${remoteUrl}?pair=${pin}`;
  }

  return {
    createOtpInput,
    ensureDriverPin,
    regenerateDriverPin,
    connectToPinChannel,
    disconnectPinChannel,
    publishToPinRoom,
    onStatusChange,
    getPairRemoteUrl,
    getActivePin: () => activePin,
    isPaired: () => isPaired
  };
})();
