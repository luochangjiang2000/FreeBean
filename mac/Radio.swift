import AppKit
import CoreBluetooth
import WebKit

/// Main queue only. Session identifiers invalidate outstanding JS requests after reconnect.
final class Radio: NSObject, WKScriptMessageHandlerWithReply, CBCentralManagerDelegate, CBPeripheralDelegate {
    typealias Reply = (Any?, String?) -> Void
    weak var view: WKWebView?
    var home: URL?
    private let service = CBUUID(string:"020CF5DA-0000-1000-8000-00805F9B34FB")
    private let write = CBUUID(string:"7777")
    private let notify = CBUUID(string:"8888")
    private var central: CBCentralManager?
    private var selected: CBPeripheral?
    private var channel: CBCharacteristic?
    private var candidates = [CBPeripheral]()
    private var session = 0
    private var ready = false
    private var waiting: Reply?
    private var writeReply: Reply?
    private var picker: NSAlert?
    private var names: NSPopUpButton?
    private var incoming = Data()

    private var verified = Set<Int>()
    private var authorized = Set<Int>()
    private var confirmation: NSAlert?
    var connectedSession: Int? { ready ? session : nil }

    func verifiedCopy(_ id: Int, session expected: Int) {
        if connectedSession == expected { verified.insert(id) }
    }

    func cancelDelete() {
        authorized.removeAll()
        verified.removeAll()
        if let alert = confirmation {
            confirmation = nil
            alert.window.sheetParent?.endSheet(alert.window, returnCode: .alertFirstButtonReturn)
        }
    }

    func confirmDelete(ids: [Int], unverified: Set<Int>, window: NSWindow, reply: @escaping Reply) {
        guard let token = connectedSession, selected?.state == .connected,
              confirmation == nil, !ids.isEmpty, Set(ids).count == ids.count,
              unverified.isSubset(of: Set(ids)),
              ids.allSatisfy({ $0 > 0 && $0 < Int(UInt32.max) && (verified.contains($0) || unverified.contains($0)) }) else {
            return reply(nil, tr("请重新连接并校验本机副本。", "Reconnect and verify local copies before deletion."))
        }
        authorized.removeAll()
        verified.removeAll()
        let alert = NSAlert()
        confirmation = alert
        alert.alertStyle = .warning
        alert.messageText = tr("从录音豆永久删除 \(ids.count) 条录音？", "Permanently delete \(ids.count) recording(s) from the recorder?")
        alert.informativeText = tr("此操作无法撤销。Mac 上的副本会保留。", "This cannot be undone. Your Mac copies will be kept.")
        if !unverified.isEmpty {
            alert.informativeText = tr("其中 \(unverified.count) 条没有经过核验的本机副本。删除可能使录音永久丢失。不会同时导出。",
                                       "\(unverified.count) recording(s) have no verified local copy. They may be lost forever. This action does not export them.")
        }
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd HH:mm:ss"
        let times = ids.map { id in
            formatter.string(from: Date(timeIntervalSince1970: TimeInterval(id))) +
                (unverified.contains(id) ? tr("  未核验", "  Unverified") : "")
        }
        let lines = NSScrollView(frame: NSRect(x: 0, y: 0, width: 365, height: min(165, CGFloat(ids.count) * 23 + 12)))
        lines.hasVerticalScroller = true
        let text = NSTextView(frame: NSRect(x: 0, y: 0, width: 340, height: CGFloat(ids.count) * 23 + 12))
        text.isEditable = false
        text.font = .monospacedDigitSystemFont(ofSize: 14, weight: .regular)
        text.string = times.joined(separator: "\n")
        lines.documentView = text
        alert.accessoryView = lines
        alert.addButton(withTitle: tr("取消", "Cancel")).keyEquivalent = "\r"
        alert.addButton(withTitle: tr("永久删除", "Delete Permanently")).hasDestructiveAction = true
        alert.beginSheetModal(for: window) { [weak self, weak alert] result in
            guard let self, let alert, self.confirmation === alert, self.connectedSession == token else {
                return reply(false, nil)
            }
            self.confirmation = nil
            if result == .alertSecondButtonReturn { self.authorized = Set(ids) }
            reply(!self.authorized.isEmpty, nil)
        }
    }

