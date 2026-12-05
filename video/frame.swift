// Saves one frame of a video as PNG, to check the encoded MP4 itself.
//   frame <video.mp4> <seconds> <out.png>
import AVFoundation
import Foundation
import ImageIO
import UniformTypeIdentifiers

let a = CommandLine.arguments
guard a.count == 4, let secs = Double(a[2]) else { print("usage: frame <video.mp4> <seconds> <out.png>"); exit(1) }
let gen = AVAssetImageGenerator(asset: AVURLAsset(url: URL(fileURLWithPath: a[1])))
gen.requestedTimeToleranceBefore = .zero
gen.requestedTimeToleranceAfter = .zero
do {
  let img = try gen.copyCGImage(at: CMTime(seconds: secs, preferredTimescale: 600), actualTime: nil)
  let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: a[3]) as CFURL, UTType.png.identifier as CFString, 1, nil)!
  CGImageDestinationAddImage(dest, img, nil)
  guard CGImageDestinationFinalize(dest) else { print("could not write \(a[3])"); exit(1) }
  print("wrote \(a[3]) (\(img.width)x\(img.height))")
} catch { print("failed: \(error)"); exit(1) }
