import Foundation

@main
struct LibraryTests {
    static func reject(_ action: () throws -> Void) {
        do { try action(); fatalError("Invalid recording unexpectedly accepted") } catch {}
    }

    // Build in memory using the same muxer as the UI. No real audio or Bluetooth needed.
    static func fixture(_ frames: Int, bad: Bool = false) throws -> Data {
        let child = Process(), output = Pipe()
        child.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        child.arguments = ["node", "--input-type=module", "-e", """
            import {muxOggOpus} from './ui/oggOpus.js'
            const bytes = new Uint8Array(160 * \(frames))
            for (let i=0;i<\(frames);i++) bytes.set([0xf8,0xff,0xfe],160*i)
            if (\(bad)) bytes.set([0xff,0xff,0xff],0)
            process.stdout.write(Buffer.from(await muxOggOpus(bytes).arrayBuffer()))
            """]
        child.standardOutput = output
        try child.run()
        let data = output.fileHandleForReading.readDataToEndOfFile()
        child.waitUntilExit()
        precondition(child.terminationStatus == 0)
        return data
    }

    static func main() throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.resolvingSymlinksInPath().appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? fm.removeItem(at: root) }
        let lib = BeanLibrary(root: root)
        let sample = try fixture(51), bad = try fixture(51, bad: true)
        let id = 1735689600, marks = [100, 900]
        func save(_ data: Data, _ ms: Int = 1020, _ points: [Int] = [100, 900]) throws -> [String: Any] {
            try lib.save(id: id, ms: ms, marks: points, data: data)
        }
        let unavailable = root.appendingPathComponent("unmounted/exports")
        let missing = BeanLibrary(root: unavailable)
        reject { _ = try missing.list() }
        reject { _ = try missing.save(id: id, ms: 1020, marks: marks, data: sample) }
        precondition(!fm.fileExists(atPath: unavailable.deletingLastPathComponent().path))
        reject { _ = try save(sample, 1040) }
        reject { _ = try save(sample, 1020, [1020]) }
        reject { _ = try save(sample, 1020, [100, 80]) }
        reject { _ = try save(sample.dropLast()) }
        var changed = sample
        changed[changed.count-1] ^= 1
        reject { _ = try save(changed) }
        reject { _ = try save(bad) }
        let contents = try fm.contentsOfDirectory(atPath: root.path)
        precondition(contents.isEmpty)
        let first = try save(sample)
        let duplicate = try save(sample)
        let verified = try lib.verify(id: id)
        precondition(first["sha"] as? String == duplicate["sha"] as? String)
        precondition(verified["marks"] as? [Int] == marks)
        precondition(verified["stage"] as? String == "imported")
        reject { _ = try save(sample, 1020, [20]) }
        let fetched = try lib.audioData(id: id)
        precondition(fetched == sample)
        let file = try lib.audioURL(id: id)
        let csv = file.deletingPathExtension().appendingPathExtension("csv")
        let csvText = try String(contentsOf: csv, encoding: .utf8)
        precondition(csvText == "mark,offset_ms\r\n1,100\r\n2,900\r\n")
        let sidecar = file.deletingPathExtension().appendingPathExtension("json")
        let validJSON = try Data(contentsOf: sidecar)
        var corrupt = try JSONSerialization.jsonObject(with: validJSON) as! [String: Any]
        corrupt["sha"] = String(repeating: "X", count: 64)
        try JSONSerialization.data(withJSONObject: corrupt).write(to: sidecar)
        reject { _ = try lib.verify(id: id) }
        let broken = try lib.list()
        precondition(broken.first?["stage"] as? String == "error")
        try validJSON.write(to: sidecar)
        let alias = root.appendingPathComponent("alias")
        try fm.createSymbolicLink(at: alias, withDestinationURL: root)
        let nested = BeanLibrary(root: alias.appendingPathComponent(file.deletingLastPathComponent().lastPathComponent))
        reject { _ = try nested.list() }
        try changed.write(to: file)
        reject { _ = try lib.verify(id: id) }
        try sample.write(to: file)
        let moved = root.appendingPathComponent("moved.ogg")
        try fm.moveItem(at: file, to: moved)
        try fm.createSymbolicLink(at: file, withDestinationURL: moved)
        reject { _ = try lib.verify(id: id) }
        reject { _ = try lib.audioURL(id: id) }
        reject { _ = try lib.audioData(id: id) }
        reject { _ = try save(sample) }
        let list = try lib.list()
        precondition(list.count == 1 && list[0]["stage"] as? String == "error")
        let another = root.appendingPathComponent("FreeBean-\(id+1)")
        try fm.createSymbolicLink(at: another, withDestinationURL: root)
        reject { _ = try lib.save(id: id+1, ms: 1020, marks: [], data: sample) }
        let empty = try lib.save(id: id+2, ms:20, marks: [], data: fixture(1))
        precondition(empty["ms"] as? Int == 20)
        // Simulate two windows writing different metadata for the same recording.
        // Only one directory may win, and it must remain self-consistent.
        let multiPage = try fixture(253)
        DispatchQueue.concurrentPerform(iterations: 4) { i in
            _ = try? BeanLibrary(root: root).save(id: id+3, ms: 5060, marks: [i*20], data: multiPage)
        }
        let winner = try lib.verify(id: id+3)
        precondition((winner["marks"] as? [Int])?.count == 1)
        let remaining = try fm.contentsOfDirectory(atPath: root.path)
        precondition(!remaining.contains(where: { $0.hasPrefix(".freebean-") }))
        print("FreeBean library: Opus decoding, metadata, corruption, symlinks and concurrent saves passed.")
    }
}