    private func allowed(_ packet: Data) -> Bool {
        guard packet.count >= 10, packet.prefix(5) == Data([8, 238, 0, 0, 0]),
              Int(packet[7]) + Int(packet[8]) * 256 == packet.count,
              packet.dropLast().reduce(UInt8(0), &+) == packet.last else { return false }
        switch Int(packet[5]) * 256 + Int(packet[6]) {
        case 0x0101: return packet.count == 10   // device info
        case 0x1b0e: return packet.count == 12   // files
        case 0x2e01: return packet.count == 75   // session
        case 0x1a07: return packet.count == 19 && packet[17] == 0 // completed files only
        case 0x1aa9: return packet.count == 10 // stop offline transfer, no payload
        case 0x1a10:
            guard packet.count == 14 else { return false }
            let id = packet[9...12].reversed().reduce(0) { $0 * 256 + Int($1) }
            return id > 0 && id < Int(UInt32.max) && authorized.remove(id) != nil
        default: return false
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler reply: @escaping Reply) {
        guard trusted(message, view: view, home: home), let body = message.body as? [String:Any], let op = body["op"] as? String else {
            return reply(nil, tr("无效的本机请求", "Invalid local request"))
        }
        if op == "select" {
            guard waiting == nil, selected == nil else { return reply(nil, tr("请先断开当前连接", "Disconnect the recorder first")) }
            session += 1
            waiting = reply
            if central == nil {
                central = CBCentralManager(delegate:self, queue:.main)
            } else if let manager = central {
                centralManagerDidUpdateState(manager)
            }
            return
        }
        guard body["session"] as? Int == session, ready, let peripheral = selected, let tx = channel else {
            return reply(nil, tr("录音豆已断开", "Recorder disconnected"))
        }
        if op == "disconnect" { close(); return reply(true,nil) }
        guard op == "send", let base64 = body["data"] as? String, let packet = Data(base64Encoded:base64),
              allowed(packet) else {
            return reply(nil, tr("不支持的录音豆操作", "Unsupported recorder command"))
        }
        let noAck = tx.properties.contains(.writeWithoutResponse)
        let mode: CBCharacteristicWriteType = noAck ? .withoutResponse : .withResponse
        guard writeReply == nil, packet.count <= peripheral.maximumWriteValueLength(for:mode),
              !noAck || peripheral.canSendWriteWithoutResponse else { return reply(nil, tr("蓝牙通道忙，请重新连接", "Bluetooth is busy. Reconnect the recorder.")) }
        if !noAck { writeReply = reply }
        peripheral.writeValue(packet, for:tx, type:mode)
        if noAck { reply(true,nil) }
    }

    func close(_ reason: String = tr("蓝牙连接已断开", "Bluetooth disconnected")) {
        cancelDelete()
        if central?.isScanning == true { central?.stopScan() }
        if let alert = picker { picker = nil; alert.window.sheetParent?.endSheet(alert.window) }
        if let device = selected {
            device.delegate = nil
            central?.cancelPeripheralConnection(device)
        }
        if ready { view?.evaluateJavaScript("window.beanNotification(\(session),null)") }
        let pending = waiting, writing = writeReply
        waiting = nil; writeReply = nil; ready = false; selected = nil; channel = nil
        incoming.removeAll(); candidates.removeAll(); names = nil
        pending?(nil,reason); writing?(nil,reason)
    }

    func centralManagerDidUpdateState(_ manager: CBCentralManager) {
        switch manager.state {
        case .poweredOn:
            if waiting != nil && selected == nil && picker == nil { scan(manager) }
        case .unauthorized: close(tr("请在「系统设置 → 隐私与安全性 → 蓝牙」允许自在豆访问蓝牙", "Allow FreeBean to use Bluetooth under System Settings → Privacy & Security → Bluetooth."))
        case .unknown: break
        default: close(tr("蓝牙不可用，请打开 Mac 蓝牙后重试", "Switch on Bluetooth on your Mac and try again."))
        }
    }

    private func scan(_ manager: CBCentralManager) {
        guard let window = view?.window else { return close() }
        let alert = NSAlert()
        picker = alert
        alert.messageText = tr("选择录音豆", "Choose a recorder")
        alert.informativeText = tr("在 Mac 已连接的设备和附近的蓝牙设备中查找。请先断开飞书和旧网页，再选择你的录音豆。", "Searching connected and nearby devices. Disconnect Feishu and other clients before selecting your recorder.")
        alert.addButton(withTitle:tr("连接", "Connect")).isEnabled = false
        alert.addButton(withTitle:tr("取消", "Cancel")).keyEquivalent = "\u{1b}"
        let popup = NSPopUpButton(frame:NSRect(x:0,y:0,width:325,height:30))
        popup.addItem(withTitle:tr("正在搜索附近的录音豆…", "Searching for a nearby recorder…"))
        popup.isEnabled = false
        names = popup
        alert.accessoryView = popup
        alert.beginSheetModal(for:window) { [weak self,weak alert] result in
            guard let self, let alert, self.picker === alert else { return }
            self.picker = nil
            if manager.isScanning { manager.stopScan() }
            let index = popup.indexOfSelectedItem
            guard result == .alertFirstButtonReturn, self.candidates.indices.contains(index) else { return self.close(tr("已取消连接", "Connection cancelled")) }
            let device = self.candidates[index]
            self.selected = device
            device.delegate = self
            manager.connect(device)
            let generation = self.session
            DispatchQueue.main.asyncAfter(deadline:.now()+15) {
                if self.session == generation && !self.ready && self.selected != nil { self.close(tr("连接超时，请靠近设备后重试", "Connection timed out. Move the recorder closer and retry.")) }
            }
        }
        // A D3200 connected by another Mac client may no longer advertise.
        // Retrieve only this service; connect separately once the user selects it.
        addConnected(manager)
        manager.scanForPeripherals(withServices:[service])
        DispatchQueue.main.asyncAfter(deadline:.now()+4) { [weak self, weak alert] in
            guard let self, let alert, self.picker === alert, self.candidates.isEmpty,
                  manager.state == .poweredOn else { return }
            self.addConnected(manager)
            guard self.candidates.isEmpty else { return }
            popup.item(at:0)?.title = tr("正在按设备名称继续查找…", "Searching by device name…")
            manager.stopScan()
            manager.scanForPeripherals(withServices:nil)
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+22) { [weak self, weak alert] in
            guard let self, let alert, self.picker === alert else { return }
            if manager.state == .poweredOn {
                self.addConnected(manager)
                manager.stopScan()
            }
            if self.candidates.isEmpty {
                self.close(tr("没有发现录音豆。请断开飞书和其他客户端，将豆放回有电的充电舱再取出，然后重试。", "No recorder found. Disconnect other clients, return the recorder to its charged case and take it out before retrying."))
            }
        }
    }

    private func addConnected(_ manager: CBCentralManager) {
        for device in manager.retrieveConnectedPeripherals(withServices:[service]) {
            offer(device, name:device.name, detail:tr("Mac 已连接", "Connected to Mac"))
        }
    }

    private func offer(_ peripheral: CBPeripheral, name: String?, detail: String) {
        guard let popup = names, picker != nil,
              !candidates.contains(where: { $0.identifier == peripheral.identifier }) else { return }
        if candidates.isEmpty { popup.removeAllItems() }
        candidates.append(peripheral)
        let label = name.flatMap { $0.isEmpty ? nil : String($0.prefix(26)) } ?? "D3200"
        popup.addItem(withTitle:"\(label) · \(peripheral.identifier.uuidString.suffix(6))   \(detail)")
        popup.isEnabled = true
        picker?.buttons.first?.isEnabled = true
    }

    func centralManager(_ manager: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String:Any], rssi RSSI:NSNumber) {
        let name = advertisementData[CBAdvertisementDataLocalNameKey] as? String
        let services = (advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID] ?? [])
            + (advertisementData[CBAdvertisementDataOverflowServiceUUIDsKey] as? [CBUUID] ?? [])
        let match = [name, peripheral.name].compactMap { $0?.lowercased() }.contains {
            $0.contains("soundcore work") || $0.contains("d3200") || $0.contains("安克录音豆")
        }
        guard services.contains(service) || match else { return }
        offer(peripheral, name:name ?? peripheral.name, detail:"\(RSSI) dBm")
    }
    func centralManager(_ manager: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        if peripheral === selected { close(tr("未能连接录音豆", "Could not connect to recorder")) }
    }
    func centralManager(_ manager: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        if peripheral === selected { close() }
    }
    func centralManager(_ manager: CBCentralManager, didConnect peripheral: CBPeripheral) {
        guard peripheral === selected else { return }
        peripheral.discoverServices([service])
    }
    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard peripheral === selected else { return }
        guard error == nil, let profile = peripheral.services?.first(where:{$0.uuid == service}) else { return close(tr("未找到录音豆服务", "Recorder service not found")) }
        peripheral.discoverCharacteristics([write,notify], for:profile)
    }
    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard peripheral === selected else { return }
        let attrs = service.characteristics ?? []
        guard error == nil, let tx = attrs.first(where:{$0.uuid == write}), let rx = attrs.first(where:{$0.uuid == notify}) else {
            return close(tr("未找到录音豆数据通道", "Recorder channel not found"))
        }
        channel = tx
        peripheral.setNotifyValue(true, for:rx)
    }
    func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        guard peripheral === selected, characteristic.uuid == notify else { return }
        guard error == nil, characteristic.isNotifying else { return close(tr("蓝牙通知通道不可用", "Bluetooth notifications unavailable")) }
        ready = true
        let reply = waiting
        waiting = nil
        reply?(["name":peripheral.name ?? "D3200", "id":peripheral.identifier.uuidString, "session":session],nil)
    }
    func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
        guard peripheral === selected, characteristic.uuid == write else { return }
        let reply = writeReply
        writeReply = nil
        reply?(error == nil ? true : nil,error?.localizedDescription)
    }
    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard peripheral === selected, characteristic.uuid == notify, ready else { return }
        guard error == nil, let bytes = characteristic.value else { return close(tr("蓝牙读取失败", "Bluetooth read failed")) }
        // The JS PacketBuffer owns frame boundaries. Batch consecutive BLE fragments for WK IPC.
        let schedule = incoming.isEmpty
        incoming.append(bytes)
        guard schedule else { return }
        let generation = session
        DispatchQueue.main.asyncAfter(deadline:.now()+0.02) { [weak self] in
            guard let self, self.ready, self.session == generation else { return }
            let data = self.incoming.base64EncodedString()
            self.incoming.removeAll(keepingCapacity:true)
            self.view?.evaluateJavaScript("window.beanNotification(\(generation),'\(data)')")
        }
    }
}
