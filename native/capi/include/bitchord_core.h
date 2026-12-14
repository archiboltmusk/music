#ifndef BITCHORD_CORE_H
#define BITCHORD_CORE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

const char* bitchord_core_version(void);

double bitchord_eq_preamp_linear(const double* bands, int32_t count, int32_t enabled);

typedef struct BitChordLoopMixRef* BitChordLoopMixHandle;

BitChordLoopMixHandle bitchord_loopmix_create(int32_t sample_rate);
void bitchord_loopmix_destroy(BitChordLoopMixHandle handle);
void bitchord_loopmix_prepare(BitChordLoopMixHandle handle);
int64_t bitchord_loopmix_first_frame(BitChordLoopMixHandle handle);
void bitchord_loopmix_render(BitChordLoopMixHandle handle, int64_t frame, float* interleaved, int32_t frames);

#ifdef __cplusplus
}
#endif

#endif
