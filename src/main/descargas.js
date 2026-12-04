// Piezas compartidas por los motores locales (whisper.cpp, Parakeet y el
// pulido con llama.cpp): descarga con huella SHA-256 fija, descomprimir con
// el tar de Windows, buscar archivos, puertos libres y servidores huérfanos.

const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

function hashArchivo(ruta) {
  return new Promise((resolver, rechazar) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(ruta).on('data', (d) => h.update(d)).on('error', rechazar).on('end', () => resolver(h.digest('hex')));
  });
}

function puertoLibre() {
  return new Promise((resolver, rechazar) => {
    const s = net.createServer();
    s.on('error', rechazar);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolver(port));
    });
  });
}

// ¿Ya acepta conexiones el puerto? (para servidores que no hablan HTTP).
function puertoAbierto(puerto, timeoutMs = 1000) {
  return new Promise((resolver) => {
    const s = net.connect({ host: '127.0.0.1', port: puerto });
    const fin = (ok) => { s.destroy(); resolver(ok); };
    s.setTimeout(timeoutMs, () => fin(false));
    s.once('connect', () => fin(true));
    s.once('error', () => fin(false));
  });
}

// Descomprime con el tar que trae Windows 10 y 11 (entiende .zip y .tar.bz2).
// `niveles`: carpetas del principio de cada ruta que se quitan al extraer.
function extraerConTar(archivo, destino, { niveles = 0 } = {}) {
  return new Promise((resolver, rechazar) => {
    fs.mkdirSync(destino, { recursive: true });
    const args = ['-xf', archivo, '-C', destino];
    if (niveles) args.push(`--strip-components=${niveles}`);
    // Siempre el tar de Windows (bsdtar): entiende .zip, .tgz y .tar.bz2.
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    execFile(fs.existsSync(tar) ? tar : 'tar.exe', args, { windowsHide: true, maxBuffer: 1 << 20 }, (error, _salida, stderr) => {
      if (error) rechazar(new Error(`No se pudo descomprimir: ${(stderr || error.message).toString().slice(0, 200)}`));
      else resolver();
    });
  });
}

function buscarArchivo(dir, nombre) {
  if (!fs.existsSync(dir)) return null;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const ruta = path.join(dir, e.name);
    if (e.isDirectory()) {
      const r = buscarArchivo(ruta, nombre);
      if (r) return r;
    } else if (e.name.toLowerCase() === nombre.toLowerCase()) {
      return ruta;
    }
  }
  return null;
}

// Si la app se cerró a la fuerza, su servidor pudo quedar vivo ocupando la
// memoria. Solo se cierra el proceso si su nombre coincide con `nombreExe`.
function cerrarServidorHuerfano(rutaPid, nombreExe) {
  return new Promise((resolver) => {
    let pid;
    try { pid = Number(fs.readFileSync(rutaPid, 'utf8').trim()); } catch { resolver(); return; }
    fs.rmSync(rutaPid, { force: true });
    if (!Number.isInteger(pid) || pid <= 0) { resolver(); return; }
    execFile('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 5000 }, (error, salida) => {
      if (error || !nombreExe.test(String(salida))) { resolver(); return; }
      execFile('taskkill', ['/PID', String(pid), '/F'], { windowsHide: true, timeout: 5000 }, () => resolver());
    });
  });
}

// Descarga `url` a `destino` y verifica su SHA-256. Si no coincide, borra el
// archivo y falla: nada se ejecuta sin la huella esperada.
async function descargarVerificado({ url, destino, sha256, bytes }, alProgreso, senal, fetchFn = fetch) {
  if (fs.existsSync(destino) && (await hashArchivo(destino)) === sha256) { alProgreso(1); return; }
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  const parcial = `${destino}.parcial`;
  const res = await fetchFn(url, { signal: senal });
  if (!res.ok) throw new Error(`La descarga falló (código ${res.status}).`);
  const total = Number(res.headers.get('content-length')) || bytes;
  const h = crypto.createHash('sha256');
  let recibido = 0;
  const medir = new Transform({
    transform(trozo, _enc, listo) {
      h.update(trozo);
      recibido += trozo.length;
      alProgreso(Math.min(1, recibido / total));
      listo(null, trozo);
    },
  });
  try {
    await pipeline(Readable.fromWeb(res.body), medir, fs.createWriteStream(parcial));
  } catch (e) {
    fs.rmSync(parcial, { force: true });
    throw e;
  }
  if (h.digest('hex') !== sha256) {
    fs.rmSync(parcial, { force: true });
    throw new Error('El archivo descargado no coincide con la huella esperada, por seguridad no se usó.');
  }
  fs.renameSync(parcial, destino);
}

module.exports = { hashArchivo, puertoLibre, puertoAbierto, extraerConTar, buscarArchivo, cerrarServidorHuerfano, descargarVerificado };
