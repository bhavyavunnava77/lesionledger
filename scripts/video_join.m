// Builds an H.264 MP4 from JPEG frames named by their time in milliseconds, then adds an audio track.
// usage: join <framesDir> <out.mp4> [audio.m4a]      (LL_BITRATE=bits per second, default 2200000)
#import <AVFoundation/AVFoundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    if (argc < 3) { fprintf(stderr, "usage: join frames out.mp4 [audio]\n"); return 2; }
    NSString *dir = @(argv[1]);
    NSURL *outURL = [NSURL fileURLWithPath:@(argv[2])];
    NSURL *audioURL = argc > 3 ? [NSURL fileURLWithPath:@(argv[3])] : nil;
    const int W = 1600, H = 900;
    // About 2.2 Mbit/s keeps a 90-second screen recording near 25 MB; set LL_BITRATE to change it.
    const char *br = getenv("LL_BITRATE");
    const long bitrate = br ? atol(br) : 2200000;
    NSFileManager *fm = NSFileManager.defaultManager;
    NSArray<NSString *> *files = [[[fm contentsOfDirectoryAtPath:dir error:nil] filteredArrayUsingPredicate:[NSPredicate predicateWithFormat:@"self ENDSWITH '.jpg'"]] sortedArrayUsingSelector:@selector(compare:)];
    NSURL *silent = [[outURL URLByDeletingLastPathComponent] URLByAppendingPathComponent:[NSString stringWithFormat:@"silent-%d.mp4", getpid()]];
    [fm removeItemAtURL:silent error:nil];
    [fm removeItemAtURL:outURL error:nil];

    NSError *err = nil;
    AVAssetWriter *writer = [AVAssetWriter assetWriterWithURL:silent fileType:AVFileTypeMPEG4 error:&err];
    if (!writer) { fprintf(stderr, "writer: %s\n", err.description.UTF8String); return 1; }
    AVAssetWriterInput *input = [AVAssetWriterInput assetWriterInputWithMediaType:AVMediaTypeVideo outputSettings:@{
      AVVideoCodecKey: AVVideoCodecTypeH264, AVVideoWidthKey: @(W), AVVideoHeightKey: @(H),
      AVVideoCompressionPropertiesKey: @{ AVVideoAverageBitRateKey: @(bitrate), AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel, AVVideoMaxKeyFrameIntervalKey: @50 } }];
    input.expectsMediaDataInRealTime = NO;
    AVAssetWriterInputPixelBufferAdaptor *adaptor = [AVAssetWriterInputPixelBufferAdaptor assetWriterInputPixelBufferAdaptorWithAssetWriterInput:input sourcePixelBufferAttributes:@{
      (id)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_32ARGB), (id)kCVPixelBufferWidthKey: @(W), (id)kCVPixelBufferHeightKey: @(H) }];
    [writer addInput:input];
    if (![writer startWriting]) { fprintf(stderr, "start: %s\n", writer.error.description.UTF8String); return 1; }
    [writer startSessionAtSourceTime:kCMTimeZero];
    CGColorSpaceRef rgb = CGColorSpaceCreateDeviceRGB();
    long lastMs = 0; int n = 0;
    for (NSString *f in files) {
      @autoreleasepool {
        long ms = [[f stringByDeletingPathExtension] integerValue];
        CGImageSourceRef src = CGImageSourceCreateWithURL((__bridge CFURLRef)[NSURL fileURLWithPath:[dir stringByAppendingPathComponent:f]], NULL);
        if (!src) continue;
        CGImageRef img = CGImageSourceCreateImageAtIndex(src, 0, NULL);
        CFRelease(src);
        if (!img) continue;
        CVPixelBufferRef pb = NULL;
        CVPixelBufferPoolCreatePixelBuffer(NULL, adaptor.pixelBufferPool, &pb);
        if (pb) {
          CVPixelBufferLockBaseAddress(pb, 0);
          CGContextRef ctx = CGBitmapContextCreate(CVPixelBufferGetBaseAddress(pb), W, H, 8, CVPixelBufferGetBytesPerRow(pb), rgb, (CGBitmapInfo)kCGImageAlphaNoneSkipFirst);
          CGContextDrawImage(ctx, CGRectMake(0, 0, W, H), img);
          CGContextRelease(ctx);
          CVPixelBufferUnlockBaseAddress(pb, 0);
          while (!input.isReadyForMoreMediaData) usleep(2000);
          if ([adaptor appendPixelBuffer:pb withPresentationTime:CMTimeMake(ms, 1000)]) { lastMs = ms; n++; }
          CVPixelBufferRelease(pb);
        }
        CGImageRelease(img);
      }
    }
    CGColorSpaceRelease(rgb);
    [input markAsFinished];
    [writer endSessionAtSourceTime:CMTimeMake(lastMs + 40, 1000)];
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    [writer finishWritingWithCompletionHandler:^{ dispatch_semaphore_signal(done); }];
    dispatch_semaphore_wait(done, DISPATCH_TIME_FOREVER);
    if (writer.status != AVAssetWriterStatusCompleted) { fprintf(stderr, "video failed: %s\n", writer.error.description.UTF8String); return 1; }
    printf("video frames: %d, length: %.1f s\n", n, lastMs / 1000.0);

    if (!audioURL) { [fm moveItemAtURL:silent toURL:outURL error:nil]; return 0; }
    AVURLAsset *v = [AVURLAsset assetWithURL:silent], *a = [AVURLAsset assetWithURL:audioURL];
    AVMutableComposition *comp = [AVMutableComposition composition];
    AVAssetTrack *vt = [v tracksWithMediaType:AVMediaTypeVideo].firstObject, *at = [a tracksWithMediaType:AVMediaTypeAudio].firstObject;
    if (!vt || !at) { fprintf(stderr, "missing track (video %d, audio %d)\n", vt != nil, at != nil); return 1; }
    AVMutableCompositionTrack *cv = [comp addMutableTrackWithMediaType:AVMediaTypeVideo preferredTrackID:kCMPersistentTrackID_Invalid];
    [cv insertTimeRange:CMTimeRangeMake(kCMTimeZero, v.duration) ofTrack:vt atTime:kCMTimeZero error:&err];
    AVMutableCompositionTrack *ca = [comp addMutableTrackWithMediaType:AVMediaTypeAudio preferredTrackID:kCMPersistentTrackID_Invalid];
    [ca insertTimeRange:CMTimeRangeMake(kCMTimeZero, CMTimeMinimum(a.duration, v.duration)) ofTrack:at atTime:kCMTimeZero error:&err];
    AVAssetExportSession *ex = [AVAssetExportSession exportSessionWithAsset:comp presetName:AVAssetExportPresetPassthrough];
    ex.outputURL = outURL; ex.outputFileType = AVFileTypeMPEG4; ex.shouldOptimizeForNetworkUse = YES;
    dispatch_semaphore_t d2 = dispatch_semaphore_create(0);
    [ex exportAsynchronouslyWithCompletionHandler:^{ dispatch_semaphore_signal(d2); }];
    dispatch_semaphore_wait(d2, DISPATCH_TIME_FOREVER);
    if (ex.status != AVAssetExportSessionStatusCompleted) { fprintf(stderr, "export failed: %s\n", ex.error.description.UTF8String); return 1; }
    [fm removeItemAtURL:silent error:nil];
    printf("joined with audio: %s\n", outURL.lastPathComponent.UTF8String);
  }
  return 0;
}
