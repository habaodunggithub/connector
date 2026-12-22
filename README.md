<p align="center">
  <img src=".github/readme/logo.png" alt="Connector logo" width="144" height="144">
</p>

<h1 align="center">Connector</h1>

<p align="center">
  <b>Your tmux sessions, in your pocket.</b><br>
  Open, read and control the terminals of your Linux computer from an Android phone.
</p>

<p align="center">
  <img alt="Android 9 or newer" src="https://img.shields.io/badge/phone-Android%209%2B-2f6f86">
  <img alt="Linux with tmux" src="https://img.shields.io/badge/computer-Linux%20%C2%B7%20tmux-26496f">
  <img alt="Connects over SSH through Tailscale" src="https://img.shields.io/badge/connects%20over-SSH%20%C2%B7%20Tailscale-7f78d2">
  <a href="LICENSE"><img alt="License: PolyForm Noncommercial 1.0.0" src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-a5789b"></a>
  <a href="https://github.com/habaodunggithub/connector/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/habaodunggithub/connector?style=flat&label=stars&color=2f6f86"></a>
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#install"><b>Install</b></a> ·
  <a href="#how-to-use-it">How to use it</a> ·
  <a href="#security">Security</a> ·
  <a href="#support">Support</a> ·
  <a href="#license">License</a>
</p>

<p align="center">
  <img src=".github/readme/home-light.webp" alt="Sessions in the light theme: the computer's load, memory, disk and battery, then one coloured card per tmux session" width="270">
  &nbsp;
  <img src=".github/readme/terminal-dark.webp" alt="A session open in the terminal, scrolled back through coloured output" width="270">
  &nbsp;
  <img src=".github/readme/home-dark.webp" alt="Sessions in the dark theme" width="270">
</p>

Start something on the computer, walk away, and pick it up on the phone. Connector shows the same tmux sessions you use at the desk, so nothing stops when you close the app or lose the network.

The interface is in Vietnamese.

## Features

| Feature                    | What it does                                                                                              |
| -------------------------- | --------------------------------------------------------------------------------------------------------- |
| 🗂️ **Sessions**            | Every tmux session is a card. Open, preview, rename or end it, or start a new one in any folder.          |
| ⌨️ **A real terminal**     | Full colour, a row of keys the phone lacks (Esc, Tab, Ctrl, arrows, …), paste, and pinch to resize text.  |
| 📜 **Smooth history**      | Swipe to read up to 3,000 earlier lines. The phone scrolls its own copy, so a slow network does not matter. |
| 🪟 **Windows and panes**   | Swipe sideways between windows. Split, choose and zoom panes.                                             |
| 📁 **Folders**             | Browse the computer, pin folders, look inside text files, and open a terminal right where you are.        |
| 📊 **Computer at a glance** | CPU load, memory, disk and battery on the first screen.                                                   |
| 🔑 **No password**         | The login key is made inside the phone's Android Keystore and is never exported.                          |
| 🌗 **Light and dark**      | Follows the phone, or stays the way you choose.                                                           |

## Screenshots

<p align="center">
  <img src=".github/readme/folders-light.webp" alt="Browsing a folder on the computer" width="250">
  &nbsp;
  <img src=".github/readme/open-light.webp" alt="Opening a terminal in a folder: an existing session, a new one, or a new window" width="250">
  &nbsp;
  <img src=".github/readme/tools-dark.webp" alt="Terminal tools: copy, split, new window and text size" width="250">
</p>
<p align="center"><b>Folders</b> · <b>Open a terminal here</b> · <b>Terminal tools</b></p>

All screenshots use invented data.

## Install

There is no APK to download: each build belongs to **one computer**. Its address, user name and SSH host key are built into the app, which is how the phone knows it is talking to the right machine. You build the app on the computer you want to reach. For the same reason, do not share your APK.

### What you need

