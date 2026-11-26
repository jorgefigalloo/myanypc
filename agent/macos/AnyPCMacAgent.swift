import Foundation
import CoreGraphics
import AppKit

// AnyPC Enterprise Native macOS Capture & Input Agent (stdout NOVA protocol)
let mainDisplay = CGMainDisplayID()
var screenW = CGDisplayPixelsWide(mainDisplay)
var screenH = CGDisplayPixelsHigh(mainDisplay)

func emitStderr(_ msg: String) {
    if let data = (msg + "\n").data(using: .utf8) {
        FileHandle.standardError.write(data)
    }
}

func emitFrame(quality: Int) {
    screenW = CGDisplayPixelsWide(mainDisplay)
    screenH = CGDisplayPixelsHigh(mainDisplay)
    guard let image = CGDisplayCreateImage(mainDisplay) else { return }

    let rep = NSBitmapImageRep(cgImage: image)
    let factor = min(max(Double(quality) / 100.0, 0.1), 0.95)
    guard let jpegData = rep.representation(using: .jpeg, properties: [.compressionFactor: factor]) else { return }

    var header = Data(capacity: 16)
    header.append(contentsOf: [0x4E, 0x4F, 0x56, 0x41]) // "NOVA"
    var len = UInt32(jpegData.count).littleEndian
    var ts = Int64(Date().timeIntervalSince1970 * 1000.0).littleEndian
    withUnsafeBytes(of: &len) { header.append(contentsOf: $0) }
    withUnsafeBytes(of: &ts) { header.append(contentsOf: $0) }

    FileHandle.standardOutput.write(header)
    FileHandle.standardOutput.write(jpegData)
}

var curX: CGFloat = CGFloat(screenW) / 2.0
var curY: CGFloat = CGFloat(screenH) / 2.0

func postMouse(type: CGEventType, button: CGMouseButton, clickCount: Int64 = 1) {
    if let ev = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: CGPoint(x: curX, y: curY), mouseButton: button) {
        ev.setIntegerValueField(.mouseEventClickState, value: clickCount)
        ev.post(tap: .cghidEventTap)
    }
}

func macKeyFromVk(_ vk: Int) -> CGKeyCode? {
    let map: [Int: CGKeyCode] = [
        8: 51, 9: 48, 13: 36, 16: 56, 17: 59, 18: 58, 20: 57, 27: 53, 32: 49,
        33: 116, 34: 121, 35: 119, 36: 115, 37: 123, 38: 126, 39: 124, 40: 125, 46: 117,
        48: 29, 49: 18, 50: 19, 51: 20, 52: 21, 53: 23, 54: 22, 55: 26, 56: 28, 57: 25,
        65: 0, 66: 11, 67: 8, 68: 2, 69: 14, 70: 3, 71: 5, 72: 4, 73: 34, 74: 38,
        75: 40, 76: 37, 77: 46, 78: 45, 79: 31, 80: 35, 81: 12, 82: 15, 83: 1,
        84: 17, 85: 32, 86: 9, 87: 13, 88: 7, 89: 16, 90: 6,
        91: 55, 92: 54,
        112: 122, 113: 120, 114: 99, 115: 118, 116: 96, 117: 97, 118: 98, 119: 100,
        120: 101, 121: 109, 122: 103, 123: 111
    ]
    return map[vk]
}

func sendKey(_ code: CGKeyCode, down: Bool, flags: CGEventFlags = []) {
    if let ev = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down) {
        if !flags.isEmpty { ev.flags = flags }
        ev.post(tap: .cghidEventTap)
    }
}

func sendUnicodeText(_ text: String) {
    for scalar in text.utf16 {
        var ch = scalar
        if let down = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true) {
            down.keyboardSetUnicodeString(stringLength: 1, unicodeString: &ch)
            down.post(tap: .cghidEventTap)
        }
        if let up = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false) {
            up.keyboardSetUnicodeString(stringLength: 1, unicodeString: &ch)
            up.post(tap: .cghidEventTap)
        }
    }
}

