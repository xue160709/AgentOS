const fs = require('node:fs')

// Validate the actual executable, not just the host which ran Cargo.
// Supported release targets are the native macOS and Windows runner architectures.
function checkMemoryBinary(file, platform, arch) {
  if (!fs.lstatSync(file).isFile()) throw Error('Not a memory executable: ' + file)
  fs.accessSync(file, fs.constants.X_OK)
  const fd = fs.openSync(file, 'r')
  const buf = Buffer.alloc(4096)
  try {
    if (fs.readSync(fd, buf, 0, buf.length, 0) < 64) throw Error('Short executable: ' + file)
  } finally {
    fs.closeSync(fd)
  }
  let cpu
  if (platform === 'darwin' && buf.readUInt32LE() === 0xfeedfacf && buf.readUInt32LE(12) === 2) {
    cpu = { 0x100000c: 'arm64', 0x1000007: 'x64' }[buf.readUInt32LE(4)]
  } else if (platform === 'win32' && buf.readUInt16LE() === 0x5a4d) {
    const offset = buf.readUInt32LE(60)
    if (offset + 6 <= buf.length && buf.readUInt32LE(offset) === 0x4550) {
      cpu = { 0x8664: 'x64', 0xaa64: 'arm64' }[buf.readUInt16LE(offset + 4)]
    }
  } else if (platform === 'linux' && buf.readUInt32BE() === 0x7f454c46 && buf[4] === 2) {
    cpu = { 62: 'x64', 183: 'arm64' }[buf.readUInt16LE(18)]
  }
  if (!cpu || cpu !== arch)
    throw Error('Memory executable target mismatch, expected ' + platform + '/' + arch + ': ' + file)
}

module.exports = { checkMemoryBinary }