| Where               | What                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🐧 **The computer** | Linux with tmux, Python 3.10 or newer, [Tailscale](https://tailscale.com/), and an OpenSSH server on port 22 with an ECDSA host key                     |
| 🔨 **To build**     | JDK 17, Node.js 22 with npm, OpenSSL, `adb`, and the Android SDK 35 with Build Tools 35.0.0 (set `ANDROID_HOME`)                                         |
| 📱 **The phone**    | Android 9 or newer, Tailscale on the same network as the computer, and a USB cable with USB debugging turned on for the installation                     |

`tmux`, `tailscale` and `python3` are expected in `/usr/bin`. Connector was tried on a Redmi A5 with Android 15 and on CachyOS with tmux 3.8; other phones and distributions should work but have not been tested.

### Steps

Run these on the computer, signed in as the user whose sessions you want to reach.

1. Get the code, install the small helper that answers the phone, then build and install the app:

   ```sh
   git clone https://github.com/habaodunggithub/connector.git
   cd connector
   ./tools/install-host.sh   # copies the helper to ~/.local/lib/connector
   ./tools/build.sh          # makes and signs Connector.apk
   ./tools/install.sh        # installs it over USB and opens it
   ```

2. Turn on Tailscale on the phone and find the phone's address with `tailscale status`.
3. With the phone still connected by USB, allow its key to log in:

   ```sh
   python3 tools/pair.py 100.x.y.z   # the phone's Tailscale address
   ```

4. In the app, tap **Kết nối lại** (Reconnect). You can now unplug the cable.

<details>
<summary><b>Update</b></summary>

```sh
git pull
./tools/install-host.sh
./tools/build.sh
./tools/install.sh
```

Update the helper and the app together. The phone keeps its key and settings. The first build creates a signing key in `~/.local/share/connector`; keep that folder, because Android only accepts updates signed with the same key.

</details>

<details>
<summary><b>If it does not connect</b></summary>

- **The phone cannot reach the computer:** check that Tailscale is on at both ends and that the SSH server is running (`systemctl status sshd`, or `ssh` on Debian and Ubuntu).
- **The key is refused:** the phone's Tailscale address must be the one you paired. If it changed, or you cleared the app's data or reinstalled it, remove the old `connector-android` line from `~/.ssh/authorized_keys` and pair again.
- **The host key does not match:** the computer's address or SSH key changed since the build. Make sure it really is your computer, then build again.
- **The build cannot find `ssh_host_ecdsa_key.pub`:** run `sudo ssh-keygen -A` to create the missing host keys.

</details>

<details>
<summary><b>Uninstall</b></summary>

1. Uninstall the app from the phone.
2. On the computer, remove the line ending in `connector-android` from `~/.ssh/authorized_keys`.
3. Delete `~/.local/lib/connector`, and `~/.local/share/connector` if you will not build the app again.

</details>

## How to use it

The bar at the bottom holds two places, **Phiên** (Sessions) and **Thư mục** (Folders). The large button between them always opens a terminal: the session you used last, or the folder you are in.

| To                             | Do this                                                                          |
| ------------------------------ | -------------------------------------------------------------------------------- |
| Go back to what you were doing | Tap the middle button, or a session card                                         |
| Start something new            | Tap **+** and choose where to start                                              |
| Preview, rename or end a session | Hold its card, or tap **…**                                                    |
| Type                           | Tap the terminal. Hold an arrow key to repeat it                                 |
| Read earlier output            | Swipe down. Tap **Mới nhất** (Latest) or start typing to return                  |
| Copy                           | Hold a word in the history, or **… → Sao chép** for the text of the whole pane   |
| Change window                  | Swipe sideways, or tap its name at the top                                       |
| Change the text size           | Pinch                                                                            |
| Open a terminal in a folder    | Hold the folder                                                                  |
| Refresh                        | Pull the page down                                                               |
| Leave, and keep it running     | Tap the arrow at the top left, or use Android's Back                             |

Ending a session stops every program in it. Leaving or disconnecting never does.

tmux keeps 2,000 lines of history per pane by default. To use all the app can show, add this to `~/.tmux.conf`; it applies to new panes:

```tmux
set -g history-limit 3000
```

## Security

**Anyone who can open Connector on your unlocked phone can run commands as your Linux user.** Keep a screen lock on the phone.

- **Encrypted, with nothing new to reach.** The app connects only to your computer, over SSH through your Tailscale network. The helper is no background service and opens no port: SSH starts it for each request.
- **The key stays in the phone.** Only its public half leaves, over USB, when you pair.
- **The key is limited.** It works only from the phone's Tailscale address and can only start the Connector helper, without port forwarding. The helper does open terminals, so treat the key as full access to your account.
- **The computer is checked.** The app refuses to connect if the host key differs from the one it was built with.
- **Your files are safe from the browser.** The Folders page can list, read and create folders. It cannot change, move or delete anything; commands you type in a terminal can.

<details>
<summary><b>If you lose the phone</b></summary>

1. Remove the phone from your Tailscale network.
2. Delete its `connector-android` line from `~/.ssh/authorized_keys`. This stops new logins.
3. End SSH connections that are still open, for example by restarting the computer.

</details>

## How it works

```text
Android app  ──  SSH over Tailscale  ──  sshd  ──  connector.py  ──  tmux
```

The app is a page in a WebView with [xterm.js](https://xtermjs.org/) as its terminal, and a little Java for SSH and the key. On the computer, `connector.py` is one Python file without dependencies. SSH starts it with one request; it asks tmux and answers in JSON, or attaches the terminal to a session.

## Development

<details>
<summary>For developers</summary>

| Folder  | Holds                                                       |
| ------- | ----------------------------------------------------------- |
| `app/`  | The Android app: WebView, SSH, Android Keystore             |
| `ui/`   | The interface: plain JavaScript and CSS, bundled by esbuild |
| `host/` | The helper that runs on the computer                        |
| `tools/` | Build, install and pair                                    |
| `tests/` | Tests, and invented data for the preview                   |
| `ref/`  | Artwork: the logo and icon                             |

```sh
npm ci
npm run preview                        # the interface with invented data, at http://127.0.0.1:4173
python3 -m unittest discover -s tests  # the helper, on a separate tmux server
./tests/phone/build.sh                 # the interface on a phone, as a separate app without internet access
```

The launcher icon (`app/src/main/res/mipmap-*`) and the logo (`ui/logo.webp`) are images rendered from `ref/HBA-aura.svg`; the icon leaves out its soft glow. Render them again after changing it.

</details>

## Support

Connector is free, and one person makes it in their spare time. If it is useful to you, here are two ways to say thanks:

- ⭐ **Star this repository** with the **Star** button at the top of this page. It helps other people find Connector, and tells me it is worth carrying on.
- ☕ **Buy me a coffee** by scanning the VietQR code below with any Vietnamese banking app. Any amount is welcome.

<p align="center">
  <img src=".github/readme/support-qr.svg" alt="VietQR code for a bank transfer to the Vietcombank account below" width="220" height="220">
</p>

<div align="center">

| Bank        | Account      | Name             |
| ----------- | ------------ | ---------------- |
| Vietcombank | `1024342186` | HA VAN THIEN BAO |

</div>

## License

Connector is free for any **noncommercial** use under the **[PolyForm Noncommercial License 1.0.0](LICENSE)**.

| ✅ Allowed                                                              | ❌ Not allowed without written permission         |
| ----------------------------------------------------------------------- | ------------------------------------------------- |
| Personal use, hobby projects and study                                  | Selling Connector or a changed version of it      |
| Use by schools, charities, public research and public bodies            | Building it into a paid product or service        |
| Sharing Connector or a changed version, with the license and its notice | Any other use for a commercial purpose            |

To ask about commercial use, open an issue. This summary is for convenience only; the [LICENSE](LICENSE) file is what applies. Because it restricts commercial use, Connector is source-available rather than open source.

### Third-party software

Connector includes software by others, each under its own license. Every APK carries their license texts, in `assets/licenses.txt` and `META-INF`.

| Software                                                                                                                  | Used for      | License      |
| ------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------ |
| [xterm.js](https://xtermjs.org/)                                                                                          | The terminal  | MIT          |
| [JSch](https://github.com/mwiede/jsch)                                                                                    | SSH           | BSD-3-Clause |
| [Lucide](https://lucide.dev/)                                                                                             | Icons         | ISC          |
| [Lexend](https://fonts.google.com/specimen/Lexend) and [Doto](https://fonts.google.com/specimen/Doto)                     | The typefaces | OFL-1.1      |

---

<p align="center"><sub>© 2026 Ha Van Thien Bao · <a href="LICENSE">PolyForm Noncommercial 1.0.0</a></sub></p>
