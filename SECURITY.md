# 安全与隐私 · Security and privacy

## 报告问题

如果问题可能导致未经确认的删除、录音泄露或本地文件被覆盖，请停止相关操作，先保留设备原件。请使用 [GitHub 私密安全报告](https://github.com/luochangjiang2000/FreeBean/security/advisories/new)。如果入口不可用，可在微信联系 **iChangjiang**，先说明「自在豆安全反馈」。普通使用问题请走 [Issues](https://github.com/luochangjiang2000/FreeBean/issues)。

请提供自在豆版本、macOS 版本、固件版本、操作顺序和预期结果。优先用临时的非私密测试录音复现。不要提交真实录音、导出目录、设备序列号、蓝牙地址、登录凭据、完整日志或未遮挡的截图。请勿在公开问题区披露未修复的安全细节。

## 数据留在哪里

- 应用打开本地打包的界面。没有账号系统、分析服务、转写接口、自动上传或后台同步。点连接才请求蓝牙访问。应用在本次连接中读取设备信息，用序列号核对操作对象。
- 设备试听要把整段音频传入内存。最近一次完整试听可复用，断开连接或退出应用时释放设备试听引用。不会把试听自动写进用户的导出目录。
- 偏好设置在本机保存语言及用户选择记住的文件夹路径。导出的 Ogg、JSON、CSV **没有应用层加密**。文件名和元数据会暴露录音时间、时长、标记等信息。选择共享目录、云盘或自动备份目录时，文件可能被其他服务复制。请按需要选择受保护的本机目录。
- 仅操作本人拥有或明确获授权的设备和录音。自在豆不会刷写固件、解除绑定或替代厂商要求的初次激活。它不保证其他客户端不会同步或删除文件。

## 防止误删

优先用「导出所选」，另存一份独立备份后再考虑清理。列表状态是初步匹配。清理已导出的录音会重新读取设备音频、比较标记和文件摘要，并在设备刷新后再次核对本机副本。校验不能阻止其他进程在校验结束后更改文件，传输和清理期间请不要移动目录或卸载磁盘。

「从豆中删除」可在额外确认后直接放弃未核验的原件，**不会自动备份**。设备删除不可撤销。若连接中断或结果不确定，请先重连复核，切勿连续重试。安全修复优先提供给最新源码版本。

## English

Report a potential data leak, overwrite or unintended deletion [privately on GitHub](https://github.com/luochangjiang2000/FreeBean/security/advisories/new). If unavailable, contact **iChangjiang** on WeChat. Include the app, macOS and firmware versions and a minimal reproduction. Do not post audio, personal paths, identifiers, secrets, full logs or unredacted screenshots. Please use non-sensitive test clips. Security fixes target the latest source version.

FreeBean uses a bundled interface and Bluetooth. It has no tracking, account, transcription service or background uploader. Device identity is checked during the connection. Preview buffers a full clip in memory and can reuse the latest preview. Preferences store language and optionally the folder path. Exported audio and sidecars are **not encrypted by FreeBean**. Their names and contents reveal timestamps and marks. Cloud folders, backups and other recorder clients can still sync data.

Export first and keep an independent backup. Keep the destination mounted and unchanged during verification. FreeBean rechecks copies before removal but cannot prevent another program from changing files afterwards. Direct removal of unverified originals requires an additional acknowledgement, makes no backup and is irreversible. If interrupted, reconnect and check the list before retrying.
