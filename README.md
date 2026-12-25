# Hello Mint

A Linux Mint style desktop that runs in your browser, made for people moving from Windows.

**Try it:** https://hello-mint.vercel.app

## What it does

- **Full screen: Linux.** The terminal takes Linux commands and the desktop uses Linux shortcuts.
- **After Esc: Windows.** The terminal takes Windows commands and shows what each one is called on Linux.
- **A guide** with short tasks that tick themselves off as you do them.
- **Apps** including Files, Terminal, Text Editor and System Settings.

Everything is simulated in the page. Nothing touches your real computer, and your practice files are saved only in your browser.

Full screen shortcuts work best in Chrome or Edge.

## Run it locally

You need Node.js. There is nothing to install and no build step.

```
npm run dev
```

Then open http://localhost:4173.

Run the terminal tests with:

```
npm test
```

## Deploying

Pushing to `main` updates the live site through Vercel.

## Not an official Linux Mint site

Hello Mint is an independent learning project, not affiliated with the Linux Mint team. The logo, icons and wallpapers are original. For the real thing, visit https://linuxmint.com.
