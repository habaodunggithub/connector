<p align="center">
  <img src=".github/readme/logo.png" alt="Connector logo" width="144" height="144">
</p>

<h1 align="center">Connector</h1>

<p align="center">
  <b>Your tmux sessions, in your pocket and on your desk.</b><br>
  Open, read and control the terminals and files of your computers, from an Android phone or a Linux desktop.
</p>

<p align="center">
  <a href="https://github.com/habaodunggithub/connector/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/habaodunggithub/connector?label=download&color=2f6f86"></a>
  <img alt="Apps for Android 9 or newer and Linux" src="https://img.shields.io/badge/apps-Android%209%2B%20%C2%B7%20Linux-2f6f86">
  <img alt="Reaches Linux, Termux and, as a preview, Windows" src="https://img.shields.io/badge/reaches-Linux%20%C2%B7%20Termux%20%C2%B7%20Windows%20(preview)-26496f">
  <img alt="Connects over SSH through Tailscale" src="https://img.shields.io/badge/connects%20over-SSH%20%C2%B7%20Tailscale-7f78d2">
  <a href="LICENSE"><img alt="License: PolyForm Noncommercial 1.0.0" src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-a5789b"></a>
  <a href="https://github.com/habaodunggithub/connector/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/habaodunggithub/connector?style=flat&label=stars&color=2f6f86"></a>
</p>

<p align="center">
  <a href="#install"><b>Install</b></a> ·
  <a href="#features">Features</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#how-to-use-it">How to use it</a> ·
  <a href="#security">Security</a> ·
  <a href="#support">Support</a> ·
  <a href="#license">License</a>
</p>

<p align="center">
  <img src=".github/readme/desktop-home-light.webp" alt="Connector on the desktop: the load of a computer, its tmux sessions, a folder, its programs, localhost ports and database" width="900">
</p>

Start something at your desk, walk away, and carry on from the phone. Connector shows the same tmux sessions you use on the computer, so nothing stops when you close the app. If the network drops, the terminal waits and connects again by itself. It works with whatever runs in them: a shell, an editor, a build, a coding agent.

To set it up, install the app, run one command on the computer and scan the code it shows. The Android app is in English and Vietnamese, Desktop in English.

## Features

| Feature                    | What it does                                                                                                                                        |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🗂️ **Sessions**            | Every tmux session is a card, in the order you made them. Open, rename or end it, or start a new one in any folder.                                 |
| 🔔 **Who needs you**        | A card says when a program rang the bell and waits for you, and when one failed.                                                                    |
| ⌨️ **A real terminal**     | Full colour, the keys a phone lacks (Esc, Tab, Ctrl, arrows, …), copy and paste, and pinch to resize the text.                                      |
| 📜 **Smooth scrolling**     | Read up to 3,000 earlier lines from a copy on the phone, so a slow network does not matter. Programs that scroll themselves follow your finger too. |
| 🪟 **Windows and panes**    | Swipe between windows, open and close them. Split, choose, zoom, close panes.                                                                       |
| 🔁 **Back by itself**       | After a lost network the same session returns, with its screen, as soon as the computer can be reached.                                             |
| 🔗 **Links**                | Tap a web address in the terminal to open it, also one on `localhost`, or a file name to see the file.                                              |
| 📁 **Folders**              | Browse the computer, pin folders, and open a terminal right where you are.                                                                          |
| 📄 **Read files**           | Markdown with Mermaid diagrams, tables, PDF, Word, pictures, sound and video open in the app. Two fingers make them larger. |
| ✏️ **Change files**        | Edit texts, tables and Word documents, rename and move. What you delete goes to the trash, with an Undo. |
| 🖼️ **Files both ways**     | Send photos and files to a session, also from Android's Share menu. Save files from the computer on the phone.                                      |
| 🌐 **Localhost ports**      | Open the site you are developing at its usual `localhost` address. Start a web server in any folder, or stop one.                                   |
| 📊 **Computer at a glance** | CPU load, memory, disk and battery on the first screen. Tap them for every thread, graphics card, memory slot, disk and fan, and for the programs.  |
| 🏠 **From the home screen** | A widget with your sessions, the menu of the app's icon, and icons for single sessions.                                                             |
| 🖥️ **On the desktop too**    | Connector Desktop for Linux: sessions in tabs, the folder of a terminal beside it as a tree, and files open above it. |
| 🗺️ **My network**          | Every machine on one page. Copy files of any size between two of them; a copy goes on after a lost network. |
| 🐘 **PostgreSQL**          | Start the database of a home server, open a local tunnel to it, make backups and download them. |
| 📷 **Pair by scanning**     | One code, valid once and for five minutes. No password, no cable, no address to type.                                                               |
| 🔒 **App lock**             | Asks for your fingerprint or screen lock before it shows a terminal.                                                                                |
| ⏻ **Off when you want**    | `connector off` stops SSH on the computer, and it stays off until you turn it on again.                                                             |
| 🌗 **Light, dark, ASCII**   | Choose one, or let it follow the phone. ASCII is an old dark screen: bitmap letters, worn glowing lines, X-ray prints.                              |

## Screenshots

