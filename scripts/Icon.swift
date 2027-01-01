// Render the same local vector artwork used by the FreeBean window at every Dock size.
import AppKit

let dst = URL(fileURLWithPath: CommandLine.arguments[1])
guard let source = NSImage(contentsOfFile: "ui/FreeBean.svg") else { fatalError("Cannot load FreeBean.svg") }
func icon(_ size: Int) -> Data {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes:nil, pixelsWide:size, pixelsHigh:size, bitsPerSample:8,
        samplesPerPixel:4, hasAlpha:true, isPlanar:false, colorSpaceName:.deviceRGB, bytesPerRow:0, bitsPerPixel:0)!
    let ctx = NSGraphicsContext(bitmapImageRep:bitmap)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = ctx
    ctx.imageInterpolation = .high
    let shadow = NSShadow()
    shadow.shadowBlurRadius = CGFloat(size) * 0.021
    shadow.shadowOffset = NSSize(width:0, height:-CGFloat(size)*0.012)
    shadow.shadowColor = NSColor.black.withAlphaComponent(0.26)
    shadow.set()
    source.draw(in:NSRect(x:0,y:0,width:size,height:size))
    NSGraphicsContext.restoreGraphicsState()
    return bitmap.representation(using:.png, properties:[:])!
}
for size in [16,32,128,256,512] {
    for scale in [1,2] {
        let name="icon_\(size)x\(size)" + (scale == 2 ? "@2x" : "") + ".png"
        try icon(size*scale).write(to:dst.appendingPathComponent(name))
    }
}
