// Virtual Key Code (Win32 / Browser keyCode) mapping for macOS CGKeyCode & Linux X11/Wayland keysyms

const MAC_KEY_CODES = {
  8: 51,   // Backspace -> kVK_Delete
  9: 48,   // Tab -> kVK_Tab
  13: 36,  // Enter -> kVK_Return
  16: 56,  // Shift -> kVK_Shift
  17: 59,  // Ctrl -> kVK_Control
  18: 58,  // Alt -> kVK_Option
  20: 57,  // CapsLock
  27: 53,  // Escape -> kVK_Escape
  32: 49,  // Space -> kVK_Space
  33: 116, // PageUp
  34: 121, // PageDown
  35: 119, // End
  36: 115, // Home
  37: 123, // Left
  38: 126, // Up
  39: 124, // Right
  40: 125, // Down
  46: 117, // Forward Delete
  48: 29, 49: 18, 50: 19, 51: 20, 52: 21, 53: 23, 54: 22, 55: 26, 56: 28, 57: 25,
  65: 0, 66: 11, 67: 8, 68: 2, 69: 14, 70: 3, 71: 5, 72: 4, 73: 34, 74: 38,
  75: 40, 76: 37, 77: 46, 78: 45, 79: 31, 80: 35, 81: 12, 82: 15, 83: 1,
  84: 17, 85: 32, 86: 9, 87: 13, 88: 7, 89: 16, 90: 6,
  91: 55,  // Left Win/Meta -> kVK_Command
  92: 54,  // Right Win/Meta -> kVK_RightCommand
  112: 122, 113: 120, 114: 99, 115: 118, 116: 96, 117: 97,
  118: 98, 119: 100, 120: 101, 121: 109, 122: 103, 123: 111
};

const X11_KEYSYMS = {
  8: 'BackSpace',
  9: 'Tab',
  13: 'Return',
  16: 'Shift_L',
  17: 'Control_L',
  18: 'Alt_L',
  20: 'Caps_Lock',
  27: 'Escape',
  32: 'space',
  33: 'Prior',
  34: 'Next',
  35: 'End',
  36: 'Home',
  37: 'Left',
  38: 'Up',
  39: 'Right',
  40: 'Down',
  45: 'Insert',
  46: 'Delete',
  91: 'Super_L',
  92: 'Super_R',
  112: 'F1', 113: 'F2', 114: 'F3', 115: 'F4', 116: 'F5', 117: 'F6',
  118: 'F7', 119: 'F8', 120: 'F9', 121: 'F10', 122: 'F11', 123: 'F12'
};

// Standard X11/XKB numeric keysyms (for xdg-desktop-portal NotifyKeyboardKeysym on Wayland)
const X11_KEYSYM_CODES = {
  8: 0xff08,   // BackSpace
  9: 0xff09,   // Tab
  13: 0xff0d,  // Return
  16: 0xffe1,  // Shift_L
  17: 0xffe3,  // Control_L
  18: 0xffe9,  // Alt_L
  20: 0xffe5,  // Caps_Lock
  27: 0xff1b,  // Escape
  32: 0x0020,  // space
  33: 0xff55,  // Prior (PageUp)
  34: 0xff56,  // Next (PageDown)
  35: 0xff57,  // End
  36: 0xff50,  // Home
  37: 0xff51,  // Left
  38: 0xff52,  // Up
  39: 0xff53,  // Right
  40: 0xff54,  // Down
  45: 0xff63,  // Insert
  46: 0xffff,  // Delete
  91: 0xffeb,  // Super_L
  92: 0xffec,  // Super_R
  112: 0xffbe, 113: 0xffbf, 114: 0xffc0, 115: 0xffc1, 116: 0xffc2, 117: 0xffc3,
  118: 0xffc4, 119: 0xffc5, 120: 0xffc6, 121: 0xffc7, 122: 0xffc8, 123: 0xffc9,
  186: 0x003b, // semicolon ;
  187: 0x003d, // equal =
  188: 0x002c, // comma ,
  189: 0x002d, // minus -
  190: 0x002e, // period .
  191: 0x002f, // slash /
  192: 0x0060, // grave `
  219: 0x005b, // bracketleft [
  220: 0x005c, // backslash \
  221: 0x005d, // bracketright ]
  222: 0x0027  // apostrophe '
};

function toMacKeyCode(vk) {
  const code = Number(vk);
  return Object.prototype.hasOwnProperty.call(MAC_KEY_CODES, code) ? MAC_KEY_CODES[code] : null;
}

function toX11KeySym(vk) {
  const code = Number(vk);
  if (Object.prototype.hasOwnProperty.call(X11_KEYSYMS, code)) return X11_KEYSYMS[code];
  if (code >= 48 && code <= 57) return String.fromCharCode(code);
  if (code >= 65 && code <= 90) return String.fromCharCode(code).toLowerCase();
  return null;
}

function toX11KeySymCode(vk) {
  const code = Number(vk);
  if (Object.prototype.hasOwnProperty.call(X11_KEYSYM_CODES, code)) return X11_KEYSYM_CODES[code];
  if (code >= 48 && code <= 57) return code;        // '0'-'9' (0x0030-0x0039)
  if (code >= 65 && code <= 90) return code + 32;   // 'a'-'z' (0x0061-0x007a)
  return null;
}

module.exports = {
  toMacKeyCode,
  toX11KeySym,
  toX11KeySymCode
};
