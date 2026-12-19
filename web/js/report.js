/**
 * Rim-Reaper-NZ — Mode 4 Council / NZTA / Claim / OIA Generator, League Table & Exporters
 */

window.RimReaperReport = (function () {
  const { el, state, showToast, downloadTextFile, escapeHtml } = window.RimReaperCore;

  // Approximate WGS84 / NZGD2000 to NZTM2000 (Easting / Northing in meters, central meridian 173°E)
  function wgs84ToNztm2000(lat, lon) {
    const easting = Math.round(1600000 + (lon - 173.0) * 111320 * Math.cos((lat * Math.PI) / 180) * 0.9996);
    const northing = Math.round(10000000 + lat * 110940 * 0.9996);
    return `${easting}E, ${northing}N (NZTM2000 / NZGD2000)`;
  }

  function getSelectedHazard() {
    return state.cachedHazards.find((h) => h.id === state.selectedHazardId) || state.cachedHazards[0];
  }

  function renderCouncilPreview(mode = 'email') {
    const h = getSelectedHazard();
    const box = el('council-export-preview');
    if (!box) return;

    document.querySelectorAll('.btn-doc-mode').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-mode') === mode);
    });

    if (!h) {
      box.textContent = [
        'NO RECORDED HAZARDS IN LOCAL DATABASE',
        '--------------------------------------------------------------------------------',
        'Rim-Reaper-NZ runs on live hardware sensors with zero mock data by default.',
        '',
        'To generate a Council / Waka Kotahi NZTA email, tyre/rim claim dossier,',
        'or OIA / LGOIMA request:',
        '  1. Tap "Report Pothole" in Drive mode, or',
        '  2. Add a manual entry in the Log tab, or',
        '  3. Enable optional Demo Sandbox in Settings to preview sample records.'
      ].join('\n');
      return;
    }

    const mapsLink = `https://www.google.com/maps?q=${h.lat},${h.lon}`;
    const nztmStr = wgs84ToNztm2000(h.lat, h.lon);
    const reportedDate = new Date(h.timestamp).toLocaleString('en-NZ');

    if (mode === 'email') {
      box.textContent = [
        `TO: ${h.authorityEmail}`,
        `CC: ${h.councillorEmail} (${h.wardName} Elected Ward Councillor)`,
        `SUBJECT: [URGENT ROAD DEFECT] ${h.severity} ${h.hazardType} — ${h.roadName} (${h.rammRef})`,
        `--------------------------------------------------------------------------------`,
        `Kia ora ${h.authorityName} Roading & Maintenance Team (${h.contractor}),`,
        ``,
        `Please log an urgent road surface maintenance defect captured by Rim-Reaper-NZ:`,
        ``,
        `• Hazard ID:          ${h.id}`,
        `• Hazard Category:    ${h.hazardType} (${h.severity})`,
        `• Road / Corridor:    ${h.roadName} (${h.roadType})`,
        `• RAMM Reference:     ${h.rammRef}`,
        `• NZ Left-Lane Side:  ${h.laneSide} — ${h.wheelTrack}`,
        `• Travel Bearing:     ${h.heading}° (${h.cardinal})`,
        `• WGS84 Coordinates:  ${h.lat.toFixed(6)}, ${h.lon.toFixed(6)} (±${h.accuracyM}m)`,
        `• NZGD2000 / NZTM:    ${nztmStr}`,
        `• Google Maps Pin:    ${mapsLink}`,
        `• Estimated Size:     ${h.diameterCm}cm diameter × ${h.depthCm}cm depth`,
        `• Impact G-Force:     ${h.gForce} G (${h.confirmations} independent driver confirmations, ${h.confidenceScore}% confidence)`,
        `• Wet-Weather Risk:   ${h.wetWeatherRisk ? 'YES — Water-filled / invisible crater hazard' : 'No'}`,
        `• First Logged:       ${reportedDate}`,
        `• Target SLA Window:  ${h.slaHours} Hours`,
        ``,
        `Notes: ${h.notes}`,
        ``,
        `Please confirm the CRM / RAMM Service Request ticket number once assigned.`
      ].join('\n');
    } else if (mode === 'claim') {
      box.textContent = [
        `================================================================================`,
        `NEW ZEALAND PUBLIC LIABILITY TYRE & RIM DAMAGE CLAIM DOSSIER`,
        `================================================================================`,
        `RESPONDENT AUTHORITY: ${h.authorityName} (${h.authorityEmail})`,
        `MAINTENANCE CONTRACTOR: ${h.contractor}`,
        `WARD JURISDICTION: ${h.wardName}`,
        ``,
        `1. PRIOR KNOWLEDGE & SLA BREACH EVIDENCE`,
        `   • Defect Reference:       ${h.id} (${h.rammRef})`,
        `   • First Logged in DB:     ${reportedDate}`,
        `   • Independent Reports:    ${h.confirmations} driver confirmations (${h.confidenceScore}% confidence)`,
        `   • Authority SLA Target:   ${h.slaHours} hours`,
        `   • Current Status:         ${h.status}`,
        ``,
        `2. EXACT LOCATION & NZ LEFT-HAND LANE TELEMETRY`,
        `   • Road Corridor:          ${h.roadName}`,
        `   • Carriageway & Track:    ${h.laneSide} | ${h.wheelTrack}`,
        `   • WGS84 Coordinates:      ${h.lat.toFixed(6)}, ${h.lon.toFixed(6)}`,
        `   • Dimensions & Peak G:    ${h.diameterCm}cm × ${h.depthCm}cm | Peak ${h.gForce}G vertical impulse`,
        `   • Map Verification:       ${mapsLink}`,
        ``,
        `3. ATTACHMENTS CHECKLIST FOR CLAIMANT`,
        `   [x] Rim-Reaper-NZ Timestamped Telemetry & Prior-Notice Log`,
        `   [x] Synchronized Dashcam .SRT Clip Bookmark`,
        `   [ ] Tyre / Alloy Wheel Repair or Replacement Tax Invoice (GST Incl.)`,
        `   [ ] Reference-Scale Photograph of Pothole & Damaged Rim/Sidewall`
      ].join('\n');
    } else if (mode === 'oia') {
      const actName = h.isStateHighway
        ? 'Official Information Act 1982 (OIA)'
        : 'Local Government Official Information and Meetings Act 1987 (LGOIMA)';
      box.textContent = [
        `TO: ${h.isStateHighway ? window.NZ_DATA.NZTA_AGENCY.oiaEmail : h.authorityEmail}`,
        `SUBJECT: Formal Request under the ${actName} — Road Maintenance & Inspection Records for ${h.roadName} (${h.rammRef})`,
        `--------------------------------------------------------------------------------`,
        `Tēnā koe,`,
        ``,
        `Pursuant to the ${actName}, I request the following official information regarding the road corridor at ${h.roadName} (RAMM Reference: ${h.rammRef}, Coordinates: ${h.lat.toFixed(5)}, ${h.lon.toFixed(5)}):`,
        ``,
        `1. All routine and reactive road inspection logs covering ${h.roadName} (${h.rammRef}) over the past 12 months.`,
        `2. The total number of public complaints, Snap Send Solve / Antenno reports, and contractor defect notices logged for this 1km segment over the past 12 months.`,
        `3. Details of all temporary cold-mix patches versus permanent hot-mix/structural repairs completed by ${h.contractor} at this location, including dates and contractual SLA compliance.`,
        `4. The total number and value of vehicle damage claims received for this road corridor in the past 24 months.`,
        ``,
        `Under section 15 of the Act, I look forward to your response within 20 working days.`
      ].join('\n');
    } else if (mode === 'snap') {
      box.textContent = [
        `[SNAP SEND SOLVE / ANTENNO QUICK PASTE BUNDLE]`,
        `Defect: ${h.severity} ${h.hazardType} (${h.diameterCm}cm x ${h.depthCm}cm)`,
        `Location: ${h.roadName} (${h.rammRef})`,
        `NZ Lane Side: ${h.laneSide} — ${h.wheelTrack}`,
        `GPS: ${h.lat.toFixed(6)}, ${h.lon.toFixed(6)} (${mapsLink})`,
        `Authority: ${h.authorityName} | Confirmations: ${h.confirmations}x`
      ].join('\n');
    }
  }

  function renderLeagueTable() {
    const tbody = el('league-table-body');
    if (!tbody) return;

    const byAuth = {};
    state.cachedHazards.forEach((h) => {
      const key = h.authorityName || 'Waka Kotahi NZTA';
      if (!byAuth[key]) {
        byAuth[key] = { name: key, open: 0, fixed: 0, rimBenders: 0, slaBreaches: 0, contractor: h.contractor };
      }
      if (h.status === 'Fixed') {
        byAuth[key].fixed++;
      } else {
        byAuth[key].open++;
        if (h.severity === 'Rim Bender') byAuth[key].rimBenders++;
        if (h.exportedAt && (Date.now() - h.exportedAt) / (1000 * 60 * 60) > (h.slaHours || 48)) {
          byAuth[key].slaBreaches++;
        }
      }
    });

    const rows = Object.values(byAuth).sort((a, b) => b.open - a.open);
    if (rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:28px 12px;color:var(--muted-foreground);">No council or NZTA defects logged yet. Real-sensor logs populate this accountability table automatically.</td></tr>`;
      return;
    }
    tbody.innerHTML = rows
      .map(
        (r, i) => `<tr>
        <td class="tabular-nums" style="font-family:var(--font-mono);font-weight:600;">#${i + 1}</td>
        <td>${escapeHtml(r.name)}</td>
        <td>${escapeHtml(r.contractor)}</td>
        <td class="tabular-nums" style="color:var(--status-critical);font-weight:600;">${r.open}</td>
        <td class="tabular-nums" style="color:var(--status-warning);font-weight:600;">${r.rimBenders}</td>
        <td class="tabular-nums" style="color:var(--status-success);font-weight:600;">${r.fixed}</td>
        <td><span class="status-pill ${r.slaBreaches > 0 ? 'sev-rim' : 'stat-fixed'}">${r.slaBreaches > 0 ? `${r.slaBreaches} Overdue` : 'On Target'}</span></td>
      </tr>`
      )
      .join('');
  }

  async function shareOrCopyReport() {
    const h = getSelectedHazard();
    const txt = el('council-export-preview') ? el('council-export-preview').textContent : '';
    if (navigator.share && h) {
      try {
        await navigator.share({
          title: `[RIM-REAPER-NZ] ${h.severity} ${h.hazardType} — ${h.roadName}`,
          text: txt,
          url: `https://www.google.com/maps?q=${h.lat},${h.lon}`
        });
        showToast('Shared Report via Mobile Share Sheet');
        return;
      } catch (e) {}
    }
    if (navigator.clipboard) navigator.clipboard.writeText(txt);
    showToast('Copied Report Dossier to Clipboard');
  }

  async function sendMailtoCouncil() {
    const h = getSelectedHazard();
    if (!h) {
      showToast('No recorded hazard selected to email.');
      return;
    }
    await window.RimReaperDB.updateHazard(h.id, { status: 'Exported', exportedAt: Date.now() });
    state.cachedHazards = await window.RimReaperDB.getAllHazards();
    renderCouncilPreview('email');
    renderLeagueTable();
    const subj = encodeURIComponent(`[ROAD DEFECT] ${h.severity} ${h.hazardType} — ${h.roadName} (${h.rammRef})`);
    const body = encodeURIComponent(el('council-export-preview').textContent);
    window.open(`mailto:${h.authorityEmail}?cc=${h.councillorEmail}&subject=${subj}&body=${body}`, '_self');
  }

  function exportCsv() {
    if (!state.cachedHazards || state.cachedHazards.length === 0) {
      showToast('No hazards recorded yet to export.');
      return;
    }
    const headers = [
      'ID',
      'Severity',
      'HazardType',
      'RoadName',
      'RAMM_Ref',
      'Authority',
      'Ward',
      'NZ_LeftLane',
      'WheelTrack',
      'HeadingDeg',
      'Latitude',
      'Longitude',
      'DiameterCm',
      'DepthCm',
      'GForce',
      'Confirmations',
      'ConfidencePct',
      'Status'
    ];
    const rows = state.cachedHazards.map((h) =>
      [
        h.id,
        `"${h.severity}"`,
        `"${h.hazardType}"`,
        `"${h.roadName}"`,
        `"${h.rammRef}"`,
        `"${h.authorityName}"`,
        `"${h.wardName}"`,
        `"${h.laneSide}"`,
        `"${h.wheelTrack}"`,
        h.heading,
        h.lat,
        h.lon,
        h.diameterCm,
        h.depthCm,
        h.gForce,
        h.confirmations,
        h.confidenceScore,
        `"${h.status}"`
      ].join(',')
    );
    downloadTextFile('Rim-Reaper-NZ-Council-NZTA-Batch.csv', [headers.join(','), ...rows].join('\n'), 'text/csv');
    showToast('Downloaded Bulk Council / NZTA CSV');
  }

  function exportGeoJson() {
    const geojson = {
      type: 'FeatureCollection',
      name: 'Rim-Reaper-NZ-Hazards',
      features: state.cachedHazards.map((h) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [h.lon, h.lat] },
        properties: h
      }))
    };
    downloadTextFile('Rim-Reaper-NZ-GIS.geojson', JSON.stringify(geojson, null, 2), 'application/geo+json');
    showToast('Downloaded GIS GeoJSON Bundle');
  }

  async function exportBackupDb() {
    const bundle = await window.RimReaperDB.exportBackupBundle();
    downloadTextFile('Rim-Reaper-NZ-Backup.pothole.json', JSON.stringify(bundle, null, 2), 'application/json');
    showToast('Downloaded Encrypted Offline Database Backup');
  }

  function exportEml() {
    const h = getSelectedHazard();
    if (!h) {
      showToast('No recorded hazard selected to export.');
      return;
    }
    renderCouncilPreview('email');
    const bodyText = el('council-export-preview') ? el('council-export-preview').textContent : '';
    const eml = [
      `To: ${h.authorityEmail}`,
      `Cc: ${h.councillorEmail}`,
      `Subject: [URGENT ROAD DEFECT] ${h.severity} ${h.hazardType} - ${h.roadName} (${h.rammRef})`,
      `Date: ${new Date().toUTCString()}`,
      `MIME-Version: 1.0`,
      `Content-Type: text/plain; charset=UTF-8`,
      ``,
      bodyText
    ].join('\r\n');
    downloadTextFile(`Rim-Reaper-NZ-${h.id}.eml`, eml, 'message/rfc822');
    showToast(`Downloaded ${h.id} Council Report (.EML)`);
  }

  function exportLeagueSummary() {
    const byAuth = {};
    state.cachedHazards.forEach((h) => {
      const key = h.authorityName || 'Waka Kotahi NZTA';
      if (!byAuth[key]) {
        byAuth[key] = { name: key, open: 0, fixed: 0, rimBenders: 0, slaBreaches: 0, contractor: h.contractor };
      }
      if (h.status === 'Fixed') byAuth[key].fixed++;
      else {
        byAuth[key].open++;
        if (h.severity === 'Rim Bender') byAuth[key].rimBenders++;
        if (h.exportedAt && (Date.now() - h.exportedAt) / (1000 * 60 * 60) > (h.slaHours || 48)) {
          byAuth[key].slaBreaches++;
        }
      }
    });
    const rows = Object.values(byAuth).sort((a, b) => b.open - a.open);
    const lines = [
      `================================================================================`,
      `RIM-REAPER-NZ // NATIONAL COUNCIL & WAKA KOTAHI ACCOUNTABILITY LEAGUE REPORT`,
      `Generated: ${new Date().toLocaleString('en-NZ')}`,
      `================================================================================`,
      `RANK | AUTHORITY                              | OPEN | CRIT | FIXED | SLA BREACH`,
      `--------------------------------------------------------------------------------`,
      ...rows.map(
        (r, i) =>
          `#${String(i + 1).padEnd(3)} | ${String(r.name).slice(0, 38).padEnd(38)} | ${String(r.open).padEnd(4)} | ${String(r.rimBenders).padEnd(4)} | ${String(r.fixed).padEnd(5)} | ${r.slaBreaches} overdue`
      )
    ];
    downloadTextFile('Rim-Reaper-NZ-Council-League-Report.txt', lines.join('\n'), 'text/plain');
    showToast('Exported National Council Accountability League Summary');
  }

  const SHARE_TARGETS = {
    pwa: 'https://mrmegatronix.github.io/Rim-Reaper-NZ/web/',
    apk: 'https://mrmegatronix.github.io/Rim-Reaper-NZ/apk/',
    ios: 'https://mrmegatronix.github.io/Rim-Reaper-NZ/ios/',
    remote: 'https://mrmegatronix.github.io/Rim-Reaper-NZ/web/remote.html',
    lan:
      window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()
        ? 'https://mrmegatronix.github.io/Rim-Reaper-NZ/web/'
        : window.location.origin + window.location.pathname,
    landing: 'https://mrmegatronix.github.io/Rim-Reaper-NZ/'
  };

  let activeReportQrTarget = 'pwa';
  let activeModalQrTarget = 'pwa';

  function getTargetPayload(target) {
    if (target === 'remote') {
      const pin =
        window.RimReaperPinSync && window.RimReaperPinSync.getActivePin
          ? window.RimReaperPinSync.getActivePin()
          : '';
      return pin ? `${SHARE_TARGETS.remote}?pair=${pin}` : SHARE_TARGETS.remote;
    }
    if (target === 'p2p') {
      const h = getSelectedHazard();
      if (h) {
        const base = SHARE_TARGETS.pwa;
        const p2pPayload = encodeURIComponent(
          JSON.stringify({
            id: h.id,
            lat: h.lat,
            lon: h.lon,
            heading: h.heading,
            severity: h.severity,
            hazardType: h.hazardType,
            roadName: h.roadName,
            wheelTrack: h.wheelTrack
          })
        );
        return `${base}?p2p=${p2pPayload}`;
      }
    }
    return SHARE_TARGETS[target] || SHARE_TARGETS.pwa;
  }

  function generateQrCode(url, containerEl) {
    if (!containerEl) return;
    try {
      if (typeof window.qrcode !== 'undefined') {
        const qr = window.qrcode(0, 'M');
        qr.addData(url);
        qr.make();
        containerEl.innerHTML = qr.createSvgTag({ scalable: true, margin: 1 });
        return;
      }
    } catch (e) {
      console.warn('Offline QR generator fallback:', e);
    }
    const enc = encodeURIComponent(url);
    containerEl.innerHTML = `<img src="https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${enc}" alt="QR Code" style="width:100%;height:100%;" />`;
  }

  function renderShareQr(target = 'pwa', isModal = false) {
    const url = getTargetPayload(target);
    if (isModal) {
      activeModalQrTarget = target;
      generateQrCode(url, el('modal-qr-code-box'));
      if (el('modal-qr-link-text')) el('modal-qr-link-text').textContent = url;
    } else {
      activeReportQrTarget = target;
      generateQrCode(url, el('qr-code-box'));
      if (el('qr-link-text')) el('qr-link-text').textContent = url;
    }
  }

  function copyShareLink(target = 'pwa') {
    const url = getTargetPayload(target);
    if (navigator.clipboard) {
      navigator.clipboard.writeText(url);
    }
    showToast(`📋 Copied Link: ${url}`);
  }

  async function shareAppLink(target = 'pwa') {
    const url = getTargetPayload(target);
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Rim-Reaper-NZ — Pothole Radar Detector',
          text: 'Real-time Aotearoa Pothole Radar Detector & 3D Street Map HUD',
          url
        });
        showToast('Shared app link');
        return;
      } catch (e) {}
    }
    copyShareLink(target);
  }

  function openShareModal(target = 'pwa') {
    const modal = el('qr-share-modal');
    if (modal) {
      modal.classList.add('open');
      renderShareQr(target, true);
    }
  }

  function closeShareModal() {
    const modal = el('qr-share-modal');
    if (modal) modal.classList.remove('open');
  }

  return {
    getSelectedHazard,
    renderCouncilPreview,
    renderLeagueTable,
    shareOrCopyReport,
    sendMailtoCouncil,
    exportCsv,
    exportGeoJson,
    exportBackupDb,
    exportEml,
    exportLeagueSummary,
    renderShareQr,
    generateQrCode,
    copyShareLink,
    shareAppLink,
    openShareModal,
    closeShareModal,
    getActiveTargets: () => ({ report: activeReportQrTarget, modal: activeModalQrTarget })
  };
})();
