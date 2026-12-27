// 把系统图标导出为蒙版，由 symbols.mjs 调用。加图标前先查 SF Symbols 里的说明：标着只能指代某个 Apple 产品或功能的不能用。
import AppKit

let names = [
  "sidebar.left", "sidebar.right", "folder", "doc.text", "plus", "minus", "arrow.up", "checkmark", "xmark",
  "stop.fill", "trash", "dice", "square.and.arrow.up", "gearshape", "chevron.down", "chevron.left",
  "chevron.right", "character.cursor.ibeam", "rectangle.dashed", "arrow.clockwise", "exclamationmark.triangle",
  "ellipsis", "chevron.up.chevron.down", "arrow.turn.left.up", "photo", "tablecells", "curlybraces",
  "doc.plaintext", "doc.zipper", "doc", "bubble.left", "square.and.pencil", "clock.arrow.circlepath", "terminal",
  "magnifyingglass", "puzzlepiece.extension", "house", "doc.on.doc", "chevron.up",
  "circle.lefthalf.filled", "sun.max", "moon", "lock", "lock.open", "rectangle.stack", "note.text", "questionmark.circle",
  "highlighter", "underline", "strikethrough", "arrow.uturn.backward", "arrow.uturn.forward",
  "paintpalette", "internaldrive", "list.bullet.rectangle",
  "character.bubble", "text.bubble",
]
let scale: CGFloat = 4
var out: [String: [String: Any]] = [:]
for name in names {
  let config = NSImage.SymbolConfiguration(pointSize: 16, weight: .medium)
  guard let image = NSImage(systemSymbolName: name, accessibilityDescription: nil)?.withSymbolConfiguration(config) else {
    FileHandle.standardError.write("missing \(name)\n".data(using: .utf8)!)
    exit(1)
  }
  let size = image.size
  let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: Int(ceil(size.width * scale)), pixelsHigh: Int(ceil(size.height * scale)),
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
    bytesPerRow: 0, bitsPerPixel: 0)!
  rep.size = size
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  image.draw(in: NSRect(origin: .zero, size: size))
  NSGraphicsContext.restoreGraphicsState()
  let png = rep.representation(using: .png, properties: [:])!
  out[name] = ["w": size.width, "h": size.height, "d": png.base64EncodedString()]
}
let data = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
print(String(data: data, encoding: .utf8)!)
