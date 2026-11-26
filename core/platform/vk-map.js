// Virtual Key Code (Win32 / Browser keyCode) mapping for macOS CGKeyCode & Linux X11 keysyms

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

module.exports = {
  toMacKeyCode,
  toX11KeySym
};
