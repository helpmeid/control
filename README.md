# Control

**Version 3.1.0** — custom Windows host and browser client for attended screen sharing and PC control.

## Custom Windows host

1. Open [Control Releases](https://github.com/helpmeid/control/releases/latest) and download the Windows installer, or download/extract the **Control-Windows-Installer** artifact from a successful [build](https://github.com/helpmeid/control/actions/workflows/windows.yml). This hobby build is unsigned; do not disable Windows security to install it.
2. Install and open Control on your own PC. Keep the window running. The host is an Electron app with a bundled Windows input helper, not a shortcut to another remote desktop product.
3. On your Chromebook, open the [Control page](https://helpmeid.github.io/control/) if Pages is enabled, or download and open [loader.html](https://github.com/helpmeid/control/blob/main/loader.html).
4. Select **Allow pairing** in the Windows app. On the Chromebook, enter a device name and the five-digit Windows code. Check the complete fingerprints on both devices and confirm both.
5. Select **Done**, then **Control PC**. At the PC, select **Approve control**, approve screen sharing in the native dialog, and then approve the separate keyboard/mouse prompt. On the Chromebook, select **Enable keyboard and mouse** and focus the screen. Press Esc to release browser input.
6. The Windows owner can stop at any time using **Stop control** or **Ctrl+Shift+F12**. Remote input also expires after 30 minutes. Closing Control stops access.

**Limits:** This is attended control for your own PC, not unattended access. The Windows app captures only the primary display; it does not capture audio or operate elevated/UAC screens. Keyboard mapping is primarily US layout; browser-reserved shortcuts and some special keys are unavailable. Windows x64 is the initial build target. No stealth service, startup persistence or network-policy bypass is included. A managed Chromebook or restricted network may prevent the connection; use only networks and devices where access is allowed.

## Windows updates

Starting with 3.1.0, the installed app checks GitHub Releases on launch and every six hours. You can also choose **Control → Check for updates**. It offers newer stable versions only. After your approval it downloads the exact installer from this repository and verifies its size and GitHub-provided SHA-256 digest. It reveals the downloaded file in Explorer; close Control, review and run the installer yourself. No downloaded executable is launched automatically. A checksum is not a code-signing certificate; these installers remain unsigned. Never bypass Windows protection. Existing device pairings use the same local app data as 3.0.0.

Builds on main publish a release when the version in package.json is bumped; already published versions are not overwritten. The browser loader checks for updates independently.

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

The tests exercise the actual browser protocol using WebCrypto and mocks, plus input validation. They do not test real network streaming, the Windows desktop, or the installer. The GitHub Actions Windows workflow runs tests, publishes the .NET helper and builds the unsigned installer. Test real hardware with a local owner present before relying on it.
