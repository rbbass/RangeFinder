import SwiftUI

struct ScanResult {
    var lines: [String]
    var file: URL?
}

#if canImport(RoomPlan)
import RoomPlan

enum RoomScan {
    static var problem: String? {
        RoomCaptureSession.isSupported ? nil : "RoomPlan is present, but this device does not support it."
    }
}

/// RoomPlan requires its view delegate to support NSCoding, though it is never archived here.
@objc(RoomScanCoordinator)
final class RoomScanCoordinator: NSObject, RoomCaptureViewDelegate {
    var finished: ((ScanResult) -> Void)?
    var stopped = false

    override init() { super.init() }
    required init?(coder: NSCoder) { super.init() }
    func encode(with coder: NSCoder) {}

    func captureView(shouldPresent roomDataForProcessing: CapturedRoomData, error: Error?) -> Bool {
        if let error = error { report(ScanResult(lines: ["Scan failed: \(error.localizedDescription)"], file: nil)) }
        return error == nil
    }

    func captureView(didPresent processedResult: CapturedRoom, error: Error?) {
        if let error = error {
            report(ScanResult(lines: ["Processing failed: \(error.localizedDescription)"], file: nil))
            return
        }
        let room = processedResult
        var lines = ["\(room.walls.count) walls, \(room.doors.count) doors, \(room.windows.count) windows, "
            + "\(room.objects.count) objects"]
        for (index, wall) in room.walls.enumerated() {
            lines.append(String(format: "Wall %d: %.2f m wide, %.2f m high",
                                index + 1, Double(wall.dimensions.x), Double(wall.dimensions.y)))
        }
        var file: URL?
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("Room-\(UUID().uuidString).usdz")
        do {
            try room.export(to: url)
            file = url
        } catch {
            lines.append("3D export failed: \(error.localizedDescription)")
        }
        report(ScanResult(lines: lines, file: file))
    }

    private func report(_ result: ScanResult) {
        DispatchQueue.main.async { self.finished?(result) }
    }
}

struct RoomScanView: UIViewRepresentable {
    var stop: Bool
    var finished: (ScanResult) -> Void

    func makeCoordinator() -> RoomScanCoordinator { RoomScanCoordinator() }

    func makeUIView(context: Context) -> RoomCaptureView {
        let view = RoomCaptureView(frame: .zero)
        context.coordinator.finished = finished
        view.delegate = context.coordinator
        view.captureSession.run(configuration: RoomCaptureSession.Configuration())
        return view
    }

    func updateUIView(_ view: RoomCaptureView, context: Context) {
        context.coordinator.finished = finished
        if stop && !context.coordinator.stopped {
            context.coordinator.stopped = true
            view.captureSession.stop()
        }
    }

    static func dismantleUIView(_ view: RoomCaptureView, coordinator: RoomScanCoordinator) {
        coordinator.finished = nil
        if !coordinator.stopped { view.captureSession.stop() }
    }
}
#else
enum RoomScan {
    static var problem: String? { "RoomPlan is not included in this version of Swift Playground." }
}

struct RoomScanView: View {
    var stop: Bool
    var finished: (ScanResult) -> Void
    var body: some View { Text("RoomPlan is not available.") }
}
#endif
