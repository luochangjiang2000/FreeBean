import AVFoundation
import CryptoKit
import Darwin
import Foundation

enum LibraryError: String, LocalizedError {
    case folder = "Cannot open the export folder. Choose an accessible folder."
    case conflict = "A different recording or incomplete copy has this ID. Nothing was overwritten."
    case write = "Cannot save the recording. Check available space and folder permissions."
    case missing = "The exported recording is missing or has changed."
    case metadata = "Invalid file ID, duration or marks."
    case audio = "Invalid or incomplete D3200 Ogg/Opus recording."
    case decode = "The system Opus decoder could not verify this audio."

    var errorDescription: String? {
        let zh: String
        switch self {
        case .folder: zh = "请重新选择可用的导出文件夹。"
        case .conflict: zh = "同编号录音内容不同或副本不完整，未覆盖。"
        case .write: zh = "保存失败，请检查磁盘空间和目录权限。"
        case .missing: zh = "本机副本缺失或已改变，请刷新。"
        case .metadata: zh = "录音编号、时长或标记信息异常。"
        case .audio: zh = "录音格式异常或内容不完整。"
        case .decode: zh = "系统无法完整解码此录音。"
        }
        return zh + " " + rawValue
    }
}

private struct Recording: Codable {
    let id: Int
    let ms: Int
    let marks: [Int]
    let sha: String
    let bytes: Int
    let utcOffset: Int

    var base: String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: utcOffset)
        formatter.dateFormat = "yyyy-MM-dd HH_mm_ss"
        let date = Date(timeIntervalSince1970: TimeInterval(id))
        return formatter.string(from: date) + " D3200-\(id)"
    }

    var row: [String: Any] {
        ["id": id, "ms": ms, "marks": marks, "sha": sha, "stage": "imported", "name": base + ".ogg"]
    }

    var csv: Data {
        var text = "mark,offset_ms\r\n"
        for (index, mark) in marks.enumerated() { text += "\(index+1),\(mark)\r\n" }
        return Data(text.utf8)
    }

    func validate() throws {
        guard id > 0, id < Int(UInt32.max), ms > 0, ms <= Int(UInt32.max), ms % 20 == 0,
              bytes > 0, bytes <= 512 * 1024 * 1024, sha.utf8.count == 64,
              sha.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              (-64800...64800).contains(utcOffset),
              marks.allSatisfy({ $0 >= 0 && $0 < ms && $0 % 20 == 0 }),
              zip(marks, marks.dropFirst()).allSatisfy({ $0 < $1 }) else { throw LibraryError.metadata }
    }
}

/// Each file ID owns a directory. Only publish after all three files verify on disk.
/// The destination is never replaced, even by another FreeBean process.
final class BeanLibrary {
    private let root: URL
    private let lock = NSLock()
    private let fm = FileManager.default

    init(root: URL) { self.root = root }

