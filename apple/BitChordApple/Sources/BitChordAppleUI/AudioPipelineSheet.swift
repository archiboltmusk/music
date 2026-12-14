import BitChordCore
import SwiftUI

#if !os(watchOS)
public struct AudioPipelineSheet: View {
    @Bindable private var engine: BitChordAudioEngine
    @Environment(\.dismiss) private var dismiss

    public init(engine: BitChordAudioEngine) {
        self.engine = engine
    }

    public var body: some View {
        NavigationStack {
            Form {
                Section("Hardware & CoreAudio") {
                    LabeledContent("Output Device", value: engine.diagnostics.deviceName)
                    LabeledContent("Source Rate", value: "\(String(format: "%.1f", engine.diagnostics.sourceSampleRateHz / 1000)) kHz")
                    LabeledContent("Output Rate", value: "\(String(format: "%.1f", engine.diagnostics.outputSampleRateHz / 1000)) kHz")
                    LabeledContent("Bit-Exact", value: engine.diagnostics.bitExact ? "Yes (Zero SRC)" : "Resampled")

                    #if os(macOS)
                    Toggle(
                        "Exclusive DAC Mode (Hog)",
                        isOn: Binding(
                            get: { engine.exclusiveMode },
                            set: { _ = engine.setExclusiveMode($0) }
                        )
                    )
                    #endif
                }

                Section("DSP & AutoMix") {
                    Toggle(
                        "Binaural Crossfeed",
                        isOn: Binding(
                            get: { engine.crossfeed },
                            set: { engine.setCrossfeed($0) }
                        )
                    )

                    Picker(
                        "10-Band EQ Preset",
                        selection: Binding(
                            get: { engine.activeEQPreset.id },
                            set: { id in
                                switch id {
                                case EQPreset.airPodsPro2.id:
                                    engine.applyEQPreset(.airPodsPro2, enabled: true)
                                case EQPreset.airPodsMax.id:
                                    engine.applyEQPreset(.airPodsMax, enabled: true)
                                default:
                                    engine.applyEQPreset(.flat, enabled: false)
                                }
                            }
                        )
                    ) {
                        Text("Flat (Bypassed)").tag(EQPreset.flat.id)
                        Text(EQPreset.airPodsPro2.name).tag(EQPreset.airPodsPro2.id)
                        Text(EQPreset.airPodsMax.name).tag(EQPreset.airPodsMax.id)
                    }

                    LabeledContent("Preamp Headroom", value: String(format: "%.2f×", engine.diagnostics.preampLinear))
                    LabeledContent("Dual-Deck AutoMix", value: engine.isCrossfading ? "Crossfading" : "Standby (Deck \(engine.activeDeckIndex == 0 ? "A" : "B"))")
                }
            }
            .navigationTitle("Audio Pipeline")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        dismiss()
                    }
                }
            }
        }
        #if os(macOS)
        .frame(minWidth: 440, minHeight: 380)
        #endif
    }
}
#endif
