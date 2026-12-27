import SwiftUI
import UIKit

struct ContentView: View {
    @StateObject private var laser = Laser()
    @State private var scanning = false
    @State private var result: ScanResult?
    @State private var copied = false

    var body: some View {
        NavigationStack {
            Form {
                Section("1. Laser") {
                    Text(laser.status)
                    Text(laser.metres.map { String(format: "%.3f m", $0) } ?? "No reading yet")
                        .font(.largeTitle.monospacedDigit().bold())
                    Button(laser.active ? "Disconnect" : "Connect") {
                        if laser.active { laser.disconnect() } else { laser.connect() }
                    }
                    Button("Measure") { laser.measure() }
                        .disabled(!laser.ready)
                }
                Section("2. Room scan") {
                    if let problem = RoomScan.problem {
                        Text(problem).foregroundStyle(.red)
                    } else {
                        Text("RoomPlan is available on this iPad.")
                        Button("Start scan") { scanning = true }
                    }
                    if let result = result {
                        ForEach(Array(result.lines.enumerated()), id: \.offset) { Text($0.element) }
                        if let file = result.file {
                            ShareLink("Share 3D model", item: file)
                        }
                    }
                }
                Section("3. Report") {
                    Button(copied ? "Copied" : "Copy report") {
                        UIPasteboard.general.string = report
                        copied = true
                    }
                }
            }
            .navigationTitle("RangeFinder Test")
        }
        .fullScreenCover(isPresented: $scanning) {
            ScanScreen(laser: laser) { result = $0; copied = false }
        }
    }

    private var report: String {
        let device = UIDevice.current
        return (["\(device.systemName) \(device.systemVersion)",
                 "RoomPlan: \(RoomScan.problem ?? "available")",
                 "Laser: \(laser.status)"]
            + (result?.lines ?? ["No scan yet"])
            + ["3D file: \(result?.file == nil ? "no" : "yes")", "--"]
            + laser.log).joined(separator: "\n")
    }
}

struct ScanScreen: View {
    @ObservedObject var laser: Laser
    var finished: (ScanResult) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var stop = false
    @State private var done = false

    var body: some View {
        ZStack(alignment: .bottom) {
            RoomScanView(stop: stop) { result in
                finished(result)
                stop = true
                done = true
            }
            .ignoresSafeArea()
            HStack(spacing: 12) {
                if !done { Button("Cancel") { dismiss() } }
                if laser.ready && !done {
                    Button("Measure") { laser.measure() }
                    if let metres = laser.metres { Text(String(format: "%.3f m", metres)).monospacedDigit() }
                }
                if done {
                    Button("Done") { dismiss() }
                } else {
                    Button(stop ? "Processing…" : "Finish scan") { stop = true }.disabled(stop)
                }
            }
            .buttonStyle(.borderedProminent)
            .padding()
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
            .padding(.bottom, 24)
        }
    }
}