<table>
  <tr>
    <td width="50%"><img src=".github/readme/desktop-terminal-dark.webp" alt="A terminal in the dark theme, with its folder as a tree on the left and a Markdown file with a diagram open above it"></td>
    <td width="50%"><img src=".github/readme/desktop-network-light.webp" alt="My network: a map of the machines, what each has free, a folder, and a file on its way from one to another"></td>
  </tr>
  <tr>
    <td align="center"><b>Terminal</b>: its folder and files beside it</td>
    <td align="center"><b>My network</b>: copy between machines</td>
  </tr>
  <tr>
    <td><img src=".github/readme/desktop-home-dark.webp" alt="The first page of Desktop in the dark theme"></td>
    <td><img src=".github/readme/desktop-terminal-light.webp" alt="The terminal in the light theme"></td>
  </tr>
  <tr>
    <td align="center"><b>Dark</b></td>
    <td align="center"><b>Light</b></td>
  </tr>
</table>

<p align="center">
  <img src=".github/readme/phone-home-light.webp" alt="Sessions on the phone: the computer's load, memory, disk and battery, then one coloured card per tmux session, one of them waiting for an answer" width="250">
  &nbsp;
  <img src=".github/readme/phone-terminal-dark.webp" alt="A session open in the terminal, with the row of keys a phone lacks" width="250">
  &nbsp;
  <img src=".github/readme/phone-network-light.webp" alt="My network on the phone: a map of the machines and the facts of one of them" width="250">
</p>
<p align="center"><b>Sessions</b> · <b>Terminal</b> · <b>My network</b></p>

<details>
<summary><b>More of the phone</b></summary>
<br>

<p align="center">
  <img src=".github/readme/phone-home-dark.webp" alt="Sessions in the dark theme" width="250">
  &nbsp;
  <img src=".github/readme/phone-folders-light.webp" alt="Browsing a folder on the computer" width="250">
  &nbsp;
  <img src=".github/readme/phone-open-light.webp" alt="Opening a terminal in a folder: an existing session, a new one, or a new window" width="250">
</p>
<p align="center"><b>Dark</b> · <b>Folders</b> · <b>Open a terminal here</b></p>

<p align="center">
  <img src=".github/readme/phone-file-light.webp" alt="A Markdown file with a table and a diagram" width="250">
  &nbsp;
  <img src=".github/readme/phone-edit-light.webp" alt="The same file being edited, with a button to save it" width="250">
  &nbsp;
  <img src=".github/readme/phone-table-light.webp" alt="A CSV file as a table whose cells can be changed" width="250">
</p>
<p align="center"><b>A file</b> · <b>Editing</b> · <b>A table</b></p>

<p align="center">
  <img src=".github/readme/phone-computer-light.webp" alt="The computer: the load of each processor thread, the graphics card, memory with its slots, and disks" width="250">
  &nbsp;
  <img src=".github/readme/phone-ports-light.webp" alt="Localhost ports: web servers that run on the computer, each with a button to stop it, and a row to create one" width="250">
  &nbsp;
  <img src=".github/readme/phone-copy-light.webp" alt="A file on its way to the phone from another machine" width="250">
</p>
<p align="center"><b>The computer</b> · <b>Localhost ports</b> · <b>Copying</b></p>

<p align="center">
  <img src=".github/readme/phone-link-dark.webp" alt="A localhost address tapped in the terminal, with its address shown before it opens" width="250">
  &nbsp;
  <img src=".github/readme/phone-tools-dark.webp" alt="Terminal tools: copy, split, open a window, send files, localhost ports and text size" width="250">
  &nbsp;
  <img src=".github/readme/phone-widget-dark.webp" alt="The widget on a phone's home screen, with four sessions in the colours of their cards" width="250">
</p>
<p align="center"><b>A link in the terminal</b> · <b>Terminal tools</b> · <b>Widget</b></p>

<p align="center">
  <img src=".github/readme/phone-welcome-light.webp" alt="First start: turn on Tailscale, run connector pair on the computer, scan the code" width="250">
  &nbsp;
  <img src=".github/readme/phone-settings-light.webp" alt="Settings: the connection, appearance, language and app lock" width="250">
</p>
<p align="center"><b>First start</b> · <b>Settings</b></p>

</details>

All screenshots use invented data.

## Install

