# FreeBean 自在豆

**Your recordings, back in your hands.**

Browse your Anker soundcore Work / Feishu AI recorder (D3200) over Bluetooth on a Mac. Export audio and double-tap marks into a folder you choose. Bring your own editor, transcription service or archive.

[简体中文](README.md) · [Troubleshooting](docs/guide.md) · [Contributing](CONTRIBUTING.md) · [Privacy](SECURITY.md) · [Credits](THIRD_PARTY_NOTICES.md)

**[Get the v0.1.0 source](https://github.com/luochangjiang2000/FreeBean/releases/tag/v0.1.0)** · [Build on Mac](#build-locally) · [Discussions](https://github.com/luochangjiang2000/FreeBean/discussions)

This is a source release for Apple Silicon Macs. There is no notarized DMG yet.

![FreeBean showing a synthetic local library](docs/preview-en.png)

*Illustrative data only.*

## Why we built it

I bought a recorder small enough to wear every day. With my other microphone, I could plug it into my Mac and copy recordings straight from Finder. With the new one, I plugged it in and no drive appeared. I already had tools I liked for transcription. All I needed was a way to get the audio out.

Developers who shared their code and device observations made this possible. We built FreeBean with AI assistance and want to pass that help on. What do you do with your recordings after export?

## First export

1. Complete any initial setup required by the manufacturer. Record a short test, double-tap to add a mark, and stop. Disconnect Feishu, browser tabs and other recorder clients.
2. Click **Connect recorder**, allow Bluetooth access, and select your device. Browse or preview first.
3. Select the test clip and click **Export selected**. On first export, use Music / FreeBean Recordings or choose another folder. You can remember it for future launches. Check the files, disconnect, and play it from **Local recordings**.

FreeBean needs no account. It does not upload audio, transcribe, or modify firmware. A cloud-synced destination can still sync files. Only use recordings you are authorized to manage.

Click a row to toggle selection or Shift-click to select a range. Playback is independent. Filtering clears hidden selections. Select recordings, then choose **Load & play**, **Export selected** or **Delete from device**. Use Next and Previous to step through a selection. Load & play transfers the whole file into memory. Play local uses your Mac copy. Cancel transfer stops the batch and keeps the connection and selection. Direct deletion needs no folder and makes no backup. Removing recordings without a verified copy requires an extra risk acknowledgement and native confirmation.

Each recording gets a folder with remuxed Ogg/Opus audio, JSON metadata and CSV mark offsets. Marks do not trim audio. Ordinary export keeps the original. **Move to Mac** and **Remove copies** verify audio, duration and marks, then ask for explicit confirmation. Device deletion is irreversible. Keep a second backup. After a disconnect, check the device list before attempting any further cleanup.

## Build locally

Target: Apple Silicon, macOS 14 or newer. Install the Xcode Command Line Tools and Node.js 22.14+ for development. There are no npm dependencies. From the root of the source tree:

```bash
./scripts/test.sh
./scripts/build.sh
./scripts/install.sh
open ~/Applications/FreeBean.app
```

This installs an ad-hoc signed local build. No Python, Node, FFmpeg or background service is needed at runtime.

## Compatibility

The standalone alpha.1 connected to Feishu firmware 04.92 and exported a short recording. Alpha.2 connected, listed and previewed a recording. This source release passed local storage and simulated transfer, cancellation and removal tests. A full hardware retest of this version is still pending. Other firmware, regions and uninitialized devices are unverified.

Bluetooth only, no resume. Preview loads an entire file and depends on WebKit Ogg/Opus support. Use an external Opus player if necessary. Single-file limit: 512 MiB. Large transfers can use considerable memory.

[Share a compatibility report](CONTRIBUTING.md) without private recordings, identifiers or raw logs. Contributions to accessibility, localization and playback are particularly welcome.

## Contact

For a reproducible issue, use [Issues](https://github.com/luochangjiang2000/FreeBean/issues). Share workflows in [Discussions](https://github.com/luochangjiang2000/FreeBean/discussions), or reach **iChangjiang** on WeChat and mention FreeBean. Please [report security concerns privately](SECURITY.md).

## Credits

We adapted the device modules from [Recording Bean Web](https://github.com/Shawn-TKD/recording-bean-web). Thank you to [tacshi/Soundcore](https://github.com/tacshi/Soundcore) and [andyhuo520/BeanPod](https://github.com/andyhuo520/beanpod) for sharing detailed device observations.

An independent project initiated by 杭州词元心智科技有限公司. Not affiliated with Anker, soundcore or Feishu. [MIT](LICENSE) · [Upstream MIT notice](LICENSE.recording-bean-web)
