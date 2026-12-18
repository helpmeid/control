# Control

**Version 3.8.0** — custom Windows host and browser client for attended screen sharing and PC control.

## Custom Windows host

1. Open [Control Releases](https://github.com/helpmeid/control/releases/latest) and download the Windows installer, or download/extract the **Control-Windows-Installer** artifact from a successful [build](https://github.com/helpmeid/control/actions/workflows/windows.yml). This hobby build is unsigned; do not disable Windows security to install it.
2. Install and open Control on your own PC. Keep the window running. The host is an Electron app with a bundled Windows input helper, not a shortcut to another remote desktop product.
3. On your Chromebook, open the [Control page](https://helpmeid.github.io/control/) if Pages is enabled, or download and open [loader.html](https://github.com/helpmeid/control/blob/main/loader.html).
4. Select **Allow pairing** in the Windows app. On the Chromebook, enter a device name and the five-digit Windows code. Check the complete fingerprints on both devices and confirm both.
5. Select **Done**, then **Control PC**. At the PC, select **Approve control**, approve the combined screen and input consent dialog. On the Chromebook, input is enabled when the video arrives; click the screen to focus. Use **Fullscreen** to enlarge the stream. Hold F and press 1–9, 0, minus or equals for F1–F12 respectively. The live round-trip latency is a network/data-channel measurement, not end-to-end input-to-screen latency. Control targets low latency at up to 60 FPS, but under 50 ms is not guaranteed. Press physical Esc to release browser input (and leave fullscreen if the browser reserves Esc). Use the on-screen **Esc** and **Windows** buttons to send those keys to the PC. Turn **F shortcuts** off for games that need the F key held normally. The live desktop is drawn onto a canvas from the incoming WebRTC stream; there is no visible video player, seek bar or pause button. Clicking the desktop sends input instead of toggling playback. Control prioritizes responsiveness: up to 720p at 60 FPS, a 2.5 Mbps video bitrate ceiling, a minimal jitter-buffer preference where supported, frame callbacks with a display-refresh fallback, and latest-position mouse updates at up to 100 Hz. Image detail may be lower and unstable networks may show dropped frames. Canvas rendering can add overhead on low-powered devices.
6. The Windows owner can stop at any time using **Stop control** or **Ctrl+Shift+F12**. Remote input also expires after 30 minutes. Closing Control stops access.

**Temporary network interruptions:** Control retries signaling with increasing delays and checks connectivity when the client wakes or returns online. A still-live WebRTC session can recover without a new approval; keyboard/mouse input is released during interruption and must be enabled again when the stream returns. If the Chromebook refreshes, the same authenticated device can resume the existing approved control session within 20 seconds. The PC pauses input while disconnected, releases held keys/buttons, and keeps the original 30-minute approval lease. Explicitly ending control, selecting Stop on the PC, or expiration requires a new locally approved session. The Chromebook cannot maintain a live network connection while powered off or asleep.

**Limits:** This is attended control for your own PC, not unattended access. The Windows app can capture a display selected locally at session approval; end the session and reconnect to select another. Remote pointer coordinates are mapped to the selected monitor's Windows pixel bounds, and display changes stop the active session. It does not capture audio or operate elevated/UAC screens. Keyboard mapping is primarily US layout. The helper uses standard Windows synthetic input; games and protected applications can reject it, and **Game mouse** activates browser pointer lock and sends relative mouse movement; press Esc to exit and click Game mouse again after refresh. Relative mouse-look works only in games that accept standard synthetic input; raw input is not guaranteed. Browser-reserved shortcuts and some special keys remain unavailable. Windows x64 is the initial build target. No stealth service or network-policy bypass is included; the optional Startup shortcut is user-consented. A managed Chromebook or restricted network may prevent the connection; use only networks and devices where access is allowed.

## Windows trusted-device records

Local approval is still required for every control session. The Windows main process generates a fresh one-use challenge and separately checks the peer's signed control transcript before permitting the native capture approval. A replayed, expired, malformed or mismatched proof is rejected. The initial local consent dialog can remember that specific verified public key in an account-encrypted Windows trust file. Remembered devices are labelled in the Windows app; removing one revokes its stored record. **Control → Revoke all remembered devices** clears these records.

These records are groundwork for future authorization; they do not permit unattended capture or skip local consent. The renderer still supplies the WebRTC channel fingerprints and the media session remains separate, so the protocol requires independent security review before any unattended mode is enabled. Restarting the PC retains remembered identities if the Windows account encryption remains available.

## Windows updates

The installed app checks GitHub Releases on launch and every six hours. You can also choose **Control → Check for updates**. It offers newer stable versions only. After your approval it downloads the exact installer from this repository and verifies its size and GitHub-provided SHA-256 digest. A valid verified download is reused from Downloads rather than downloaded again; cached files are re-verified before use. **Update & restart** is available only when Windows validates Authenticode signatures on both the running app and downloaded installer and the full certificate SHA-256 matches. The installer is pinned to the current installation directory. Before it runs, a separate updater backs up the existing installation; it verifies the installed version and publisher afterward and restores the previous files if installation or verification fails. Control's user-data directory (including preferences, pairings and account-encrypted trust records) is outside the installation and remains in place. If either file is unsigned, the certificate changed or verification fails, direct installation stays disabled; the file can only be revealed for manual review. A checksum alone is not a publisher signature. Never bypass Windows protection.

On packaged Windows installs, **Control → Launch Control when I sign in** optionally creates or removes a standard shortcut in the current user's Startup folder. Control asks for permission before creating it; startup does not bypass local approval for control sessions.

For signed builds, configure GitHub Actions repository secrets WIN_CSC_LINK (supported certificate material or certificate path as accepted by electron-builder) and WIN_CSC_KEY_PASSWORD. Keep keys private; do not commit them. A trusted Windows code-signing certificate or suitable signing service is required. If using a hardware-backed signing service, configure electron-builder for that provider instead. Install the first signed release manually to establish the trust anchor. Certificate rotation also requires a manually verified installation. Existing device pairings use the same local app data as 3.0.0.

Builds on main publish a release when the version in package.json is bumped; already published versions are not overwritten. The browser loader checks for updates independently. The Windows host resolves app, helper and updater resources relative to the application, not the current working directory.

## Browser screen sharing

Browsers can still pair and use **View screen**. Both devices check fingerprints and the sharing browser chooses what to share. A browser cannot act as a Windows control host.

Five-digit codes locate peers and are not passwords. Saved device keys are pinned; remote control additionally signs both data-channel DTLS fingerprints in the fresh challenge transcript. Browser/local app data retains device identities. Remove saved devices to revoke them locally. The default PeerJS service provides signaling and does not provide a guaranteed TURN relay. The separate media connection still relies on the signaling service; this project has not had a security audit and must not be used for sensitive systems. Pair only devices you recognize, and do not leave an approved session unattended.

## Development

Node 22+, Windows x64 and .NET 8 SDK:
```sh
npm install
npm test
dotnet publish windows/ControlInput.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -o windows/publish
npm start
npm run dist
```

The tests exercise the actual browser protocol using WebCrypto and mocks, plus input validation, update verification/caching, and Startup shortcut handling. They do not test real network streaming, the Windows desktop, or the installer/rollback process. The GitHub Actions Windows workflow runs tests, publishes the .NET helper and builds the unsigned installer. Test real hardware with a local owner present before relying on it.
