// Render a silver and blue recorder button and five waveform slots at each Dock size.
import AppKit

func rgb(_ n: Int) -> NSColor {
    return NSColor(srgbRed:CGFloat(n >> 16)/255,green:CGFloat(n >> 8 & 255)/255,blue:CGFloat(n & 255)/255,alpha:1)
}
func icon(_ size: Int) -> Data {
    let b = NSBitmapImageRep(bitmapDataPlanes:nil, pixelsWide:size,pixelsHigh:size,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
    let c = NSGraphicsContext(bitmapImageRep:b)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = c
    c.cgContext.scaleBy(x:CGFloat(size)/1024,y:CGFloat(size)/1024)
    let shape = NSBezierPath(roundedRect:NSRect(x:100,y:100,width:824,height:824),xRadius:191,yRadius:191)
    NSGraphicsContext.saveGraphicsState()
    let s = NSShadow()
    s.shadowColor = NSColor.black.withAlphaComponent(0.33)
    s.shadowBlurRadius = 25
    s.shadowOffset = NSSize(width:0,height:-14)
    s.set()
    rgb(0xE1E6EE).setFill()
    shape.fill()
    NSGraphicsContext.restoreGraphicsState()
    NSGradient(starting:rgb(0xFFFFFF),ending:rgb(0xD6E3FA))!.draw(in:shape, angle:-65)
    NSColor.white.withAlphaComponent(0.3).setStroke()
    shape.lineWidth = 4
    shape.stroke()
    let ring = NSBezierPath(ovalIn:NSRect(x:191,y:191,width:642,height:642))
    NSGradient(starting:rgb(0xC0D5FB),ending:rgb(0xFFFFFF))!.draw(in:ring, angle:-70)
    let disc = NSBezierPath(ovalIn:NSRect(x:204,y:204,width:616,height:616))
    NSGradient(starting:rgb(0x409AFF),ending:rgb(0x0053CA))!.draw(in:disc,angle:-80)
    for (i,h) in [105,262,158,338,89].enumerated() {
        let mark = NSBezierPath(roundedRect:NSRect(x:512+(i-2)*92-28,y:512-h/2,width:56,height:h),xRadius:28,yRadius:28)
        rgb(0xFFFFFF).setFill()
        mark.fill()
    }
    rgb(0xFFCC80).setFill()
    NSBezierPath(ovalIn:NSRect(x:645,y:585,width:75,height:75)).fill()
    NSGraphicsContext.restoreGraphicsState()
    return b.representation(using:.png,properties:[:])!
}
let dst = URL(fileURLWithPath:CommandLine.arguments[1])
for size in [16,32,128,256,512] {
    for scale in [1,2] {
        let name="icon_\(size)x\(size)" + (scale == 2 ? "@2x" : "") + ".png"
        try icon(size*scale).write(to:dst.appendingPathComponent(name))
    }
}
