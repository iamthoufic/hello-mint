# Hello Mint

A Linux Mint style desktop that runs in your browser, made for people moving from Windows.

**Try it:** https://hello-mint.vercel.app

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
