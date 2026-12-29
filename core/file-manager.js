const fs = require('fs');
const path = require('path');
const os = require('os');

const CHUNK_SIZE = 128 * 1024; // 128 KB chunks
const MAX_UPLOAD_BYTES = 512 * 1024 * 1024; // 512 MB safety cap

function getQuickLocations() {
  const home = os.homedir();
  const list = [
    { name: 'Inicio (Home)', path: home, isDir: true, isSpecial: true }
  ];
  const candidates = [
    ['Escritorio', 'Desktop'],
    ['Documentos', 'Documents'],
    ['Descargas', 'Downloads']
  ];
  for (const [label, folder] of candidates) {
    const p = path.join(home, folder);
    if (fs.existsSync(p)) {
      list.push({ name: label, path: p, isDir: true, isSpecial: true });
    }
  }
  if (process.platform === 'win32') {
    for (let code = 67; code <= 90; code++) {
      const drv = String.fromCharCode(code) + ':\\';
      try {
        if (fs.existsSync(drv)) {
          list.push({ name: 'Disco ' + drv.slice(0, 2), path: drv, isDir: true, isDrive: true });
        }
      } catch (_) {}
    }
  } else {
    list.push({ name: 'Raíz (/)', path: '/', isDir: true, isDrive: true });
  }
  return list;
}

function listDirectory(targetPath) {
  const raw = String(targetPath || '').trim();
  const shortcuts = getQuickLocations();
  if (!raw) {
    return {
      path: '',
      parent: '',
      shortcuts,
      entries: shortcuts
    };
  }

  const resolved = path.resolve(raw);
  const rawEntries = fs.readdirSync(resolved, { withFileTypes: true });
  const entries = [];

  for (const dirent of rawEntries) {
    const fullPath = path.join(resolved, dirent.name);
    let size = 0;
    let mtime = 0;
    let isDir = dirent.isDirectory();
    try {
      const st = fs.statSync(fullPath);
      isDir = st.isDirectory();
      size = isDir ? 0 : st.size;
      mtime = st.mtimeMs;
    } catch (_) {}

    entries.push({
      name: dirent.name,
      path: fullPath,
      isDir,
      size,
      mtime
    });
  }

  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  const parentDir = path.dirname(resolved);
  return {
    path: resolved,
    parent: parentDir === resolved ? '' : parentDir,
    shortcuts,
    entries: entries.slice(0, 800)
  };
}

function makeDirectory(parentPath, folderName) {
  const cleanName = String(folderName || '').replace(/[\\/:*?"<>|]/g, '').trim();
  if (!cleanName || cleanName === '.' || cleanName === '..') {
    throw new Error('Nombre de carpeta inválido.');
  }
  const dest = path.join(path.resolve(String(parentPath || os.homedir())), cleanName);
  fs.mkdirSync(dest, { recursive: true });
  return dest;
}

function deleteEntry(targetPath) {
  const resolved = path.resolve(String(targetPath || ''));
  if (!resolved || resolved.length <= 3) {
    throw new Error('No se permite eliminar una unidad o ruta raíz.');
  }
  const st = fs.statSync(resolved);
  if (st.isDirectory()) {
    fs.rmdirSync(resolved);
  } else {
    fs.unlinkSync(resolved);
  }
  return resolved;
}

function streamFileDownload(targetPath, transferId, sendFn) {
  const resolved = path.resolve(String(targetPath || ''));
  const st = fs.statSync(resolved);
  if (!st.isFile()) throw new Error('La ruta seleccionada no es un archivo.');

  const fileName = path.basename(resolved);
  const totalSize = st.size;
  const totalChunks = Math.max(1, Math.ceil(totalSize / CHUNK_SIZE));
  const fd = fs.openSync(resolved, 'r');

  sendFn({
    type: 'fs_download_meta',
    transferId,
    fileName,
    totalSize,
    totalChunks
  });

  let seq = 0;
  const buf = Buffer.allocUnsafe(CHUNK_SIZE);

  function pumpNext() {
    try {
      const bytesRead = fs.readSync(fd, buf, 0, CHUNK_SIZE, seq * CHUNK_SIZE);
      if (bytesRead <= 0) {
        fs.closeSync(fd);
        sendFn({ type: 'fs_download_end', transferId, fileName, totalSize });
        return;
      }
      sendFn({
        type: 'fs_download_chunk',
        transferId,
        seq,
        totalChunks,
        data: buf.slice(0, bytesRead).toString('base64')
      });
      seq++;
      if (seq * CHUNK_SIZE >= totalSize) {
        fs.closeSync(fd);
        sendFn({ type: 'fs_download_end', transferId, fileName, totalSize });
      } else {
        setTimeout(pumpNext, 8);
      }
    } catch (e) {
      try { fs.closeSync(fd); } catch (_) {}
      sendFn({ type: 'fs_error', transferId, error: 'Error leyendo archivo: ' + e.message });
    }
  }

  pumpNext();
}

function createUploadTracker() {
  const uploads = new Map();

  function start(transferId, destDir, fileName, totalSize) {
    if (totalSize > MAX_UPLOAD_BYTES) {
      throw new Error('El archivo excede el límite máximo permitido (512 MB).');
    }
    const safeName = path.basename(String(fileName || 'archivo')).replace(/[\\/:*?"<>|]/g, '_');
    const dir = path.resolve(String(destDir || os.homedir()));
    if (!fs.existsSync(dir)) throw new Error('Carpeta destino no existe.');
    const finalPath = path.join(dir, safeName);
    const partPath = finalPath + '.anypc.part';
    const ws = fs.createWriteStream(partPath);
    uploads.set(transferId, { ws, partPath, finalPath, received: 0, totalSize });
    return { finalPath, safeName };
  }

  function writeChunk(transferId, base64Data) {
    const rec = uploads.get(transferId);
    if (!rec) throw new Error('Transferencia no encontrada.');
    const chunk = Buffer.from(String(base64Data || ''), 'base64');
    rec.received += chunk.length;
    if (rec.received > MAX_UPLOAD_BYTES) {
      abort(transferId);
      throw new Error('Límite de tamaño de archivo excedido.');
    }
    rec.ws.write(chunk);
    return rec.received;
  }

  function finish(transferId) {
    const rec = uploads.get(transferId);
    if (!rec) throw new Error('Transferencia no encontrada.');
    uploads.delete(transferId);
    return new Promise((resolve, reject) => {
      rec.ws.end(() => {
        try {
          if (fs.existsSync(rec.finalPath)) fs.unlinkSync(rec.finalPath);
          fs.renameSync(rec.partPath, rec.finalPath);
          resolve({ path: rec.finalPath, size: rec.received });
        } catch (e) {
          reject(e);
        }
      });
    });
  }

  function abort(transferId) {
    const rec = uploads.get(transferId);
    if (!rec) return;
    uploads.delete(transferId);
    try { rec.ws.destroy(); } catch (_) {}
    try { if (fs.existsSync(rec.partPath)) fs.unlinkSync(rec.partPath); } catch (_) {}
  }

  function abortAll() {
    for (const id of Array.from(uploads.keys())) abort(id);
  }

  return { start, writeChunk, finish, abort, abortAll };
}

module.exports = {
  listDirectory,
  makeDirectory,
  deleteEntry,
  streamFileDownload,
  createUploadTracker
};
