#include <assert.h>
#include <string.h>
#include "video_codec_string.h"
#include "libavcodec/defs.h"

static void check(int profile, int level, uint8_t *data, int size, const char *expected)
{
    AVCodecParameters par = {
        .profile = profile, .level = level, .extradata = data, .extradata_size = size
    };
    char codec[32];
    set_avc_codec_string(codec, sizeof(codec), &par);
    assert(strcmp(codec, expected) == 0);
}

int main(void)
{
    uint8_t pps[] = {0, 0, 0, 1, 0x68, 0xce, 0x06};
    check(AV_PROFILE_H264_CONSTRAINED_BASELINE, 31, NULL, 0, "avc1.42401f");
    check(AV_PROFILE_H264_HIGH_10_INTRA, 40, pps, sizeof(pps), "avc1.6e1028");
    check(AV_PROFILE_H264_HIGH, 51, NULL, 0, "avc1.640033");
    check(AV_PROFILE_UNKNOWN, AV_LEVEL_UNKNOWN, NULL, 0, "avc1.420028");
    return 0;
}
