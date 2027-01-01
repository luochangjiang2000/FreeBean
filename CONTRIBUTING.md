# 一起改进自在豆 · Contributing

第一次参与可以从一条测试录音开始。欢迎反馈「Mac 和固件版本、卡在哪一步、你希望看到什么、实际发生了什么」。使用模拟数据或自制的非私密样本。别附私人录音、设备序列号、蓝牙地址、导出路径、账号或完整日志。

- **Issues** 用于可复现的问题和具体改进。请先搜索是否已有人遇到。
- **Discussions** 适合分享如何把 CSV 标记导入剪辑软件、如何整理访谈、哪些机型可用。欢迎[加入讨论](https://github.com/luochangjiang2000/FreeBean/discussions)。
- **Pull requests** 请说明做了什么、取舍和验证方式。分开提交协议、界面和文件变更，保留上游署名。涉及删除的修改请只用模拟设备做自动化测试。

## Local checks

```bash
./scripts/test.sh
./scripts/build.sh
# Optional: render documentation images with synthetic data on a logged-in Mac
./scripts/preview.sh
```

Please include your Mac model family, macOS version, device region and firmware, plus a short reproducer. Never post personal recordings, file paths, full logs, account details or serial numbers. Use mock data in tests. Separate UI changes from transport and storage work. Keep upstream notices intact.

## Architecture

- `mac/main.swift` loads only bundled resources. `mac/Radio.swift` manages CoreBluetooth and requires native confirmation before a device removal.
- `mac/bridge.js` connects the on-device page to Swift. `mac/Host.swift` handles folder selection and bounded IPC. `mac/Library.swift` verifies Ogg, decodes Opus and stores complete recording directories.
- `ui/` contains the interface, transport and export logic. The bundler supports named imports only. Keep its ordered module list in sync.
- Do not add background uploads, analytics, private credentials, real audio, or destructive tests. Report vulnerabilities [privately](SECURITY.md), not through a public issue with sensitive data.
