# Music — "Music Everywhere" Roadmap

The goal: **whenever you play music—on your desk, in your car, on smart speakers, or at a live pandal/event—it's always Music.**

## Phase 1: Flagship Desktop & Web *(Live)*
- Apple-grade macOS, Windows, Linux, and Web/PWA apps.
- Bit-perfect CoreAudio DAC output (`MusicAudioHelper`), beat-matched AutoMix, and `moodEngine`.
- Multi-provider word-synced lyrics with regional/Bangla LRCLIB priority.
- Core modules ready: `AudioVisualizer`, `karaokeFilter`, `vibeSearch`, and `webrtcRoom`.

## Phase 2: Car & Commute *(Android Auto + CarPlay)*
- **Android Auto**: Harden the existing `app/` Android Auto media library & voice search.
- **iOS & CarPlay**: Extend `apple/BitChordApple` (SwiftUI) to iOS/iPadOS and CarPlay templates.

## Phase 3: Voice & Smart Speakers *(Alexa, Siri, Home Assistant)*
- **Music Connect API**: Lightweight local/remote control API so Siri Shortcuts, Home Assistant, and an Alexa Skill can play/pause, skip, and cast to any running **Music** instance.

## Phase 4: Pandal & Event Mode *(Zero-Server Multi-Device Sync)*
- **P2P Sync (`webrtcRoom.ts`)**: Sync playback across multiple phones/laptops/speakers over local Wi-Fi or WebRTC with zero cloud server.
- **Event Lock**: PIN-protected queue, AutoMix beat-matching, and volume normalization for continuous event playback.