func runShortcut(_ name: String) {
    switch name {
    case "ESC":
        sendKey(53, down: true); sendKey(53, down: false)
    case "ALTTAB":
        sendKey(48, down: true, flags: .maskCommand); sendKey(48, down: false, flags: .maskCommand)
    case "DESKTOP":
        sendKey(103, down: true); sendKey(103, down: false)
    case "LOCK":
        sendKey(12, down: true, flags: [.maskControl, .maskCommand]); sendKey(12, down: false, flags: [.maskControl, .maskCommand])
    case "TASKMGR":
        sendKey(53, down: true, flags: [.maskCommand, .maskAlternate]); sendKey(53, down: false, flags: [.maskCommand, .maskAlternate])
    default:
        break
    }
}

emitStderr("ANYPC_READY:\(screenW)x\(screenH)")

while let line = readLine(strippingNewline: true) {
    let parts = line.split(separator: " ", maxSplits: 3, omittingEmptySubsequences: true)
    if parts.isEmpty { continue }
    let cmd = String(parts[0])

    if cmd == "CAP" {
        let q = parts.count > 1 ? (Int(parts[1]) ?? 60) : 60
        emitFrame(quality: q)
    } else if cmd == "MOVE" && parts.count >= 3 {
        curX = CGFloat(Double(parts[1]) ?? Double(curX))
        curY = CGFloat(Double(parts[2]) ?? Double(curY))
        CGWarpMouseCursorPosition(CGPoint(x: curX, y: curY))
        postMouse(type: .mouseMoved, button: .left)
    } else if cmd == "MDOWN" {
        let btn = parts.count > 1 ? (Int(parts[1]) ?? 0) : 0
        if btn == 2 { postMouse(type: .rightMouseDown, button: .right) }
        else if btn == 1 { postMouse(type: .otherMouseDown, button: .center) }
        else { postMouse(type: .leftMouseDown, button: .left) }
    } else if cmd == "MUP" {
        let btn = parts.count > 1 ? (Int(parts[1]) ?? 0) : 0
        if btn == 2 { postMouse(type: .rightMouseUp, button: .right) }
        else if btn == 1 { postMouse(type: .otherMouseUp, button: .center) }
        else { postMouse(type: .leftMouseUp, button: .left) }
    } else if cmd == "CLICK" {
        let btn = parts.count > 1 ? (Int(parts[1]) ?? 0) : 0
        if parts.count >= 4 {
            curX = CGFloat(Double(parts[2]) ?? Double(curX))
            curY = CGFloat(Double(parts[3]) ?? Double(curY))
        }
        if btn == 2 {
            postMouse(type: .rightMouseDown, button: .right)
            postMouse(type: .rightMouseUp, button: .right)
        } else {
            postMouse(type: .leftMouseDown, button: .left)
            postMouse(type: .leftMouseUp, button: .left)
        }
    } else if cmd == "DBLCLICK" {
        if parts.count >= 3 {
            curX = CGFloat(Double(parts[1]) ?? Double(curX))
            curY = CGFloat(Double(parts[2]) ?? Double(curY))
        }
        postMouse(type: .leftMouseDown, button: .left, clickCount: 1)
        postMouse(type: .leftMouseUp, button: .left, clickCount: 1)
        postMouse(type: .leftMouseDown, button: .left, clickCount: 2)
        postMouse(type: .leftMouseUp, button: .left, clickCount: 2)
    } else if cmd == "WHEEL" && parts.count >= 2 {
        let delta = Int32(Double(parts[1]) ?? 0)
        let lines = Int32(delta > 0 ? 3 : (delta < 0 ? -3 : 0))
        if lines != 0, let ev = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: lines, wheel2: 0, wheel3: 0) {
            ev.post(tap: .cghidEventTap)
        }
    } else if cmd == "KDOWN" && parts.count >= 2 {
        if let vk = Int(parts[1]), let code = macKeyFromVk(vk) { sendKey(code, down: true) }
    } else if cmd == "KUP" && parts.count >= 2 {
        if let vk = Int(parts[1]), let code = macKeyFromVk(vk) { sendKey(code, down: false) }
    } else if cmd == "TEXT" && parts.count >= 2 {
        if let raw = Data(base64Encoded: String(parts[1])), let text = String(data: raw, encoding: .utf8) {
            sendUnicodeText(text)
        }
    } else if cmd == "SHORTCUT" && parts.count >= 2 {
        runShortcut(String(parts[1]).uppercased())
    }
}
