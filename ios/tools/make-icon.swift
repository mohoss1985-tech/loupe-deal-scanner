// Renders the Loupe app icon (1024 px, brass loupe on dark) and the launch mark, locally.
// Usage (from ios/):  swift tools/make-icon.swift
// Colours come from src/styles.css: --bg #120A0C, --brass #C9A24A, --brass-ink #E0BD68 / #8A6A1F, --wine #4A0F1C.
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

func rgb(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255, alpha: a)
}

func makeContext(_ size: Int) -> CGContext {
    let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                        space: CGColorSpace(name: CGColorSpace.sRGB)!,
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    // Flip so y grows downwards, like a drawing canvas.
    ctx.translateBy(x: 0, y: CGFloat(size)); ctx.scaleBy(x: 1, y: -1)
    return ctx
}

func save(_ ctx: CGContext, _ path: String) {
    let url = URL(fileURLWithPath: path)
    let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, ctx.makeImage()!, nil)
    precondition(CGImageDestinationFinalize(dest), "could not write \(path)")
    print("wrote \(path)")
}

/// Draws the loupe in a 1024-unit box.
func drawLoupe(_ ctx: CGContext, scale s: CGFloat) {
    ctx.saveGState(); ctx.scaleBy(x: s, y: s)
    let space = CGColorSpace(name: CGColorSpace.sRGB)!
    let c = CGPoint(x: 430, y: 430), r: CGFloat = 236, ring: CGFloat = 64

    // Handle: dark brass shaft with a lighter grip.
    let a = CGFloat.pi / 4
    let start = CGPoint(x: c.x + cos(a) * (r + ring * 0.3), y: c.y + sin(a) * (r + ring * 0.3))
    let end = CGPoint(x: 838, y: 838)
    ctx.setLineCap(.round)
    ctx.setStrokeColor(rgb(0x6E5418)); ctx.setLineWidth(118)
    ctx.move(to: start); ctx.addLine(to: end); ctx.strokePath()
    ctx.setStrokeColor(rgb(0xA8862F)); ctx.setLineWidth(82)
    let grip = CGPoint(x: start.x + (end.x - start.x) * 0.32, y: start.y + (end.y - start.y) * 0.32)
    ctx.move(to: grip); ctx.addLine(to: end); ctx.strokePath()

    // Lens: dark glass with a soft wine glow.
    let lens = CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2)
    ctx.saveGState(); ctx.addEllipse(in: lens); ctx.clip()
    let glass = CGGradient(colorsSpace: space, colors: [rgb(0x4A0F1C, 0.85), rgb(0x1D1114, 0.95)] as CFArray, locations: [0, 1])!
    ctx.drawRadialGradient(glass, startCenter: CGPoint(x: c.x - 60, y: c.y - 70), startRadius: 0,
                           endCenter: c, endRadius: r, options: [.drawsAfterEndLocation])
    // Highlight arc on the glass.
    ctx.setStrokeColor(rgb(0xF3ECE6, 0.28)); ctx.setLineWidth(26); ctx.setLineCap(.round)
    ctx.addArc(center: c, radius: r * 0.66, startAngle: .pi * 1.08, endAngle: .pi * 1.42, clockwise: false)
    ctx.strokePath()
    ctx.restoreGState()

    // Brass ring with a vertical gradient.
    ctx.saveGState()
    ctx.addEllipse(in: lens); ctx.setLineWidth(ring); ctx.replacePathWithStrokedPath(); ctx.clip()
    let brass = CGGradient(colorsSpace: space, colors: [rgb(0xF0D488), rgb(0xC9A24A), rgb(0x8A6A1F)] as CFArray, locations: [0, 0.5, 1])!
    ctx.drawLinearGradient(brass, start: CGPoint(x: c.x - r, y: c.y - r - ring), end: CGPoint(x: c.x + r, y: c.y + r + ring), options: [])
    ctx.restoreGState()
    ctx.restoreGState()
}

let fm = FileManager.default
let base = fm.currentDirectoryPath + "/Loupe/Assets.xcassets"

// App icon: opaque, full bleed (iOS applies the rounded mask).
let icon = makeContext(1024)
let bg = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB)!,
                    colors: [rgb(0x2E1419), rgb(0x120A0C), rgb(0x0B0607)] as CFArray, locations: [0, 0.6, 1])!
icon.drawRadialGradient(bg, startCenter: CGPoint(x: 430, y: 400), startRadius: 0,
                        endCenter: CGPoint(x: 512, y: 512), endRadius: 760, options: [.drawsAfterEndLocation])
icon.translateBy(x: 40, y: 40)
drawLoupe(icon, scale: 0.86)
save(icon, base + "/AppIcon.appiconset/AppIcon.png")

// Launch mark: transparent, 3x of a 120 pt square.
let mark = makeContext(360)
drawLoupe(mark, scale: 360.0 / 1024.0)
save(mark, base + "/LaunchMark.imageset/LaunchMark.png")