    private static func digest(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private func folder(_ id: Int) -> URL {
        root.appendingPathComponent("FreeBean-\(id)", isDirectory: true)
    }

    private func withRoot<T>(_ action: (Int32) throws -> T) throws -> T {
        lock.lock()
        defer { lock.unlock() }
        // Only the native folder chooser creates directories. A missing drive
        // must never turn into an implicit local export destination.
        guard root.isFileURL else { throw LibraryError.folder }
        // Foundation spells /private/var and /private/tmp as /var and /tmp.
        // Permit these fixed macOS aliases without following arbitrary links.
        let path = ["/var/", "/tmp/"].contains(where: root.path.hasPrefix)
            ? "/private" + root.path : root.path
        let flags = O_RDONLY | O_DIRECTORY | O_NOFOLLOW_ANY
        let fd = open(path, flags)
        guard fd >= 0 else { throw LibraryError.folder }
        defer { close(fd) }
        let result = try action(fd)
        let current = open(path, flags)
        guard current >= 0 else { throw LibraryError.folder }
        defer { close(current) }
        var before = stat(), after = stat()
        guard fstat(fd, &before) == 0, fstat(current, &after) == 0,
              before.st_dev == after.st_dev, before.st_ino == after.st_ino
        else { throw LibraryError.folder }
        return result
    }

    func list() throws -> [[String: Any]] {
        try withRoot { fd in
            let ids: [Int] = try fm.contentsOfDirectory(atPath: root.path).compactMap { name in
                guard name.hasPrefix("FreeBean-"), let id = Int(name.dropFirst(9)),
                      id > 0, id < Int(UInt32.max), name == "FreeBean-\(id)" else { return nil }
                return id
            }
            return ids.sorted(by: >).map { id in
                do { return try self.read(fd, id, verify: false).row }
                catch {
                    return ["id": id, "ms": 0, "marks": [Int](), "sha": "", "stage": "error", "name": "FreeBean-\(id)"]
                }
            }
        }
    }

    func audioURL(id: Int) throws -> URL {
        try withRoot { fd in
            let record = try read(fd, id, verify: false)
            return folder(id).appendingPathComponent(record.base + ".ogg")
        }
    }

    /// Read through the same no-follow descriptor used for validation.
    func audioData(id: Int) throws -> Data {
        try withRoot { fd in
            var data = Data()
            _ = try read(fd, id, verify: false) { data = $0 }
            return data
        }
    }

    func verify(id: Int) throws -> [String: Any] {
        try withRoot { fd in try read(fd, id, verify: true).row }
    }

    func save(id: Int, ms: Int, marks: [Int], data: Data) throws -> [String: Any] {
        let date = Date(timeIntervalSince1970: TimeInterval(id))
        let record = Recording(id: id, ms: ms, marks: marks, sha: Self.digest(data),
                               bytes: data.count, utcOffset: TimeZone.current.secondsFromGMT(for: date))
        try record.validate()
        return try withRoot { fd in
            let destination = folder(id).lastPathComponent
            var existing = stat()
            if fstatat(fd, destination, &existing, AT_SYMLINK_NOFOLLOW) == 0 {
                let previous = try read(fd, id, verify: true)
                guard previous.sha == record.sha, previous.ms == ms, previous.marks == marks else {
                    throw LibraryError.conflict
                }
                return previous.row
            }
            let temp = ".freebean-\(UUID().uuidString)"
            guard mkdirat(fd, temp, 0o700) == 0 else { throw LibraryError.write }
            let dir = openat(fd, temp, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
            defer {
                if dir >= 0 { close(dir) }
                unlinkat(fd, temp, AT_REMOVEDIR)
            }
            guard dir >= 0 else { throw LibraryError.write }
            let name = record.base
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            let json = try encoder.encode(record)
            let parts = [(name + ".ogg", data), (name + ".json", json), (name + ".csv", record.csv)]
            var published = false
            defer {
                if !published {
                    for (file, _) in parts { unlinkat(dir, file, 0) }
                }
            }
            for (file, contents) in parts {
                let output = openat(dir, file, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
                guard output >= 0 else { throw LibraryError.write }
                let handle = FileHandle(fileDescriptor: output, closeOnDealloc: true)
                try handle.write(contentsOf: contents)
                try handle.synchronize()
                try handle.close()
            }
            let checked = try read(fd, id, verify: true, directory: temp)
            guard checked.sha == record.sha, checked.ms == ms, checked.marks == marks else { throw LibraryError.write }
            guard renameatx_np(fd, temp, fd, destination, UInt32(RENAME_EXCL)) == 0 else {
                throw errno == EEXIST ? LibraryError.conflict : LibraryError.write
            }
            published = true
            return checked.row
        }
    }

    private func read(_ fd: Int32, _ id: Int, verify: Bool, directory: String? = nil,
                      capture: ((Data) -> Void)? = nil) throws -> Recording {
        let folderName = directory ?? folder(id).lastPathComponent
        let dir = openat(fd, folderName, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
        guard dir >= 0 else { throw LibraryError.missing }
        defer { close(dir) }
        var opened: [(String, stat)] = []
        func file(_ name: String, maxLength: Int, expected: Int? = nil, headerOnly: Bool = false) throws -> Data {
            let input = openat(dir, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
            guard input >= 0 else { throw LibraryError.missing }
            let handle = FileHandle(fileDescriptor: input, closeOnDealloc: true)
            defer { try? handle.close() }
            var info = stat()
            guard fstat(input, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
                  info.st_size > 0, info.st_size <= maxLength,
                  expected == nil || Int(info.st_size) == expected else { throw LibraryError.missing }
            opened.append((name, info))
            let n = headerOnly ? 4 : Int(info.st_size)
            guard let data = try handle.read(upToCount: n), data.count == n else { throw LibraryError.missing }
            return data
        }

        let path = root.appendingPathComponent(folderName, isDirectory: true)
        let candidates = try fm.contentsOfDirectory(atPath: path.path).filter { $0.hasSuffix(" D3200-\(id).json") }
        guard candidates.count == 1, let json = candidates.first else { throw LibraryError.missing }
        let record = try JSONDecoder().decode(Recording.self, from: file(json, maxLength: 16 * 1024 * 1024))
        try record.validate()
        let base = record.base
        guard record.id == id, json == base + ".json",
              try file(base + ".csv", maxLength: 32 * 1024 * 1024) == record.csv else { throw LibraryError.metadata }
        let data = try file(base + ".ogg", maxLength: 512 * 1024 * 1024, expected: record.bytes, headerOnly: !verify && capture == nil)
        guard data.starts(with: "OggS".utf8) else { throw LibraryError.audio }
        if verify || capture != nil {
            guard Self.digest(data) == record.sha else { throw LibraryError.missing }
            if verify { try OpusCheck.validate(data, ms: record.ms) }
            capture?(data)
        }
        // Decoding may take seconds. Recheck directory and file identities
        // before reporting a verified copy to the device cleanup workflow.
        var original = stat(), current = stat()
        guard fstat(dir, &original) == 0,
              fstatat(fd, folderName, &current, AT_SYMLINK_NOFOLLOW) == 0,
              original.st_dev == current.st_dev, original.st_ino == current.st_ino
        else { throw LibraryError.missing }
        for (name, prior) in opened {
            guard fstatat(dir, name, &current, AT_SYMLINK_NOFOLLOW) == 0,
                  prior.st_dev == current.st_dev, prior.st_ino == current.st_ino,
                  prior.st_size == current.st_size,
                  prior.st_mtimespec.tv_sec == current.st_mtimespec.tv_sec,
                  prior.st_mtimespec.tv_nsec == current.st_mtimespec.tv_nsec
            else { throw LibraryError.missing }
        }
        return record
    }
}

/// Strict reader for ui/oggOpus.js only: mono, no pre-skip, 20 ms/packet,
/// up to 50 packets per page, no continued packets.
private enum OpusCheck {
    private static let table: [UInt32] = (0..<256).map { n -> UInt32 in
        var crc = UInt32(n) << 24
        for _ in 0..<8 { crc = (crc << 1) ^ (crc & 0x80000000 == 0 ? 0 : 0x04c11db7) }
        return crc
    }

    static func validate(_ data: Data, ms: Int) throws {
        var spec = AudioStreamBasicDescription(mSampleRate: 48000, mFormatID: kAudioFormatOpus, mFormatFlags: 0,
            mBytesPerPacket: 0, mFramesPerPacket: 960, mBytesPerFrame: 0, mChannelsPerFrame: 1,
            mBitsPerChannel: 0, mReserved: 0)
        guard let inputFormat = AVAudioFormat(streamDescription: &spec),
              let outputFormat = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 1),
              let converter = AVAudioConverter(from: inputFormat, to: outputFormat),
              let pcm = AVAudioPCMBuffer(pcmFormat: outputFormat, frameCapacity: 48000) else { throw LibraryError.decode }
        converter.primeMethod = .none
        let packets = AVAudioCompressedBuffer(format: inputFormat, packetCapacity: 50, maximumPacketSize: 160)
        guard let descriptions = packets.packetDescriptions else { throw LibraryError.decode }
        var sequence = 0, offset = 0, frames = 0, samples = 0
        let head: [UInt8] = Array("OpusHead".utf8) + [1, 1, 0, 0, 0x80, 0xbb, 0, 0, 0, 0, 0]
        try data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
            func uint32(_ index: Int) -> UInt32 {
                UInt32(littleEndian: bytes.loadUnaligned(fromByteOffset: index, as: UInt32.self))
            }
            while offset < bytes.count {
                guard bytes.count - offset >= 27, uint32(offset) == 0x5367674f, bytes[offset+4] == 0,
                      uint32(offset+14) == 0x41524b52, uint32(offset+18) == sequence else { throw LibraryError.audio }
                let count = Int(bytes[offset+26])
                let body = offset + 27 + count
                guard (1...50).contains(count), body <= bytes.count else { throw LibraryError.audio }
                var length = 0
                for i in 0..<count {
                    let n = Int(bytes[offset+27+i])
                    guard (1...160).contains(n) else { throw LibraryError.audio }
                    descriptions[i] = AudioStreamPacketDescription(mStartOffset: Int64(length),
                        mVariableFramesInPacket: 960, mDataByteSize: UInt32(n))
                    length += n
                }
                let end = body + length
                guard end <= bytes.count, bytes[offset+5] == (sequence == 0 ? 2 : end == bytes.count ? 4 : 0)
                else { throw LibraryError.audio }
                var crc: UInt32 = 0
                for i in offset..<end {
                    let b = (offset+22..<offset+26).contains(i) ? UInt8(0) : bytes[i]
                    crc = (crc << 8) ^ table[Int(crc >> 24) ^ Int(b)]
                }
                guard crc == uint32(offset+22) else { throw LibraryError.audio }
                if sequence == 0 {
                    guard count == 1, bytes[body..<end].elementsEqual(head) else { throw LibraryError.audio }
                } else if sequence == 1 {
                    guard count == 1, length >= 16, bytes[body..<end].starts(with: "OpusTags".utf8),
                          uint32(body+8) == length - 16, uint32(end-4) == 0 else { throw LibraryError.audio }
                } else {
                    frames += count
                    guard let source = bytes.baseAddress else { throw LibraryError.audio }
                    packets.data.copyMemory(from: source.advanced(by: body), byteCount: length)
                    packets.byteLength = UInt32(length)
                    packets.packetCount = UInt32(count)
                    var supplied = false
                    var error: NSError?
                    pcm.frameLength = 0
                    let status = converter.convert(to: pcm, error: &error) { _, flag in
                        guard !supplied else { flag.pointee = .noDataNow; return nil }
                        supplied = true
                        flag.pointee = .haveData
                        return packets
                    }
                    samples += Int(pcm.frameLength)
                    // Core Audio may withhold a small decoder priming tail.
                    guard supplied, error == nil, status != .error,
                          (0..<960).contains(frames * 960 - samples) else { throw LibraryError.decode }
                }
                let granule = UInt64(littleEndian: bytes.loadUnaligned(fromByteOffset: offset+6, as: UInt64.self))
                guard granule == frames * 960 else { throw LibraryError.audio }
                offset = end
                sequence += 1
            }
        }
        guard frames > 0, frames * 20 == ms else { throw LibraryError.audio }
    }
}
