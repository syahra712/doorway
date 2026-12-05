// Encodes a folder of numbered JPEG/PNG frames into an H.264 MP4 using macOS's own AVFoundation
// (no ffmpeg needed). Also prints a file's duration, size and codec.
//   encode encode <framesDir> <fps> <out.mp4> [bitsPerSecond, default 3000000]
//   encode probe <file.mp4>
//   encode mux <video.mp4> <audio.m4a> <out.mp4>     adds the narration track (no re-encode)
//   encode web <in.mp4> <out.mp4> <width> <height> <videoBitsPerSecond>   smaller copy for the web
import AVFoundation
import CoreGraphics
import Foundation
import ImageIO

let args = CommandLine.arguments
func fail(_ m: String) -> Never { FileHandle.standardError.write((m + "\n").data(using: .utf8)!); exit(1) }

if args.count == 3, args[1] == "probe" {
  let url = URL(fileURLWithPath: args[2])
  let asset = AVURLAsset(url: url)
  let sem = DispatchSemaphore(value: 0)
  Task {
    do {
      let dur = try await asset.load(.duration)
      let tracks = try await asset.loadTracks(withMediaType: .video)
      let size = (try FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.int64Value ?? 0
      var line = String(format: "duration %.2f s | size %.1f MB", CMTimeGetSeconds(dur), Double(size) / 1_048_576)
      if let t = tracks.first {
        let s = try await t.load(.naturalSize), fps = try await t.load(.nominalFrameRate), rate = try await t.load(.estimatedDataRate)
        let fmt = try await t.load(.formatDescriptions).first.map { CMFormatDescriptionGetMediaSubType($0) } ?? 0
        let codec = String(bytes: [UInt8(fmt >> 24 & 255), UInt8(fmt >> 16 & 255), UInt8(fmt >> 8 & 255), UInt8(fmt & 255)], encoding: .ascii) ?? "?"
        line += String(format: " | %dx%d | %.2f fps | codec %@ | %.1f Mbit/s", Int(s.width), Int(s.height), fps, codec, rate / 1_000_000)
      }
      line += (try await asset.loadTracks(withMediaType: .audio)).isEmpty ? " | no audio" : " | audio: yes"
      print(line)
    } catch { fail("probe failed: \(error)") }
    sem.signal()
  }
  sem.wait(); exit(0)
}

if args.count == 7, args[1] == "web" {
  // Smaller copy for the web: re-encodes the picture at a lower bitrate (and size), keeps the audio as it is.
  let src = AVURLAsset(url: URL(fileURLWithPath: args[2])), dst = URL(fileURLWithPath: args[3])
  guard let w = Int(args[4]), let h = Int(args[5]), let br = Int(args[6]) else { fail("web: width, height and bitrate must be numbers") }
  guard let vt = src.tracks(withMediaType: .video).first else { fail("web: no video track") }
  do {
    let reader = try AVAssetReader(asset: src)
    let vOut = AVAssetReaderTrackOutput(track: vt, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange])
    reader.add(vOut)
    try? FileManager.default.removeItem(at: dst)
    let writer = try AVAssetWriter(outputURL: dst, fileType: .mp4)
    let vIn = AVAssetWriterInput(mediaType: .video, outputSettings: [
      AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
      AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: br, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel, AVVideoMaxKeyFrameIntervalKey: 150],
    ])
    vIn.expectsMediaDataInRealTime = false
    writer.add(vIn)
    var pairs: [(AVAssetReaderTrackOutput, AVAssetWriterInput)] = [(vOut, vIn)]
    if let at = src.tracks(withMediaType: .audio).first {
      let aOut = AVAssetReaderTrackOutput(track: at, outputSettings: nil) // compressed samples, copied as they are
      reader.add(aOut)
      let aIn = AVAssetWriterInput(mediaType: .audio, outputSettings: nil, sourceFormatHint: (at.formatDescriptions.first as! CMFormatDescription))
      aIn.expectsMediaDataInRealTime = false
      writer.add(aIn)
      pairs.append((aOut, aIn))
    }
    writer.shouldOptimizeForNetworkUse = true // moov atom first, so it streams
    guard reader.startReading() else { fail("web: cannot read: \(String(describing: reader.error))") }
    guard writer.startWriting() else { fail("web: cannot write: \(String(describing: writer.error))") }
    writer.startSession(atSourceTime: .zero)
    let group = DispatchGroup()
    for (i, (out, inp)) in pairs.enumerated() {
      group.enter()
      inp.requestMediaDataWhenReady(on: DispatchQueue(label: "pump\(i)")) {
        while inp.isReadyForMoreMediaData {
          guard let sb = out.copyNextSampleBuffer() else { inp.markAsFinished(); group.leave(); return }
          if !inp.append(sb) { fail("web: append failed: \(String(describing: writer.error))") }
        }
      }
    }
    group.wait()
    let fin = DispatchSemaphore(value: 0)
    writer.finishWriting { fin.signal() }
    fin.wait()
    if writer.status != .completed { fail("web: failed: \(String(describing: writer.error))") }
    for f in (try? FileManager.default.contentsOfDirectory(at: dst.deletingLastPathComponent(), includingPropertiesForKeys: nil)) ?? [] where f.lastPathComponent.hasPrefix(dst.lastPathComponent + ".sb-") { try? FileManager.default.removeItem(at: f) }
    print("wrote \(dst.path)")
  } catch { fail("web: \(error)") }
  exit(0)
}

