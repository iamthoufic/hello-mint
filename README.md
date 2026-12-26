# Hello Mint

A Linux Mint style desktop that runs in your browser, made for people moving from Windows.

**Try it:** https://hello-mint.vercel.app

[![The Files app and a terminal side by side on the desktop](docs/screenshots/5-files-and-terminal.webp)](https://hello-mint.vercel.app)

[Tour](#tour) · [What it does](#what-it-does) · [Run it locally](#run-it-locally) · [Deploy your own](#deploying-your-own-copy) · [Privacy](#privacy) · [License](#license)

## Tour

You go through the same steps as someone trying Mint from a USB stick.

| 1. Boot menu | 2. Installer |
| --- | --- |
| ![GRUB boot menu with six entries and a countdown](docs/screenshots/1-boot-menu.webp) | ![Installer asking where to install Linux Mint](docs/screenshots/2-installer.webp) |
| Choose **Start from the USB stick**, then press Enter in the menu. | Open **Install Linux Mint** on the desktop. Only your browser storage is changed. |
| **3. Login screen** | **4. Desktop and menu** |
| ![Login screen with a user picture and password box](docs/screenshots/3-login.webp) | ![Application menu open on the desktop](docs/screenshots/4-desktop-menu.webp) |
| Log in with the practice password you made up. | Press the Super (Windows) key, or click the leaf at the bottom left. |
| **5. Guide for Windows users** | **6. Windows mode** |
| ![Guide listing Windows tools and their Mint names](docs/screenshots/6-guide.webp) | ![Terminal translating ipconfig to ip addr](docs/screenshots/7-windows-mode.webp) |
| Open **Coming from Windows** to see where everything went. | Press Esc to leave full screen. The terminal now takes Windows commands and shows the Linux ones. |

In a hurry? Choose **Skip to the desktop** on the first screen.

## What it does

- **Full screen: Linux.** The terminal takes Linux commands and the desktop uses Linux shortcuts.
- **After Esc: Windows.** The terminal takes Windows commands and shows what each one is called on Linux.
- **The whole start-up.** Firmware, GRUB boot menu, live USB session, installer, disk unlock, login screen and recovery mode.
- **An installer that matters.** The name, computer name, password, time zone and partitions you pick are used everywhere, including `sudo`, `lsblk` and `passwd`.
- **A guide** with short tasks that tick themselves off as you do them.
- **Apps** including Files, Terminal, Text Editor and System Settings.

Everything is simulated in the page. Nothing touches your real computer, and your practice files are saved only in your browser. Make up a password for practice; never use a real one.

Full screen shortcuts work best in Chrome or Edge.

## Run it locally

You need Git and Node.js 20.11 or newer. There are no packages to install and no build step.

```
git clone https://github.com/iamthoufic/hello-mint.git
cd hello-mint
npm run dev
```

Then open http://localhost:4173.

Run the terminal tests with:

```
npm test
```

## Deploying your own copy

It is a static site, so any web host works. On Vercel, import your fork and deploy it with no build command. No keys or environment variables are needed.

## Privacy

There are no accounts, analytics or trackers. Files, settings and the practice password stay in the visitor's own browser, and the password is stored as a salted hash. Fonts load from Google Fonts. The `curl` and `wget` commands and the Web Browser app contact only the addresses you give them.

## Not an official Linux Mint site

Hello Mint is an independent learning project, not affiliated with the Linux Mint team. The logo, icons and wallpapers are original. For the real thing, visit https://linuxmint.com.

## License

[MIT](LICENSE). Linux Mint is the name of its own project, and this license does not cover it.
