# 自在豆使用与排障 · FreeBean field guide

[中文首页](../README.md) · [English](../README.en.md)

## 飞书录音豆插上 Mac 没有盘，怎么导出？

自在豆通过蓝牙读取已经结束的录音。先按厂商说明完成设备要求的激活或绑定。断开飞书和其他管理器，再点「连接录音豆」。不必为了测试而解绑、重置或升级固件，解绑可能清除未同步文件。

第一条先录 20 秒，说「开始」，中间双击两次做两处标记，最后说「结束」。停止录音，连接后先试听。勾选并点「导出所选」时，才会提示保存位置。取消后勾选仍在。未选位置时不显示导出状态，选好后会先比对目录里的文件。下次启动若已记住目录，可在「本机录音」浏览并点击「更改位置」。设备可能把非常接近的两次标记合并，测试时请隔几秒。

## 选中与浏览

- 点一行中的时间、状态、标记或空白即可勾选，再点取消。按住 Shift 点击另一行可选中一段。播放键只控制播放。
- ⌘F 搜索，⌘A 选择当前结果，Esc 取消勾选，⌘R 刷新。焦点在搜索框时，⌘A 只选文字。可用方向键在复选框间移动，空格切换选中。
- 排序和刷新保留仍匹配的选择。搜索排除的条目不再勾选，切换列表会清空选择。本机录音可以在访达中定位，不能从这里删除电脑上的文件。
- 切换到另一条需要传输的录音时，上一条仍可播放。取消传输会保留播放器和原位置。设备已断开时，重新连接后再试听。

## 为什么试听也要传输？

- 「传输后试听」会通过蓝牙把整条录音读进 Mac 内存，完成后才开始播放，不会自动导出。一分钟及以上先提示录音时长，取消时不会开始传输。
- 「本机播放」读导出目录里的副本。「再次播放」用最近一次完整试听的临时录音。同一连接内导出这一条无需重新传输。断开连接后释放临时录音。
- 「取消传输」取消当前操作和本批剩余任务，保留已经导出的文件、当前列表和勾选，不主动断开蓝牙。程序发送停传请求，丢弃迟到的数据。等待设备停止发送时仍可浏览、本机播放；连续一秒未收到传输数据后恢复新的设备操作。未确认所有固件都会立即停止发送。
- 「断开连接」才会主动退出设备。真实的信号中断仍需重新连接。

## 没找到录音豆？

1. 在 Mac 的「系统设置 → 隐私与安全性 → 蓝牙」检查自在豆权限。新编译的本机签名版本可能再次请求授权。
2. 先结束录音。确认手机、其他 Mac 应用和网页都断开，放回有电的充电舱再取出。系统已经连上、管理器能列出文件，是两件事。
3. 如果连接成功但文件列表为空，先查旧客户端是否已同步取走录音。不要解绑来排障。列表读取失败时提供脱敏后的错误提示和固件版本。
4. 大文件在传输中请保持应用打开，避免电脑休眠。中断后重新导出。已完成的录音保留，失败的录音不应进入「已导出」。

## 怎样拿到原音与标记？

每条录音以设备文件编号建子目录。以下示例以 UTC 时区为例。

```text
FreeBean-1700000000/
  2023-11-14 22_13_20 D3200-1700000000.ogg
  2023-11-14 22_13_20 D3200-1700000000.json
  2023-11-14 22_13_20 D3200-1700000000.csv
```

- OGG 为单声道 Opus，按设备帧封装。播放器不支持时可用兼容 Ogg/Opus 的音频编辑器打开。
- JSON 中 id 为设备的 Unix 秒，ms 为音频时长（毫秒），marks 为相对录音起点的毫秒数组，utcOffset 是导出时使用的当地时区偏移秒数，bytes 与 sha 记录文件字节数和 SHA-256。
- CSV 的 mark 从 1 开始，offset_ms 是相对偏移。举例，11,920 毫秒是第 11.92 秒。不要把两个标记自动当作要剪掉的区间。
- 文件夹里保留三件套的原名。剪辑、改名、转格式请使用副本。不要把私人目录、JSON 或原音贴到公开问题区。

## 清理之前怎么确认？

「待清理」先按编号、时长和本地文件状态筛选，点清理后才做完整比对。读取可能很慢。音频或标记不同会停止，不覆盖已有文件。不同设备可能出现相同编号，建议为每颗豆单独选择文件夹。

普通「导出」不删除设备文件。「移动」先导出，取消确认后两份都会保留。确认删除后程序逐条执行、逐条回读。如果中断或回读不一致，已删掉的无法恢复。重新连接查看设备列表，不要连续点删除。

在「设备录音」里，勾选后可以用「上一条」「下一条」逐条试听。若确认不再需要，点「从豆中删除」，无需先导出。未核验副本的条目会单独标出，勾选风险提示后再次确认才会永久删除。中途取消不会替你导出或删除。

## 已知范围 · Compatibility

| 环境 / Environment | 已有证据 / Evidence | 尚待验证 / Pending |
|---|---|---|
| 飞书 D3200 04.92 | alpha.1 已导出短录音，alpha.2 已连接、列出和试听 / Export in alpha.1, listing and playback in alpha.2 | v0.1.1 真机回归，尤其停传和删除 / Hardware retest, especially stopping transfers and removing files |
| 其他版本 / Other firmware | 尚无本项目实测 / No local result | 连接、文件列表、下载、标记 / Discovery, listing, audio, marks |
| macOS | Apple Silicon 本机启动、双语切换、合成音频校验 / Apple Silicon launch, locale switching, synthetic audio | 其他机器与系统版本 / Other Macs and OS versions |

## English quick reference

- Click anywhere in a row except its playback button to toggle selection. Shift-click for a range. ⌘F searches, ⌘A selects visible results, Esc clears selection and ⌘R refreshes. Filtered-out rows are deselected. Use Show in Finder for local files.

- **Load & play** reads the whole recording over Bluetooth into memory before playback. Clips of one minute or more ask first. **Play local** uses a saved copy. The last complete preview can be replayed or exported without a second transfer until disconnection.
- **Cancel transfer** cancels the current task and remaining queue, preserving selection and completed files. It requests a device stop without disconnecting. Late data is discarded. Local playback and browsing remain available while waiting for a one-second quiet interval. Actual stop behavior may vary by firmware.

- Complete any manufacturer-required setup first. Stop recording, disconnect other apps, check macOS Bluetooth permission and wake the device. Do not unbind or reset for troubleshooting. Unsynced files can be lost.
- Start with a disposable 20-second clip with two marks a few seconds apart. Connect and preview. Click Export selected and choose a dedicated directory per device, then disconnect and verify playback. Keep the app open and the Mac awake during transfer.
- The example above uses UTC. Filenames use local time. JSON contains the recording ID (Unix seconds), length and mark offsets in milliseconds, time zone offset in seconds, byte count and SHA-256. CSV contains one-based mark numbers and relative milliseconds. Preserve all three filenames. Edit a separate copy.
- The Backed up view lists candidates. Cleanup compares audio, marks and duration before prompting. Cancel keeps both copies. In Recorder, select one or more items to preview or delete without choosing a folder. Unverified items require explicit risk acknowledgement and a native confirmation. No backup is made. If interrupted, reconnect and inspect the list. Do not repeatedly press delete.
