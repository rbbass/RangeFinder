import Combine
import CoreBluetooth
import Foundation

/// Talks to the Stabila LD 250 BT, which uses the Leica DISTO Bluetooth service.
/// Core Bluetooth calls back on the main queue, so published values are safe for SwiftUI.
final class Laser: NSObject, ObservableObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    static let service = CBUUID(string: "3AB10100-F831-4395-B29D-570977D5BF94")
    static let distance = CBUUID(string: "3AB10101-F831-4395-B29D-570977D5BF94")
    static let command = CBUUID(string: "3AB10109-F831-4395-B29D-570977D5BF94")

    @Published var status = "Not connected"
    @Published var metres: Double?
    @Published var ready = false
    @Published var active = false
    @Published var log: [String] = []

    private var central: CBCentralManager?
    private var peripheral: CBPeripheral?
    private var commandCharacteristic: CBCharacteristic?

    func connect() {
        active = true
        if let central = central {
            startScan(central)
        } else {
            // Creating the manager triggers the Bluetooth permission prompt.
            central = CBCentralManager(delegate: self, queue: .main)
        }
    }

    func disconnect() {
        active = false
        central?.stopScan()
        if let peripheral = peripheral { central?.cancelPeripheralConnection(peripheral) }
        reset("Not connected")
    }

    func measure() {
        guard let peripheral = peripheral, let characteristic = commandCharacteristic else { return }
        peripheral.writeValue(Data("g".utf8), for: characteristic, type: .withoutResponse)
        note("Sent measure command")
    }

    func note(_ text: String) {
        log.append(text)
        if log.count > 200 { log.removeFirst() }
    }

    private func reset(_ text: String) {
        peripheral = nil
        commandCharacteristic = nil
        ready = false
        status = text
        note(text)
    }

    private func startScan(_ central: CBCentralManager) {
        guard active, central.state == .poweredOn, peripheral == nil else { return }
        status = "Looking for the laser…"
        central.scanForPeripherals(withServices: nil)
    }

    // MARK: Finding and connecting

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        switch central.state {
        case .poweredOn: startScan(central)
        case .unauthorized: reset("Bluetooth permission was refused. Allow it in Settings.")
        case .poweredOff: reset("Bluetooth is off on this iPad.")
        case .unsupported: reset("Bluetooth is not available here.")
        default: break
        }
    }

    func centralManager(_ central: CBCentralManager, didDiscover found: CBPeripheral,
                        advertisementData: [String: Any], rssi RSSI: NSNumber) {
        let name = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? found.name ?? ""
        let services = (advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID]) ?? []
        guard peripheral == nil,
              name.lowercased().hasPrefix("stabila") || services.contains(Laser.service) else { return }
        central.stopScan()
        peripheral = found
        found.delegate = self
        status = "Connecting…"
        central.connect(found)
    }

    func centralManager(_ central: CBCentralManager, didConnect connected: CBPeripheral) {
        connected.discoverServices([Laser.service])
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect failed: CBPeripheral, error: Error?) {
        reset("Could not connect: \(error?.localizedDescription ?? "unknown error")")
        active = false
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral lost: CBPeripheral, error: Error?) {
        guard lost.identifier == peripheral?.identifier else { return }
        reset("Laser disconnected")
        active = false
    }

    // MARK: Reading

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard let service = peripheral.services?.first(where: { $0.uuid == Laser.service }) else {
            status = "Connected, but the distance service was not found."
            note(status)
            return
        }
        peripheral.discoverCharacteristics([Laser.distance, Laser.command], for: service)
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        for characteristic in service.characteristics ?? [] {
            if characteristic.uuid == Laser.distance { peripheral.setNotifyValue(true, for: characteristic) }
            if characteristic.uuid == Laser.command { commandCharacteristic = characteristic }
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic,
                    error: Error?) {
        if let error = error {
            status = "Could not listen for readings: \(error.localizedDescription)"
        } else if characteristic.isNotifying {
            ready = commandCharacteristic != nil
            status = "Connected"
        }
        note(status)
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard characteristic.uuid == Laser.distance, let data = characteristic.value, data.count >= 4 else { return }
        // Little-endian 32-bit float, in metres.
        let bits = data.prefix(4).reversed().reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
        let value = Double(Float(bitPattern: bits))
        guard value.isFinite, value > 0, value < 200 else {
            note("Ignored a reading that was not a distance")
            return
        }
        metres = value
        note(String(format: "Reading: %.4f m", value))
    }
}