Connector has two sides: a small helper on each computer you want to reach, and the app you reach it with. Get the files from the **[latest release](https://github.com/habaodunggithub/connector/releases/latest)** under **Assets**.

| For                               | Requires                                                                          | File                                  |
| --------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------- |
| 📱 **App, Android**               | Android 9 or newer                                                                | `Connector-<version>-android.apk`     |
| 🐧 **App, Linux**                 | Ubuntu, Debian or Linux Mint, 64-bit (amd64)                                      | `Connector-<version>-amd64.deb`       |
| 🐧 **App, Linux**                 | Any other 64-bit (x86_64) distribution                                            | `Connector-<version>-x86_64.AppImage` |
| 🖥️ **Computer to reach, Linux**   | systemd, tmux 3.2 or newer, Python 3.10 or newer, an OpenSSH server               | `connector-linux.tar.gz`              |
| 🪟 **Computer to reach, Windows** | Windows 11, 64-bit. A [pre-release](https://github.com/habaodunggithub/connector/releases/tag/v3.7.0-windows.1) | `connector-windows.zip`               |

Every device also needs [Tailscale](https://tailscale.com/download), signed in to the same account. It is the only way Connector connects: it gives the devices private addresses that work at home and away, without opening a port on your router. It is free for personal use.

Connector was tried on a Redmi A5 with Android 15 and on CachyOS with tmux 3.8. Other phones and distributions should work but have not been tested.

### 1. On the computer you want to reach

Sign in as the user whose terminals you want to reach, then run:

```sh
curl -fsSL https://github.com/habaodunggithub/connector/releases/latest/download/connector-linux.tar.gz | tar xz
./connector-linux/install.sh
```

This copies three small programs into your home folder and shows whether SSH and Tailscale are on. It needs no root and starts nothing. If one of them is off, run `connector on`.

<details>
<summary><b>On Windows (preview)</b></summary>

The Windows side is new and still a [pre-release](https://github.com/habaodunggithub/connector/releases/tag/v3.7.0-windows.1). It was tried on Windows 11 in a virtual machine, so graphics cards, batteries and Wi-Fi there have not been tested, nor has Windows 10. Open Terminal as yourself, not as administrator, and run:

```powershell
curl.exe -fsSLO https://github.com/habaodunggithub/connector/releases/download/v3.7.0-windows.1/connector-windows.zip
tar.exe -xf connector-windows.zip
.\connector-windows\install.cmd
```

The installer brings Python and [psmux](https://github.com/psmux/psmux), which speaks the language of tmux. Everything goes into `%LOCALAPPDATA%\Connector`, for your account only. If the SSH server of Windows is off, Windows asks once for permission to install and start it; that can take a few minutes. A rule in the firewall, named Connector, lets phones in through Tailscale only. Open a new Terminal afterwards, so that it finds `connector`.

> [!TIP]
> If your Windows account is an administrator, so is a paired phone: it can change everything on the computer, without being asked. With a standard account it can change only what belongs to that account.

</details>

<details>
<summary><b>On an old phone with Termux, as a home server</b></summary>

Run these commands in Termux. Use the IPv4 address displayed in the Tailscale app
in place of `100.x.y.z`.

```sh
pkg install openssh python tmux postgresql curl tar
curl -fsSL https://github.com/habaodunggithub/connector/releases/latest/download/connector-linux.tar.gz | tar xz
bash connector-linux/install.sh
~/.local/bin/connector on --ip 100.x.y.z
~/.local/bin/connector pair
~/.local/bin/connector-db setup
~/.local/bin/connector-db password
```

On Termux, the Connector SSH listener binds to the supplied Tailscale address on
port 8022 and accepts public keys. PostgreSQL keeps data under the Connector
data directory and listens on loopback. Choose the Home Server in Connector,
then open **Database** on Desktop or **Settings → Database** on Android. If
PostgreSQL is stopped, choose **Start PostgreSQL**. Choose **Open local tunnel**
and use the displayed address, port, database and user in a SQL client on the
same device while Connector is running. **Create backup** saves a PostgreSQL dump
on the server. Desktop offers to download a copy. The **Backups** list on Desktop
and Android shows earlier dumps for download, including while PostgreSQL is
stopped. On Android 10 and later, tap a backup to copy it into
`Downloads/Connector`. Backups over 200 MB are kept on the server.

After an Android restart, open Termux and run `~/.local/bin/connector on` and
`~/.local/bin/connector-db start` once Tailscale is connected. A tmux session
continues through a network disconnect while the Android host keeps running.
On Termux, `connector off` ends every SSH server of the Termux account and leaves
`~/.local/share/connector/stopped.json`. A boot script that starts `sshd` should
skip it while that file exists; `connector on`, run on the phone, removes it.

</details>

### 2. The app

<details open>
<summary><b>On Android</b></summary>

1. Open `Connector-<version>-android.apk` on your phone.
2. Allow your browser or file manager to install unknown apps when Android asks.
3. Choose **Install**. If Google Play Protect warns about an unknown app, choose to install it anyway.

</details>

<details>
<summary><b>On Linux</b></summary>

On Ubuntu, Debian or Linux Mint, install the `.deb`. Connector then appears in your applications:

```sh
sudo apt install ./Connector-*-amd64.deb
```

On any other distribution, the AppImage runs without being installed:

```sh
chmod +x Connector-*-x86_64.AppImage
./Connector-*-x86_64.AppImage
```

It needs `ssh-keygen`, which comes with OpenSSH. Slides, older documents and some films also need LibreOffice or FFmpeg.

</details>

### 3. Pair them

1. On the computer, run:

   ```sh
   connector pair
   ```

2. On the phone, tap **Scan the code** and point the camera at the terminal. If the camera cannot be used, tap the keyboard next to it and type the line under the code. In Desktop, choose **Add a machine** and paste that line.
3. Back on the computer, check the name of the device and answer **y**.

That is all, and you do it once. After a restart of the computer the phone connects by itself, because SSH and Tailscale start with the system.

If the shell does not find `connector`, use `~/.local/bin/connector`. On Windows, open a new Terminal, or use `%LOCALAPPDATA%\Connector\connector.cmd`. An administrator account pairs in a Terminal opened with **Run as administrator**.

> [!TIP]
> SSH usually listens on every network the computer joins. Connector needs only Tailscale. With `ufw` you can close the rest, unless you also use SSH from elsewhere:
>
> ```sh
> sudo ufw allow in on tailscale0 to any port 22 proto tcp
> sudo ufw status numbered   # then delete the older rules for port 22 or OpenSSH
> ```

<details>
<summary><b>Update</b></summary>

Repeat step 1 on each computer, and install the new app over the old one. Do both: a new feature needs its part on each side. Everything stays paired.

Coming from version 2? That app was built on your own computer and signed with your own key, so Android does not accept this APK on top of it. Remove the old app first, then pair again.

</details>

<details>
<summary><b>If it does not connect</b></summary>

- **Start with `connector status`** on the computer. It shows whether SSH and Tailscale are on and which phones are paired.
- **The computer cannot be reached:** Tailscale must be on at both ends. On the phone, another VPN app may have turned it off.
- **Pairing cannot reach the computer, but Tailscale is on:** a firewall may block the port that `connector pair` opens for these few minutes. With `ufw`: `sudo ufw allow in on tailscale0`. With `firewalld`: `sudo firewall-cmd --permanent --zone=trusted --add-interface=tailscale0`, then `sudo firewall-cmd --reload`.
- **The app says “Unknown request.”:** the computer still has an older version. Repeat step 1.
- **The key is refused:** the phone got a new Tailscale address, or the app's data was cleared. Pair again.
- **The host key does not match:** the computer's SSH key changed. If you know why, choose **Forget this computer** in the app's settings and pair again.
- **SSH has no ECDSA host key:** run `sudo ssh-keygen -A`.
- **Windows says that phones cannot come in yet:** run `connector on` in a Terminal opened with **Run as administrator**.
- **SSH uses another port:** pair with `connector pair --port 2222`.

</details>

<details>
<summary><b>Uninstall</b></summary>

1. On the computer, run `connector unpair` for each phone, then delete `~/.local/bin/connector`, `~/.local/lib/connector` and `~/.local/share/connector`. If you built the APK yourself, that last folder also holds your signing key.
2. Uninstall the app from the phone. For Desktop, run `sudo apt remove connector-desktop` or delete the AppImage, and delete `~/.config/Connector`, which holds its key.

On Windows, run `connector unpair` for each phone and `connector off`, end your sessions, then delete `%LOCALAPPDATA%\Connector`. That folder also holds the PostgreSQL database and its backups, if you made one: keep `postgresql\backups` if you need them.

SSH, Tailscale and your tmux sessions stay as they are.

</details>

## Turn it off and on

On the computer, Connector runs nothing in the background itself. On the phone it does so only while files are copied or other machines are let in. What waits for the phone is the computer's SSH server, and you can stop it whenever you like:

| Command               | What it does                                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| `connector off`       | Stops SSH and closes your open SSH connections. It stays off after a restart.                      |
| `connector off --all` | The same, and stops Tailscale too                                                                  |
| `connector on`        | Starts SSH and Tailscale again, now and with the computer                                          |
| `connector status`    | Shows what is on and which phones are paired                                                       |
| `connector pair`      | Adds a phone. You can pair several                                                                 |
| `connector unpair`    | Removes a phone and closes the open SSH connections                                                |

`off` and `on` ask for your password, because they change system services. `off` stops SSH for everything, not only for Connector. Your tmux sessions keep running on the computer. On Windows, run both in a Terminal opened with **Run as administrator**.

## How to use it

### On the phone

The bar at the bottom holds two places, **Sessions** and **Folders**. The large button between them always opens a terminal: the session you used last, in its colour, or the folder you are in.

**Sessions**

| To                               | Do this                                  |
| -------------------------------- | ---------------------------------------- |
| Go back to what you were doing   | Tap the middle button, or a session card |
| Start something new              | Tap **+** and choose where to start      |
| Rename or end a session          | Hold its card, or tap **…** on it        |
| See what keeps the computer busy | Tap the large card with the CPU load     |
| Refresh                          | Pull the page down                       |
| Change language, colours or lock | Tap the button at the top right          |

**In a terminal**

| To                           | Do this                                                                                  |
| ---------------------------- | ---------------------------------------------------------------------------------------- |
| Type                         | Tap the terminal. Hold an arrow key to repeat it                                         |
| Read earlier output          | Swipe down. Tap **Latest** or start typing to return                                     |
| Copy                         | Hold the terminal, or **… → Copy**, for its text. In the history, hold a word            |
| Copy from inside a program   | Copy in tmux, or with the program's own command, while the terminal is open on the phone |
| Paste                        | Tap **Paste** in the row of keys. It works between machines too                          |
| Change window                | Swipe sideways, or tap its name at the top                                               |
| Open or close a window       | Tap **+** beside the tabs, or **×** on the tab in front. The last window has no **×**    |
| Open a link or a file        | Tap it, except on the row you are typing on                                              |
| Split, zoom or choose a pane | Tap **…**                                                                                |
| Close a pane                 | **…**, then **×** beside it                                                              |
| Change the text size         | Pinch                                                                                    |
| Leave, and keep it running   | Tap the arrow at the top left, or use Android's Back                                     |

**Files and folders**

| To                                | Do this                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------ |
| Send photos or files to a session | In its terminal, **… → Send photos or files**. In another app, **Share → Connector** |
| Save a file on the phone          | In Folders, tap it, then **… → Save on the phone**                                   |
| Read or edit a file               | Tap it. **Edit** changes a text or Markdown; tap a cell of a table twice |
| Make a text, page or picture larger | Two fingers, or **+** and **−** above it |
| Rename, move or delete            | Tap the file, then **…**. For a folder, open it, then **…**                          |
| Find what was made last           | In Folders, **… → Newest first**                                                     |
| Open a terminal in a folder       | Hold the folder, or open it and tap the middle button                                |
| Keep a folder at hand             | Open it, then **… → Pin folder**. In **My network** too, for each machine            |

**Localhost ports**, below the cards or under **…** in a terminal

| To                 | Do this                                                   |
| ------------------ | --------------------------------------------------------- |
| Open a page        | Tap its port                                              |
| Start a web server | **Create a port**. In Folders, **… → Create a port here** |
| Stop one           | Tap the button beside its port                            |

**On the phone's home screen**

| To                             | Do this                                                         |
| ------------------------------ | --------------------------------------------------------------- |
| See up to four sessions        | Add the Connector widget. It shows the ones you used last       |
| Give one session its own icon  | In the app, hold its card, then **Put on the home screen**      |
| Reach a session from the icon  | Hold the icon of the app                                        |

Ending a session or closing a window or a pane stops the programs in it. Leaving or disconnecting never does.

### Connector Desktop

Desktop uses its own key and saves each machine separately. It can open several
tmux sessions in tabs. Closing a tab detaches the terminal. **Manage** on a session lets you rename it, open a new tmux window,
or end it. In **Files**, you can create folders, rename and move items, undo
moving an item to the trash, and start a tmux session in the open folder.
**Upload here** sends local files to the open folder. **Send to…** sends a file
to another paired machine with an optional destination path. Leave that field
empty to use the destination's Connector downloads folder.

A terminal has the folder it is in on its left, as a tree, and files open right
above it, not in a window of their own. `cd` in the terminal, and the tree goes
along. Click a file to look at it; its place is taken by the next one you click,
until you double-click it or change it. Each terminal tab keeps its own files.

| To                                        | Do this                                                                     |
| ----------------------------------------- | --------------------------------------------------------------------------- |
| Add a terminal in the current session     | **+** above the terminal opens a tmux window in the active pane’s folder     |
| Switch or close a terminal                | Select its inner tab, or use **×** to stop its programs after confirmation  |
| Start a separate session in this folder   | **…** above the tree → **Start a session here**                              |
| Show or put away the tree                 | The button beside **Back**, or **Ctrl+Shift+E**                             |
| Leave the folder of the terminal          | The arrow above the tree. The round button beside it brings you back        |
| Create, rename, move, upload, copy        | Right-click an item, or the empty space below the tree                      |
| Hand a file to the program in the terminal | Drag it from the tree onto the terminal. Its path is typed there           |
| Pin a folder                              | Right-click it, then **Pin folder**. Pins stay above the tree, one click away |
| Go between the file and the terminal      | **Ctrl+&#96;**                                                              |
| Save, close, or go to the next file       | **Ctrl+S**, **Ctrl+W**, **Ctrl+Page Down**                                  |
| Give a file the whole place               | The button at the right end of the file tabs                                |

A file that a program changes on the machine is read again while you look at it.
With changes of your own in it, it stays as it is, and Connector asks before one
version replaces the other.

The star at the top of **Files** pins the open folder. Pinned folders stand in a
row below it, for each machine on its own; right-click one to take the pin away.

<details>
<summary><b>Files it can open</b></summary>

Click a file in **Files** to look into it. Connector reads only what it shows, so
a film or a large table opens without downloading all of it:

| Kind                     | Formats                                                                        | Needs on this computer |
| ------------------------ | ------------------------------------------------------------------------------ | ---------------------- |
| Text                     | Any text or source file, JSON                                                  |                        |
| Markdown                 | `.md`, `.markdown`                                                             |                        |
| Tables                   | CSV, TSV, Parquet, Excel (`.xlsx`, `.xls`, `.ods`)                             |                        |
| Documents                | PDF, Word (`.docx`)                                                            |                        |
| Slides, older documents  | `.pptx`, `.ppt`, `.odp`, `.doc`, `.odt`, `.rtf`                                | LibreOffice            |
| Pictures                 | JPEG, PNG, WebP, GIF, AVIF, SVG, HEIC                                          |                        |
| Other pictures           | TIFF, JPEG XL, PSD                                                             | FFmpeg                 |
| Sound and video          | MP3, M4A, WAV, FLAC, OGG, MP4, WebM, MOV                                       |                        |
| Other sound and video    | iPhone videos in HEVC, AVI, WMV, WMA                                           | FFmpeg                 |

The arrow buttons open the next file of the folder. Right-click a file for
everything else that can be done with it.

Text, Markdown, JSON, CSV, `.xlsx` and `.docx` files can be changed right where they are
shown: write into a text or a document, or double-click a cell, and press
**Ctrl+S**. The file is replaced in one step, and only if nobody else changed it
in the meantime. Machines that were set up earlier need `install.sh` (on Windows
`install.cmd`) once more before their files can be changed; until then they are read only.

- A Markdown file opens as a laid out page. **Edit** shows its source, and
  **Preview** shows the page again, with what you changed. Links to other files
  open here, and links to the web in your browser. Pictures from the web are not
  loaded; click one to see it in the browser. A code block with the language
  `mermaid` is shown as a diagram.
- In a Word document the text can be changed, not how it looks. Headers, footers
  and notes stay as they are.
- In a spreadsheet, formats, charts and formulas stay. LibreOffice, if it is on
  this computer, works out the new results; otherwise Excel does so when it opens
  the file.

Text, Markdown and JSON get larger and smaller with **Ctrl** and the wheel, with
**Ctrl++** and **Ctrl+-**, or with the buttons above the file. **Ctrl+0** brings
back the normal size. Connector remembers the size for all text files.

Pictures zoom with the wheel, with **+** and **-**, or to a percentage that you
type. Drag to move them, double-click for full size, and press **0** to fit them
into the window.

</details>

<details>
<summary><b>Copy and paste</b></summary>

To copy text from one machine to another, open a terminal on each:

| To                                  | Do this                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------ |
| Copy                                | Drag over the text. It is copied when you let go                                     |
| Copy from a program that uses the mouse | Hold **Shift** while you drag                                                        |
| Copy earlier output                 | Open **History** and drag over the text                                              |
| Make the letters larger or smaller  | **Ctrl** and the wheel, **Ctrl++** and **Ctrl+-**, or the buttons at the top. **Ctrl+0** for the normal size |
| Paste                               | **Ctrl+Shift+V**, or **Paste** at the top. A shell waits for you to press Enter       |
| Paste into another machine at once  | Right-click the marked text and choose the terminal it goes to                       |
| Paste a picture                     | The same keys. In Claude Code and Codex, **Ctrl+V** works too                         |

A picture is saved in the `Connector` folder in Downloads on the machine of that
terminal, and its path is pasted. Claude Code shows it as `[Image #1]`.

</details>

### Databases

On a Termux home server or a Windows computer where `connector-db setup` was run, open **Database** in Desktop or **Settings → Database** on the phone. **Open local tunnel** shows an address, port, database and user for a SQL client on the same device. **Create backup** saves a dump on the server, and the list below it downloads earlier ones.

<details>
<summary><b>PostgreSQL on Windows</b></summary>

Run these in a Terminal on the Windows computer:

```bat
connector-db setup
connector-db password
```

`setup` downloads PostgreSQL 18 (344 MB, of which 130 MB stay) from EDB, the
publisher of its Windows version, and makes a database for this account alone.
A new Windows also lacks the Visual C++ runtime of Microsoft; it then asks once
for permission to install it. If another PostgreSQL already uses port 5432, stop
that one first. Everything else is as on the Home Server above. The database
does not start with Windows: choose **Start PostgreSQL** in the app, or run
`connector-db start`.

</details>

### Labels on the cards

**Waiting for you** appears when a program rings the terminal bell. Tap it to open the session. It goes away then, or when the program carries on. The labels are up to date while the app is open; it sends no notifications.

- **Programs that wait for an answer** often have a setting to ring. Claude Code, for example, rings if `~/.claude/settings.json` has `"preferredNotifChannel": "terminal_bell"`.
- **Any other command** can ring when it is done: `make; printf '\a'`.
- **Failed** and **Finished** need tmux to keep a pane after its program ends: `set -g remain-on-exit on` in `~/.tmux.conf`. They are about the program a pane was started with, not about each command you type in a shell.

To notice a bell while the session is also open on the computer, Connector adds one hook to the running tmux server, `alert-bell[77]`. It is gone when tmux stops, and your `~/.tmux.conf` stays as it is.

### On Windows

Everything above works with a Windows computer too, with these differences:

- **Terminals** are PowerShell, kept by psmux instead of tmux. `psmux attach` opens a session at the computer itself. They end when Windows restarts.
- **No labels.** psmux does not tell when a program rings the bell, nor when something last happened in a session.
- **Disks** stand at the top of **Folders**, as `C:` and so on. Deleted items go to the recycle bin.
- **Stop** in the list of programs first sends Ctrl+C to what runs in a terminal. Windows offers no such way for a program with a window, so that one can only be ended at once.
- **The computer page** has no processor temperature, fans or battery health. The clock, and the load of most graphics cards, show only for an administrator account.

### Files

- **From the phone** they go to `Connector` in the Downloads folder of the computer, up to 200 MB each. Their paths are typed into the terminal for you, without pressing Enter.
- **From the computer** they go to `Pictures/Connector` or `Download/Connector` on the phone. This needs Android 10 or newer.
- **Reading** happens in the app, and only what is shown is fetched: text, JSON, Markdown with `mermaid` diagrams, CSV, Parquet, Excel, PDF, Word (`.docx`), pictures with HEIC, sound and video. Slides, older documents and other formats that need LibreOffice or FFmpeg open only in Desktop; save them on the phone and open them with another app.
- **Editing** is for text, Markdown, JSON, CSV, `.xlsx` and `.docx`, up to 8 MB for a text. If the file changed on the computer in the meantime, the app asks before it replaces it. The computer needs the current `install.sh` or `install.cmd`; until then its files are read only. The files of a phone are always read only.
- **Deleted items** go to the trash of the computer's desktop, on the same disk. **Undo** shows for a few seconds; later, restore them from the trash there.
- **Renaming and moving** never replace something that has the same name.

### My network

Both apps have a page with every machine on it: a map, what each one has free, who may open it, one folder, and the copies on their way.

- **On the phone, the machine you choose here is the one the app shows.** Tap it, then go back: the first page has its sessions and folders. Choose this phone to see its own storage and files; a phone has no sessions.
- **Copy between any two machines.** Pick files or folders, **Copy** or **Cut**, open the folder on the other machine and **Paste**. In Desktop you can also drag them. There is no limit on the size. After a lost network a copy goes on where it stopped, and each file is checked when it has arrived. Nothing is ever replaced: a second file of the same name gets a number.
- **Open the phone from other machines.** On the phone, **Settings → Let other machines in**, turn it on and allow what it asks for. **Pair a machine** shows a code; enter it in Connector on the other machine, then allow that machine on the phone. It can then see and change the files of the phone, only through Tailscale and only with its own key. A phone has no terminals to open. Android keeps apps out of `Android/data`.
- **Take access away** with the × beside a name under **Allowed in**.
- **Back up a folder** from its menu. Each backup is a copy of its own, made when you ask for it.
- **Quota left** shows how much of your Claude, Codex and Antigravity plans is left and when each limit starts anew. It finds the tools `claude`, `codex` and `agy` on your computers and asks them every five minutes while the page is open; the two arrows at its top right ask at once. That uses nothing of your plan, and Connector never reads their logins. After an update, run `install.sh` or `install.cmd` on each computer again to see it.

### The computer and its programs

Tap the large card with the CPU load. The page measures again every few seconds while you look at it.

It reads what Linux offers on any computer, without root, and leaves out what yours does not have or does not tell:

- **Processor**: the load of each thread, clock and temperature. Fast and efficient cores are shown apart.
- **Graphics**: load, memory, temperature and power of NVIDIA cards with NVIDIA's own driver, and of AMD cards. Intel graphics show only their clock, since their load needs root. A card that sleeps to save power is not woken.
- **Memory slots** come from the firmware. Some laptops report more slots than there are on the board.
- **Disks**: free room, speed and temperature. Also battery health, fans and network speed.

After an update of the app, run `install.sh` on the computer again, or `install.cmd` on Windows. With an older version there you see only the programs.

The list counts the helpers of a program, such as the processes of a browser, with the program itself. **Stop** asks it to end, as closing it would. If it is still running after a few seconds, you can end it at once, and it loses what it had not saved. Programs of other users and those that keep your login and this connection alive cannot be stopped here.

### Localhost ports

A page travels through the same SSH connection, so the web server can stay on `localhost`. The other web servers on the list are reachable at their own ports too, so a page can call its API.

**Create a port** asks for a number, a command and a folder. The command runs in a new tmux session named after the port, where you can read its output. It finds the number in `$PORT`; some tools need it as an option, such as Vite:

```sh
npm run dev -- --port $PORT
```

Without a command, the port shows the files of the folder, through `python3 -m http.server`.

**Stopping** a port ends the program behind it, whoever started it, and closes the session that was made for it. The list also holds ports that other programs opened for themselves, so check the name before you confirm. Ports of root, containers and systemd can be opened but not stopped here.

### More history

tmux keeps 2,000 lines of history per pane by default. To use all the app can show, add this to `~/.tmux.conf`; it applies to new panes:

```tmux
set -g history-limit 3000
```

## Security

**Anyone who gets past the lock of your phone and of the app can run commands as your user on the computer.** Keep the app lock on.

- **Only through Tailscale.** The app connects to Tailscale addresses and nothing else, over SSH. The helper is no service and opens no port: SSH starts it for each request.
- **The key stays in the phone.** It is made inside the Android Keystore and cannot be copied out. Only its public half leaves the phone, when you pair. Desktop keeps its key in `~/.config/Connector`, in a file that only your account can read.
- **The key is limited.** It works only from the phone's Tailscale address and can only start the Connector helper. The helper opens terminals and reaches web servers on the computer, so treat the key as full access to your account.
- **Pairing is checked on both sides.** The code holds a secret that proves the phone to the computer and the computer to the phone. It works once, for five minutes, only inside your Tailscale network, and you still confirm the phone by name. Do not show the code to others while it is valid.
- **The computer is remembered.** The app refuses to connect if its host key changes later.
- **Web pages stay between the two devices.** Nothing is published. While you have a page open, other apps on the phone can reach the listed `localhost` ports as well; closing the page ends that.
- **The app lock** asks again after a minute in other apps. It covers the screen; it does not encrypt anything beyond what Android already does.
- **Nothing is overwritten by accident.** Connector can read and change what your user can. It replaces only a text you edited yourself, and nothing it does erases a file: deleting moves it to the trash. Your home folder and the folders above it stay where they are. Commands you type in a terminal have no such limits.
- **The home screen shows session names.** The widget and the icons keep the names of your sessions on the phone, where anyone who sees the screen can read them. Opening one still goes through the app lock.

The app has no accounts, ads or analytics. It uses the camera only while you scan a code.

<details>
<summary><b>If you lose the phone</b></summary>

1. On the computer, run `connector unpair`. This removes its key and closes open connections. In a hurry, `connector off` stops all of them.
2. Remove the phone from your Tailscale network.

</details>

## How it works

```text
Android app      ┐
                 ├─  SSH over Tailscale  ──  sshd  ──  connector.py  ──  tmux
Linux desktop    ┘
```

The Android app is a page in a WebView with [xterm.js](https://xtermjs.org/) as its terminal, and a little Java for SSH, files, the key and the lock. Desktop shares much of that page and runs in Electron. On the computer, `connector.py` is one Python file without dependencies. SSH starts it with one request; it asks tmux and answers in JSON, attaches the terminal to a session, or passes on a file or the traffic of a `localhost` port. On Windows, the `windows*.py` files beside it do what differs there, and psmux takes the place of tmux.

## Development

<details>
<summary>For developers</summary>

| Folder  | Holds                                                       |
| ------- | ----------------------------------------------------------- |
| `app/`  | The Android app: WebView, SSH, Android Keystore             |
| `ui/`   | The interface: plain JavaScript and CSS, bundled by esbuild |
| `desktop/` | The Linux app: Electron, SSH, copies between machines |
| `host/` | What runs on the computer: `connector.py` answers the phone, `manage.py` is the `connector` command. The `windows*.py` files take the place of what differs on Windows |
| `tools/` | Build the APK and install it over USB                      |
| `tests/` | Tests, and invented data for the preview                   |
| `ref/`  | Artwork: the logo and icon, and design drafts          |

To build the APK you need JDK 17, Node.js 22 with npm, OpenSSL and the Android SDK 35 with Build Tools 35.0.0 (set `ANDROID_HOME`). Installing over USB also needs `adb`.

```sh
./tools/build.sh                       # makes and signs Connector.apk, and packs connector-linux.tar.gz and connector-windows.zip
./tools/install.sh                     # installs it over USB and opens it
./host/install.sh                      # installs the computer side from this folder
npm ci && npm run desktop              # starts Desktop from this folder; desktop:install adds it to the applications
npm run desktop:package                # makes the AppImage and the .deb in build/desktop
npm run preview                        # the interface with invented data, at http://127.0.0.1:4173 (add #new for the first start)
python3 -m unittest discover -s tests  # the computer side, on a separate tmux server
./tests/phone/build.sh                 # the interface on a phone, as a separate app without internet access
```

On Arch, the tool that makes the `.deb` needs `libxcrypt-compat`.

The first build creates a signing key in `~/.local/share/connector`. Keep that folder safe: Android only accepts updates signed with the same key. An APK you build is signed with your key, so it cannot replace one from the releases without uninstalling first.

The interface is written in English in the code, as `t('…')`; `ui/vi.js` holds the Vietnamese. A test fails when a sentence has no translation.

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

Connector includes software by others, each under its own license. Both apps carry their license texts: the APK in `assets/licenses.txt` and `META-INF`, Desktop in `licenses.txt` inside `resources/app.asar` and beside its program.

| Software                                                                                                                  | Used for      | License      |
| ------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------ |
| [xterm.js](https://xtermjs.org/)                                                                                          | The terminal  | MIT          |
| [Electron](https://www.electronjs.org/) | Connector Desktop | MIT |
| [ssh2](https://github.com/mscdex/ssh2) | SSH in Desktop | MIT |
| [JSch](https://github.com/mwiede/jsch)                                                                                    | SSH           | BSD-3-Clause |
| [jsQR](https://github.com/cozmo/jsQR)                                                                                     | Reading the pairing code | Apache-2.0 |
| [marked](https://marked.js.org/)                                                                                          | Markdown | MIT |
| [DOMPurify](https://github.com/cure53/DOMPurify)                                                                          | Markdown | (MPL-2.0 OR Apache-2.0) |
| [Mermaid](https://mermaid.js.org/)                                                                                        | Diagrams | MIT |
| [PDF.js](https://mozilla.github.io/pdf.js/)                                                                               | PDF | Apache-2.0 |
| [docx-preview](https://github.com/VolodymyrBaydalka/docxjs)                                                               | Word documents | Apache-2.0 |
| [JSZip](https://stuk.github.io/jszip/)                                                                                    | Word documents | (MIT OR GPL-3.0-or-later) |
| [SheetJS](https://sheetjs.com/)                                                                                           | Excel | Apache-2.0 |
| [hyparquet](https://github.com/hyparam/hyparquet)                                                                         | Parquet | MIT |
| [libheif-js](https://github.com/catdad-experiments/libheif-js)                                                            | HEIC pictures | LGPL-3.0 |
| [psmux](https://github.com/psmux/psmux), downloaded by the installer on Windows | Sessions on Windows | MIT |
| [Lucide](https://lucide.dev/)                                                                                             | Icons         | ISC          |
| [Lexend](https://fonts.google.com/specimen/Lexend), [Doto](https://fonts.google.com/specimen/Doto) and [VT323](https://fonts.google.com/specimen/VT323) | The typefaces | OFL-1.1      |
| [Fira Code](https://github.com/tonsky/FiraCode)                                                                           | Lines of tables in the terminal | OFL-1.1 |

---

<p align="center"><sub>© 2026 Ha Van Thien Bao · <a href="LICENSE">PolyForm Noncommercial 1.0.0</a></sub></p>