if args.count == 5, args[1] == "mux" {
  let v = AVURLAsset(url: URL(fileURLWithPath: args[2])), a = AVURLAsset(url: URL(fileURLWithPath: args[3])), dst = URL(fileURLWithPath: args[4])
  let sem = DispatchSemaphore(value: 0)
  Task {
    do {
      let comp = AVMutableComposition()
      guard let vt = try await v.loadTracks(withMediaType: .video).first, let at = try await a.loadTracks(withMediaType: .audio).first else { fail("mux: missing video or audio track") }
      let vd = try await v.load(.duration), ad = try await a.load(.duration)
      let cv = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
      let ca = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
      try cv.insertTimeRange(CMTimeRange(start: .zero, duration: vd), of: vt, at: .zero)
      try ca.insertTimeRange(CMTimeRange(start: .zero, duration: CMTimeMinimum(vd, ad)), of: at, at: .zero)
      try? FileManager.default.removeItem(at: dst)
      guard let ex = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetPassthrough) else { fail("mux: no export session") }
      ex.outputURL = dst; ex.outputFileType = .mp4; ex.shouldOptimizeForNetworkUse = true
      await ex.export()
      if ex.status != .completed { fail("mux failed: \(String(describing: ex.error))") }
      print("added narration -> \(dst.path)")
    } catch { fail("mux failed: \(error)") }
    sem.signal()
  }
  sem.wait(); exit(0)
}

guard args.count >= 5, args[1] == "encode", let fps = Int32(args[3]) else { fail("usage: encode encode <framesDir> <fps> <out.mp4> [bitsPerSecond] | encode probe <file.mp4>") }
let bitrate = args.count > 5 ? (Int(args[5]) ?? 3_000_000) : 3_000_000
let dir = URL(fileURLWithPath: args[2]), out = URL(fileURLWithPath: args[4])
let files = ((try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? [])
  .filter { ["jpg", "jpeg", "png"].contains($0.pathExtension.lowercased()) }.sorted { $0.lastPathComponent < $1.lastPathComponent }
guard !files.isEmpty else { fail("no frames in \(dir.path)") }
func load(_ u: URL) -> CGImage? { CGImageSourceCreateWithURL(u as CFURL, nil).flatMap { CGImageSourceCreateImageAtIndex($0, 0, nil) } }
guard let first = load(files[0]) else { fail("cannot read \(files[0].path)") }
let w = first.width, h = first.height

try? FileManager.default.removeItem(at: out)
let writer = try AVAssetWriter(outputURL: out, fileType: .mp4)
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
  AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
  AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: bitrate, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
                                    AVVideoMaxKeyFrameIntervalKey: Int(fps) * 2, AVVideoExpectedSourceFrameRateKey: Int(fps)],
])
input.expectsMediaDataInRealTime = false
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h])
writer.add(input)
writer.shouldOptimizeForNetworkUse = true // moov atom first, so the file streams when shared
guard writer.startWriting() else { fail("cannot start: \(String(describing: writer.error))") }
writer.startSession(atSourceTime: .zero)
let cs = CGColorSpace(name: CGColorSpace.sRGB)!

for (i, f) in files.enumerated() {
  autoreleasepool {
    guard let img = i == 0 ? first : load(f) else { fail("cannot read \(f.path)") }
    while !input.isReadyForMoreMediaData { usleep(2000) }
    var pb: CVPixelBuffer?
    CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &pb)
    guard let buf = pb else { fail("no pixel buffer") }
    CVPixelBufferLockBaseAddress(buf, [])
    let ctx = CGContext(data: CVPixelBufferGetBaseAddress(buf), width: w, height: h, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(buf),
                        space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    CVPixelBufferUnlockBaseAddress(buf, [])
    if !adaptor.append(buf, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: fps)) { fail("append failed at frame \(i): \(String(describing: writer.error))") }
  }
  if i % 600 == 0 { print("encoded \(i)/\(files.count)") }
}
input.markAsFinished()
writer.endSession(atSourceTime: CMTime(value: CMTimeValue(files.count), timescale: fps))
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()
if writer.status != .completed { fail("encode failed: \(String(describing: writer.error))") }
// AVAssetWriter can leave its "<name>.sb-…" scratch file next to the output; remove it.
let fm = FileManager.default
for f in (try? fm.contentsOfDirectory(at: out.deletingLastPathComponent(), includingPropertiesForKeys: nil)) ?? [] where f.lastPathComponent.hasPrefix(out.lastPathComponent + ".sb-") { try? fm.removeItem(at: f) }
print("wrote \(out.path) (\(files.count) frames at \(fps) fps)")
