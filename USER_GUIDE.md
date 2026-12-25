# Rim-Reaper NZ — Official User Guide (v3.10.0)

**True OLED Black Aotearoa Road Hazard Radar, Co-Pilot Console & Sniper Mode**
Engineered by [codebynikko](https://mrmegatronix.github.io/_codebynikko/) · Aotearoa New Zealand

---

## 1. Getting Started & Installation

### Live Portals
- **Landing Page & QR Hub:** https://mrmegatronix.github.io/Rim-Reaper-NZ/
- **Driver Cockpit (Web App / PWA):** https://mrmegatronix.github.io/Rim-Reaper-NZ/web/
- **Co-Pilot Console:** https://mrmegatronix.github.io/Rim-Reaper-NZ/web/remote.html
- **Rim-Reaper Sniper Mode:** https://mrmegatronix.github.io/Rim-Reaper-NZ/web/sniper.html
- **Android APK Portal:** https://mrmegatronix.github.io/Rim-Reaper-NZ/apk/
- **iOS Install Portal:** https://mrmegatronix.github.io/Rim-Reaper-NZ/ios/
- **Offline Web User Guide:** https://mrmegatronix.github.io/Rim-Reaper-NZ/web/guide.html

### Installing on Your Device
- **Android APK:** Open the Android APK Portal, download `Rim-Reaper-NZ.apk`, verify the SHA-256 checksum if desired, and install.
- **Android / Desktop PWA:** Open the Driver Cockpit in Chrome/Edge and tap **Install** in the top bar. Updates apply automatically on launch.
- **iOS (iPhone / iPad):** Open the Driver Cockpit in Safari → tap **Share** → **Add to Home Screen**.

### Hardware Radar Boot Self-Test
On launch, Rim-Reaper NZ runs a fast hardware radar detector Power-On Self-Test (POST):
1. `X-BAND` (`10.525 GHz`)
2. `K-BAND` (`24.150 GHz`)
3. `KA-BAND` (`34.700 GHz`)
4. `LASER` (`904 nm` LIDAR)
5. `GPS · POTHOLE RADAR · ARMED`

Local weather and Waka Kotahi NZTA road hazard feeds download silently in the background. Tap **ENTER COCKPIT** at any time to skip straight into Drive Mode.

### First-Run Home Address
When prompted for a Home Address, speak or type your address, tap **Use Current GPS Location**, or tap **Skip**. You can edit your Home address anytime under **Settings → Home Address**.

---

## 2. Driver Cockpit (OLED Black HUD)

The Drive Cockpit is optimized for true `#000000` OLED screens with zero visual clutter:

### Top Bar
- **Clock:** Live 24-hour NZ clock with blinking colons.
- **Audio Quick Switches:**
  - **Sound:** Toggles submarine sonar pings and caution chimes ON/OFF.
  - **Voice:** Toggles spoken hazard, turn-by-turn, speed, and PIN announcements ON/OFF.
  - **Alerts:** Toggles speed limit and overspeed alerts ON/OFF.
- **Utility Icons:** **Co-Pilot** (6-digit PIN & QR pairing), **Cast** (external display / TV), **Settings**.
- **Navigation Tabs:** `Drive`, `Log`, `Route`, `Report`.

### Top Telemetry, Search & Traffic Bar
- **Speed & NZ Speed Zone:** Live GPS speed (`km/h`) next to the active New Zealand speed limit disc.
- **Status, Heading & Street:** Shows active mode (`RADAR LIVE` / `WALK RADAR`), compass heading, compact weather badge (tap for road-grip details), and your current road/street name (tap to recenter GPS).
- **Destination Search (`Where to?`):** Click directly into the search bar and type any NZ street address, suburb, or town. Choose a live suggestion, tap the **Mic** icon to speak, press **GO** to lock an OSRM route, or tap the **Pin** button for saved quick picks, Home, and **End Journey**.
- **Waka Kotahi NZTA Traffic Alerts:** Single-line live highway hazard ticker; tap to inspect all active NZTA alerts.

### Bottom Dock (3 Pothole Log Buttons)
- **Minor (Yellow):** Surface ding or cracking.
- **Bump (Orange):** Moderate pothole or suspension jolt.
- **Severe (Red):** Rim-bending crater or dropout.
- Tap once to save the backtracked left-lane GPS coordinates locally into IndexedDB. Camera capture is intentionally omitted from Drive Mode for road safety (use **Sniper Mode** on foot or **Log** when parked).

### Driving Focus & Passenger Safety
- When a journey or vehicle motion starts (`> 10 km/h`), **Auto-Hide Toolbars in Motion** collapses top nav/search chrome automatically so the map stays unobstructed.
- Opening Settings or non-Drive tabs while moving displays a **Vehicle in Motion** prompt asking a passenger to confirm before continuing.
- **OLED Standby Mode:** Available in Settings (`Standby Power Saver`); dims to pure black clock + speed and auto-wakes on any alert or screen tap.

---

## 3. Proximity Warnings, Sonar & Screen-Edge Alerts

### Speed-Relative Proximity Scaling
Proximity radius and submarine sonar cadence automatically scale with your speed:

| Mode | Speed Range | Sonar Sweep Range | Proximity Edge Range | Impact Zone | Coverage |
| --- | --- | --- | --- | --- | --- |
| **Walk Mode** | `< 15 km/h` | `45 m` | `60 m` | `12 m` | `360°` omnidirectional |
| **Urban Drive** | `15 – 64 km/h` | `100 – 210 m` | `140 – 295 m` | `45 m` | Forward carriageway |
| **Highway Drive** | `>= 65 km/h` | `210 – 380 m` | `295 – 530 m` | `90 m` | Forward carriageway |

### 3-Tier Proximity Screen-Edge Alerts (Driver & Co-Pilot)
Full-perimeter screen-edge glows escalate as you close in on a logged pothole:
- **Yellow (`WARNING`):** Target enters proximity alert range (`> 62%` of range).
- **Orange (`APPROACHING`):** Mid-range (`30% – 62%` of range) with faster sonar pings.
- **Red (`IMMINENT`):** Close / impact range (`<= 30%` or inside impact zone) with rapid strobe and circular radar sweep overlay until cleared.

### 3-Tier Overspeed Screen-Edge Alerts
- **`+5 km/h` over zone:** Yellow screen-edge pulse (`SPEED ALERT +5`).
- **`+10 km/h` over zone:** Orange screen-edge pulse (`SUPER SPEED +10`).
- **`+20 km/h` over zone:** Red screen-edge pulse (`MEGA SPEED +20`).

---

## 4. Co-Pilot Console (6-Digit PIN Sync)

1. Start a route on the driver device; when asked **"Co-Pilots Present?"**, tap or say **"Yes"** to read the 6-digit pairing PIN aloud (or tap the **Co-Pilot** icon to show the PIN + QR code).
2. On the passenger device, scan the QR code or open `web/remote.html` and enter the 6-digit PIN.
3. **Co-Pilot Features:**
   - Live dark Leaflet map with **2-lane perspective + circular radar overlay**.
   - **Early Proximity Warnings** (screen-edge Yellow/Orange/Red + sonar) triggering ahead of the driver device.
   - Log potholes in **Left Lane** or **Right Lane** and **Left / Middle / Right** track positions, with optional photo attachment.
   - Live GPS street readout, synced journey distance, live Open-Meteo weather, **15-minute Waka Kotahi NZTA alert log** (non-destructive Dismiss keeps audit history), and visible **Locally Saved Potholes** list.

---

## 5. Rim-Reaper Sniper Mode (Walk & Snap)

For pedestrians or walkers spotting potholes on foot:
1. Open **Sniper Mode** (`web/sniper.html` or via **Settings → Sniper Mode**).
2. Tap **Enable Live Camera** to activate the full-screen crosshair reticle viewfinder (or tap **Take / Pick Photo** for native camera capture).
3. Verify the locked GPS street & coordinates at the top, choose **Left/Right Lane**, **Left/Middle/Right**, and **Minor / Bump / Severe**.
4. Tap **SNAP & LOG POTHOLE** to store a compressed JPEG photo + GPS fix locally in the shared IndexedDB database.

---

## 6. Walk Test Mode (Neighbour House Testing)

Test proximity alerts, sonar pings, and screen-edge glows without driving:
1. Open **Settings → Walk Test**.
2. Type or speak a few neighbour house addresses and tap **Add Neighbour House Pothole** (or tap **`+25m Ahead`**, **`+50m Ahead`**, **`+80m Ahead`**).
3. Close the modal and walk past the markers with your phone. Walk Mode (`< 15 km/h`) immediately activates `360°` proximity radar (`60m` edge / `45m` sonar) with zero grace-period delay.
4. Tap **Clear All Walk Tests** when finished.

---

## 7. Arrival Merge Review & Council Reporting

### End-of-Journey Merge Prompt
When you arrive within `65 m` of your destination (or tap **End Journey** in the destination picker), the master driver device asks whether to merge all Driver, Co-Pilot, and Sniper pothole logs for review (supports voice `"Yes"` / `"No"`):
- Combines duplicate entries within `12 m` while keeping photos and highest severity.
- Opens the **Log** tab immediately for inspection.

### Submitting to NZ Councils & Waka Kotahi NZTA
- Open the **Report** tab to auto-match logged potholes to **Waka Kotahi NZTA** (State Highways) or the responsible local council across all **67 New Zealand territorial authorities**.
- Export ready-to-send council emails, CSV spreadsheets, or GeoJSON files.

---

## 8. Cast Cockpit, Offline Cache & Settings

- **Cast Cockpit:** Tap the **Cast** icon in the top bar (or **Settings → Cast Screen**) to cast via W3C Presentation API (Chromecast / wireless display) or launch a dedicated fullscreen external display window.
- **Offline Map Cache:** Under **Settings → Map Style & Offline Cache**, pick your map theme and tap **Cache 15km Offline** to store local tiles for rural mobile blackspots.
- **Audio & Overlay Controls:** Independent **Voice Volume** and **Beeps & Pings Volume** sliders, **Vehicle Type** selector (`Car`, `4WD / Ute`, `Motorcycle / EV`, `Truck / Van`), and optional **3D Road Overlay** (`Left Lane` / `Right Lane`).
- **Privacy & Live Sensors:** Zero mock data by default. All pothole records, photos, and home addresses stay locally on your device in IndexedDB / localStorage. An optional **Demo Sandbox & Road Simulator** is available under **Settings → Demo Sandbox & Road Simulator**.
