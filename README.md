# Control

Version **2.0.0** — browser-based screen sharing and a shortcut for trusted remote desktop access to your own Windows PC.

## Browser screen sharing

1. Open Control on both devices. Use the [hosted page](https://helpmeid.github.io/control/) if GitHub Pages is enabled, or download and open [loader.html](https://github.com/helpmeid/control/blob/main/loader.html) in a supported browser. The loader checks GitHub for updates when opened. Network and browser restrictions still apply.
2. On the receiving device, select **Allow pairing**. This opens a two-minute pairing window.
3. On the other device, enter a name and the receiving device's five-digit code, then select **Pair device**.
4. In both windows, compare the other device's complete fingerprint to the fingerprint on that device. Confirm only if they match. Both devices must confirm before pairing is complete.
5. Select **Done**, then **View screen** next to a saved device. The sharing device must select **Share screen** and choose a screen, window or tab. Stop at any time.

The five digits are a locator, not a password. Device identity is verified using pinned ECDSA public keys; each session uses fresh challenges. Pairing is closed by default. Remove a saved device to revoke it locally. Old v1 contacts must be paired again with the new five-digit codes. If a code is occupied, Control chooses a new code; re-pair affected contacts. Browser storage must remain available to retain the same identity.

Browser screen sharing is view-only. It cannot silently capture a screen or send keyboard and mouse input. It requires both browsers to be open and a network that permits the signaling and WebRTC connection. Some networks or NAT combinations may prevent connections; no dedicated relay service is configured.

## Windows remote control

For unattended access **to your own PC**, use the established Chrome Remote Desktop Windows host rather than a custom background service. This is separate from Control's peer-to-peer browser feature.

1. On your Windows PC, open [Chrome Remote Desktop](https://remotedesktop.google.com/access), or download [Control-Windows.url](https://github.com/helpmeid/control/blob/main/Control-Windows.url) using GitHub's download button and open the shortcut. This shortcut opens the official setup page; it is not an installer or a native Control host.
2. Under **Set up remote access**, download and install the official host. Sign in with your own Google account, name the PC and set a strong private PIN.
3. Keep the PC powered on, connected and configured to permit remote access. On your Chromebook or another authorized device, open the same remote-access page, sign into the same account, choose your PC and follow the PIN prompts.
4. To disable remote access, remove the PC from the remote-access page or uninstall the official host. Secure your Google account with two-step verification.

The Chromebook must be allowed to use Chrome Remote Desktop. The loader does not circumvent managed network or device restrictions. See [Google's setup guide](https://support.google.com/chrome/answer/1649523).

## Development

Serve the files from a secure context (HTTPS or local development localhost). The vendored PeerJS dependency is included in the repository. Control uses the default PeerJS signaling service. The loader downloads the current index and verifies the pinned PeerJS dependency before rendering it.

Run the local protocol regression tests with `node tests/pairing.cjs` (Node 20+). They use actual WebCrypto with mocked DOM, signaling and media; they do not test a real remote desktop or live network.

This is an unaudited hobby project. Five-digit codes are not authentication secrets. Do not use the browser sharing feature for sensitive or production systems.
