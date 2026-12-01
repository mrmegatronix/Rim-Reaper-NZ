# Rim-Reaper NZ

> **Aotearoa Left-Lane Road Hazard Detection, 3D / Lanes Driving HUD, and Automated 67 Council / Waka Kotahi NZTA RAMM Reporting Suite**

Engineered by **codebynikko** using the **shadcn/ui Zinc Dark** design system, zero default mock data, and multi-platform release distribution (`/`, `/web/`, `/apk/`, `/ios/`).

## Live Deployment Endpoints

- **Business Landing Page:** https://mrmegatronix.github.io/Rim-Reaper-NZ/
- **Web App (Offline PWA):** https://mrmegatronix.github.io/Rim-Reaper-NZ/web/
- **Android APK Portal:** https://mrmegatronix.github.io/Rim-Reaper-NZ/apk/
- **iOS Release & TestFlight Portal:** https://mrmegatronix.github.io/Rim-Reaper-NZ/ios/
- **Ops Admin Panel:** https://mrmegatronix.github.io/Rim-Reaper-NZ/web/admin.html
- **Passenger Co-Pilot Remote:** https://mrmegatronix.github.io/Rim-Reaper-NZ/web/remote.html
- **Developer Studio (`codebynikko`):** https://mrmegatronix.github.io/Rim-Reaper-NZ/web/codebynikko.html

## Architecture & Directory Layout

```text
Rim-Reaper-NZ/
├── index.html                  # shadcn/ui business landing page (/)
├── web/                        # Self-contained offline-first PWA & Capacitor webDir (/web/)
├── apk/                        # Android APK download & sideload portal (/apk/)
├── ios/                        # iOS TestFlight / Safari PWA portal (/ios/)
├── native/android/             # Capacitor Android Gradle project
├── native/ios/                 # Capacitor iOS Xcode workspace
└── .github/workflows/          # Automated Android APK & iOS IPA CI workflows
```

## Key Capabilities

- **Zero Mock Data by Default:** Launches 100% on live hardware GPS and motion sensors with clean shadcn empty states; optional Demo Sandbox is strictly opt-in inside Settings.
- **3D / Lanes Keep-Left HUD:** Tilted 3D perspective road map with translucent NZ left-lane overlays, road-locked OSRM vehicle routing, and dynamic crater avoidance beams.
- **Voice Alerts & Navigation Chimes:** Spoken alerts for speed limits, NZ road signs, and startup readiness — automatically switching to Google Maps–style synthesized bleeps, bings, and bongs when voice mode is disabled.
- **6-Digit PIN Co-Pilot Sync:** Real-time driver-to-passenger pairing (`pin-coded-access` standard) over cloud SSE relay and local `BroadcastChannel`.
- **67 NZ Councils + Waka Kotahi NZTA:** Offline jurisdiction resolver, `SH1`–`SH94` RAMM `RS/RP` coordinates, Waimate & South Canterbury waypoints, Council Email / Tyre Claim / OIA / CSV / GeoJSON / Dashcam `.SRT` exporters.

## Native Mobile Build Commands

```bash
npm install
npm run android:build:debug   # Syncs /web/ into native/android and compiles Android APK
npm run ios:sync              # Syncs /web/ into native/ios (open in Xcode on macOS)
```
