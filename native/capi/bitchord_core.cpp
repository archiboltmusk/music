#include "bitchord_core.h"
#include "loopmix/loop_mix_renderer.h"

#include <algorithm>
#include <cmath>

struct BitChordLoopMixRef {
  bitchord::loopmix::Renderer renderer;
  explicit BitChordLoopMixRef(int sampleRate) : renderer(sampleRate) {}
};

extern "C" {

const char* bitchord_core_version(void) {
  return "1.0.0-native";
}

double bitchord_eq_preamp_linear(const double* bands, int32_t count, int32_t enabled) {
  if (!enabled || !bands || count <= 0) return 1.0;
  double maxBoost = 0.0;
  for (int32_t i = 0; i < count; ++i) {
    if (bands[i] > maxBoost) maxBoost = bands[i];
  }
  return maxBoost > 0.0 ? std::pow(10.0, -maxBoost / 20.0) : 1.0;
}

BitChordLoopMixHandle bitchord_loopmix_create(int32_t sample_rate) {
  const int sr = sample_rate > 0 ? sample_rate : 44100;
  return new BitChordLoopMixRef(sr);
}

void bitchord_loopmix_destroy(BitChordLoopMixHandle handle) {
  delete handle;
}

void bitchord_loopmix_prepare(BitChordLoopMixHandle handle) {
  if (!handle) return;
  handle->renderer.prepare();
}

int64_t bitchord_loopmix_first_frame(BitChordLoopMixHandle handle) {
  if (!handle) return 0;
  return handle->renderer.firstFrame();
}

void bitchord_loopmix_render(BitChordLoopMixHandle handle, int64_t frame, float* interleaved, int32_t frames) {
  if (!handle || !interleaved || frames <= 0) return;
  handle->renderer.render(frame, interleaved, frames);
}

}
