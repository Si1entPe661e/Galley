// 绘制应用图标：swift scripts/icon.swift <输出目录.iconset>
import AppKit

let out = CommandLine.arguments[1]
try! FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)

func draw(_ px: Int) -> Data {
  let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
    isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  let u = CGFloat(px) / 1024
  let cg = NSGraphicsContext.current!.cgContext
  cg.scaleBy(x: u, y: u)
  let body = NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 190, yRadius: 190)
  cg.saveGState()
  cg.setShadow(offset: CGSize(width: 0, height: -10 * u), blur: 24 * u, color: NSColor.black.withAlphaComponent(0.28).cgColor)
  NSColor.white.setFill()
  body.fill()
  cg.restoreGState()
  NSGradient(starting: NSColor(white: 1, alpha: 1), ending: NSColor(srgbRed: 0.93, green: 0.93, blue: 0.95, alpha: 1))!.draw(in: body, angle: -90)
  func bar(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ c: NSColor) {
    c.setFill()
    NSBezierPath(roundedRect: NSRect(x: x, y: y, width: w, height: 46), xRadius: 23, yRadius: 23).fill()
  }
  let ink = NSColor(srgbRed: 0.72, green: 0.72, blue: 0.75, alpha: 1)
  let red = NSColor(srgbRed: 0.87, green: 0.2, blue: 0.16, alpha: 1)
  bar(280, 714, 464, ink)
  bar(280, 264, 330, ink)
  let frame = NSBezierPath(roundedRect: NSRect(x: 226, y: 380, width: 572, height: 264), xRadius: 74, yRadius: 74)
  red.withAlphaComponent(0.1).setFill()
  frame.fill()
  red.setStroke()
  frame.lineWidth = 34
  frame.stroke()
  bar(302, 536, 420, red)
  bar(302, 442, 262, red)
  NSGraphicsContext.restoreGraphicsState()
  return rep.representation(using: .png, properties: [:])!
}
for size in [16, 32, 128, 256, 512] {
  try! draw(size).write(to: URL(fileURLWithPath: "\(out)/icon_\(size)x\(size).png"))
  try! draw(size * 2).write(to: URL(fileURLWithPath: "\(out)/icon_\(size)x\(size)@2x.png"))
}
