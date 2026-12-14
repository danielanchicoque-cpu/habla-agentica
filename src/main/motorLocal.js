// Transcripción local con whisper.cpp: la app descarga el motor y un modelo
// (con huella SHA-256 fija, nada se ejecuta si no coincide), deja un servidor
// local con el modelo cargado y le manda cada audio por HTTP (127.0.0.1).
//
// Todo lo que toca el sistema (red, procesos, descomprimir, reloj) llega por
// parámetros para poder probarlo sin descargar nada.

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { puertoLibre, extraerConTar, buscarArchivo, cerrarServidorHuerfano, descargarVerificado: descargar } = require('./descargas');

const WHISPER_CPP = 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2';
// Commit fijo del repositorio de modelos: el archivo no puede cambiar de contenido.
const MODELOS_HF = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1';

// Parakeet (NVIDIA, licencia CC-BY-4.0) corre con sherpa-onnx. El modelo y
// el complemento de Node tienen huella SHA-256 fija, igual que whisper.cpp.
// Idea tomada de OpenWhispr (MIT), que también ofrece Parakeet.
const SHERPA_ONNX = '2.0.3';
const MODELO_PARAKEET = 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8';

const MODELOS = {
  parakeet: {
    archivo: `${MODELO_PARAKEET}.tar.bz2`,
    url: `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${MODELO_PARAKEET}.tar.bz2`,
    sha256: '1495e91b59d7fc53ddca91f3431758ec99f8fa253fdb0e1e851be0f72b14b0f9',
    bytes: 487211443,
    carpeta: MODELO_PARAKEET, // viene comprimido: se descomprime en modelos/
  },
  small: {
    archivo: 'ggml-small-q5_1.bin',
    url: `${MODELOS_HF}/ggml-small-q5_1.bin`,
    sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb',
    bytes: 190085487,
  },
  turbo: {
    archivo: 'ggml-large-v3-turbo-q5_0.bin',
    url: `${MODELOS_HF}/ggml-large-v3-turbo-q5_0.bin`,
    sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2',
    bytes: 574041195,
  },
};

const PAQUETES = {
  cpu: {
    id: 'cpu',
    nombre: 'Ligero (cualquier computador)',
    detalle: 'Funciona en cualquier PC. Tarda unos segundos por dictado.',
    motor: {
      archivo: 'whisper-bin-x64.zip',
      url: `${WHISPER_CPP}/whisper-bin-x64.zip`,
      sha256: '49dcc16de826f20bd53d44f947a1ae49dfa81f86cad67a64d80820cb192d674a',
      bytes: 8194445,
    },
    modelo: 'small',
  },
  cuda: {
    id: 'cuda',
    nombre: 'Rápido (tarjeta NVIDIA)',
    detalle: 'Usa tu tarjeta gráfica NVIDIA. Menos de medio segundo por dictado.',
    motor: {
      archivo: 'whisper-cublas-12.4.0-bin-x64.zip',
      url: `${WHISPER_CPP}/whisper-cublas-12.4.0-bin-x64.zip`,
      sha256: '443110ddaad70d4290ab2e77179e31cf712035bbc4fad56bb4519a90c917b39c',
      bytes: 670611449,
    },
    modelo: 'turbo',
  },
  parakeet: {
    id: 'parakeet',
    tipo: 'parakeet',
    nombre: 'Parakeet (rápido en cualquier computador)',
    detalle: 'Modelo de NVIDIA que entiende español. Menos de un segundo por dictado sin tarjeta gráfica (no usa tu diccionario como pista, pero sí lo aplica después).',
    // Complemento de Node de sherpa-onnx: el código JS y el binario de Windows.
    piezas: [
      {
        archivo: `sherpa-onnx-node-${SHERPA_ONNX}.tgz`,
        url: `https://registry.npmjs.org/sherpa-onnx-node/-/sherpa-onnx-node-${SHERPA_ONNX}.tgz`,
        sha256: 'aef90cc7c7923266e58e1f52405ac1967ea3a3a4478602301e3b9e3e683a1380',
        bytes: 15082,
        carpeta: path.join('node_modules', 'sherpa-onnx-node'),
      },
      {
        archivo: `sherpa-onnx-win-x64-${SHERPA_ONNX}.tgz`,
        url: `https://registry.npmjs.org/sherpa-onnx-win-x64/-/sherpa-onnx-win-x64-${SHERPA_ONNX}.tgz`,
        sha256: 'a965ef89c99381d99e0ae45e94021df6e2bd4db47f5cf97914dbde2507f32191',
        bytes: 8958589,
        carpeta: path.join('node_modules', 'sherpa-onnx-win-x64'),
      },
    ],
    modelo: 'parakeet',
  },
};

// Piezas que se descargan para un paquete (whisper.cpp trae una sola).
const piezasDe = (paquete) => paquete.piezas || [paquete.motor];
const bytesDe = (paquete) => piezasDe(paquete).reduce((n, p) => n + (p.bytes || 0), 0);

// WAV PCM de 16 bits (el que arma la pastilla) → muestras Float32 de -1 a 1.
function muestrasWav(wav) {
  const b = Buffer.isBuffer(wav) ? wav : Buffer.from(wav);
  if (b.length < 12 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('El audio no es un WAV válido.');
  let pos = 12;
  let hz = 16000;
  while (pos + 8 <= b.length) {
    const id = b.toString('ascii', pos, pos + 4);
    const tam = b.readUInt32LE(pos + 4);
    if (id === 'fmt ') hz = b.readUInt32LE(pos + 12);
    if (id === 'data') {
      const fin = Math.min(b.length, pos + 8 + tam);
      const n = Math.floor((fin - pos - 8) / 2);
      const muestras = new Float32Array(n);
      for (let i = 0; i < n; i++) muestras[i] = b.readInt16LE(pos + 8 + i * 2) / 32768;
      return { muestras, hz };
    }
    pos += 8 + tam + (tam % 2);
  }
  throw new Error('El WAV no trae audio.');
}

const INACTIVO_MS = 30 * 60 * 1000; // sin dictar este tiempo, se libera la memoria
const ESPERA_ARRANQUE_MS = 90 * 1000;
const TIMEOUT_TRANSCRIPCION_MS = 60 * 1000;

class ErrorLocal extends Error {
  constructor(tipo, mensaje) {
    super(mensaje || tipo);
    this.name = 'ErrorLocal';
    this.tipo = tipo; // sin-instalar | arranque | transcripcion
  }
}

// ¿Hay tarjeta NVIDIA? Sirve para recomendar el paquete rápido.
function detectarHardware({ ejecutar = execFile } = {}) {
  return new Promise((resolver) => {
    ejecutar('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 5000 }, (error, salida) => {
      if (error || !salida) { resolver({ nvidia: false, gpu: null, vramMB: 0 }); return; }
      const [nombre, memoria] = String(salida).split('\n')[0].split(',').map((s) => s.trim());
      const vramMB = Number(memoria) || 0;
      resolver({ nvidia: true, gpu: nombre || 'NVIDIA', vramMB });
    });
  });
}

function crearMotorLocal({
  dir,
  fetchFn = fetch,
  extraer = extraerConTar,
  lanzar = spawn,
  elegirPuerto = puertoLibre,
  limpiarHuerfano = (rutaPid) => cerrarServidorHuerfano(rutaPid, /whisper-server\.exe|sherpa-onnx-offline-websocket-server\.exe/i),
  alCambiar = () => {},
  programar = setTimeout,
  cancelarProgramado = clearTimeout,
  inactivoMs = INACTIVO_MS,
  hilos = 6,
  catalogo = { paquetes: PAQUETES, modelos: MODELOS },
  // Carga el complemento de sherpa-onnx instalado (para Parakeet).
  cargarSherpa = (dirInstalado) => require(path.join(dirInstalado, 'node_modules', 'sherpa-onnx-node')),
}) {
  const rutaEstado = path.join(dir, 'estado.json');
  const rutaPid = path.join(dir, 'servidor.pid');
  const dirMotor = (id) => path.join(dir, 'motor', id);
  const dirModelos = path.join(dir, 'modelos');

  let instalado = null; // { variante } o null
  let instalando = null; // { variante, etapa, progreso, abortar }
  let error = null;
  let servidor = null; // { proceso, puerto }
  let arrancando = null;
  let temporizadorInactivo = null;

  try {
    const leido = JSON.parse(fs.readFileSync(rutaEstado, 'utf8'));
    if (leido && catalogo.paquetes[leido.variante]) instalado = { variante: leido.variante };
  } catch { /* sin instalar */ }

  const estado = () => ({
    instalado: !!instalado,
    variante: instalado ? instalado.variante : null,
    nombre: instalado ? catalogo.paquetes[instalado.variante].nombre : null,
    instalando: !!instalando,
    etapa: instalando ? instalando.etapa : null,
    progreso: instalando ? instalando.progreso : 0,
    listo: !!servidor,
    error,
  });
  const avisar = () => alCambiar(estado());

  // ---------- descarga verificada ----------
  const descargarVerificado = (archivo, alProgreso, senal) => descargar(archivo, alProgreso, senal, fetchFn);

  async function instalar(variante) {
    const paquete = catalogo.paquetes[variante];
    if (!paquete) throw new Error('Paquete desconocido');
    if (instalando) return estado();
    const control = new AbortController();
    instalando = { variante, etapa: 'motor', progreso: 0, abortar: () => control.abort() };
    error = null;
    avisar();
    try {
      const modelo = catalogo.modelos[paquete.modelo];
      const piezas = piezasDe(paquete);
      const peso = bytesDe(paquete) + modelo.bytes;
      let hecho = 0;
      const avance = (parteBytes) => (f) => {
        instalando.progreso = Math.min(1, (hecho + f * parteBytes) / peso);
        avisar();
      };
      instalando.etapa = 'motor';
      for (const pieza of piezas) {
        await descargarVerificado({ ...pieza, destino: path.join(dir, 'descargas', pieza.archivo) }, avance(pieza.bytes || 0), control.signal);
        hecho += pieza.bytes || 0;
      }
      instalando.etapa = 'modelo';
      const archivoModelo = path.join(dirModelos, modelo.archivo);
      const modeloListo = modelo.carpeta && fs.existsSync(path.join(dirModelos, modelo.carpeta, 'tokens.txt'));
      if (!modeloListo) await descargarVerificado({ ...modelo, destino: archivoModelo }, avance(modelo.bytes), control.signal);
      instalando.etapa = 'extrayendo';
      instalando.progreso = 1;
      avisar();
      await detener();
      fs.rmSync(dirMotor(variante), { recursive: true, force: true });
      for (const pieza of piezas) {
        const archivo = path.join(dir, 'descargas', pieza.archivo);
        // Los paquetes de npm traen todo dentro de "package/": se quita ese nivel.
        if (pieza.carpeta) await extraer(archivo, path.join(dirMotor(variante), pieza.carpeta), { niveles: 1 });
        else await extraer(archivo, dirMotor(variante));
      }
      if (modelo.carpeta && !modeloListo) {
        await extraer(archivoModelo, dirModelos);
        fs.rmSync(archivoModelo, { force: true }); // ya descomprimido, ocupa medio giga
      }
      const esperado = paquete.tipo === 'parakeet' ? 'sherpa-onnx.node' : 'whisper-server.exe';
      if (!buscarArchivo(dirMotor(variante), esperado)) throw new Error(paquete.tipo === 'parakeet' ? 'El paquete descargado no trae el complemento esperado.' : 'El motor descargado no trae el servidor esperado.');
      fs.rmSync(path.join(dir, 'descargas'), { recursive: true, force: true });
      fs.writeFileSync(rutaEstado, JSON.stringify({ variante, instaladoEn: new Date().toISOString() }));
      instalado = { variante };
    } catch (e) {
      error = control.signal.aborted ? 'Instalación cancelada.' : e.message;
    } finally {
      instalando = null;
      avisar();
    }
    return estado();
  }

  function cancelarInstalacion() {
    if (instalando) instalando.abortar();
  }

  async function quitar() {
    cancelarInstalacion();
    await detener();
    fs.rmSync(dir, { recursive: true, force: true });
    instalado = null;
    error = null;
    avisar();
    return estado();
  }

  // ---------- servidor ----------
  // Parakeet: el modelo queda cargado en memoria (no hay proceso aparte) y
  // cada dictado se transcribe sin bloquear la app (decodeAsync).
  async function cargarParakeet(paquete) {
    const modelo = catalogo.modelos[paquete.modelo];
    const m = path.join(dirModelos, modelo.carpeta);
    const archivos = ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt'].map((a) => path.join(m, a));
    if (archivos.some((a) => !fs.existsSync(a))) throw new ErrorLocal('sin-instalar', 'Faltan archivos del modo local. Instálalo de nuevo en Ajustes.');
    let sherpa;
    try {
      sherpa = cargarSherpa(dirMotor(instalado.variante));
    } catch (e) {
      throw new ErrorLocal('arranque', /dll|module could not be found|especificado/i.test(e.message)
        ? 'Al motor local le falta "Microsoft Visual C++ Redistributable". Instálalo desde microsoft.com y reintenta.'
        : `El motor local no pudo cargar: ${e.message.slice(0, 160)}`);
    }
    const [encoder, decoder, joiner, tokens] = archivos;
    const reconocedor = await sherpa.OfflineRecognizer.createAsync({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: { transducer: { encoder, decoder, joiner }, tokens, numThreads: hilos, provider: 'cpu', modelType: 'nemo_transducer', debug: 0 },
    });
    return { tipo: 'parakeet', reconocedor };
  }

  function rutasInstaladas() {
    const paquete = catalogo.paquetes[instalado.variante];
    const exe = buscarArchivo(dirMotor(instalado.variante), 'whisper-server.exe');
    const modelo = path.join(dirModelos, catalogo.modelos[paquete.modelo].archivo);
    if (!exe || !fs.existsSync(modelo)) throw new ErrorLocal('sin-instalar', 'Faltan archivos del modo local. Instálalo de nuevo en Ajustes.');
    return { exe, modelo, gpu: paquete.id === 'cuda' };
  }

  async function esperarServidor(puerto, proceso) {
    const limite = Date.now() + ESPERA_ARRANQUE_MS;
    while (Date.now() < limite) {
      if (proceso.salio) throw new ErrorLocal('arranque', mensajeSalida(proceso.codigo));
      try {
        await fetchFn(`http://127.0.0.1:${puerto}/`, { signal: AbortSignal.timeout(2000) });
        return;
      } catch { /* todavía cargando el modelo */ }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new ErrorLocal('arranque', 'El motor local tardó demasiado en arrancar.');
  }

  function mensajeSalida(codigo) {
    // 0xC0000135: Windows no encontró una DLL (casi siempre el runtime de Visual C++).
    if (codigo === 3221225781 || codigo === -1073741515) {
      return 'Al motor local le falta "Microsoft Visual C++ Redistributable". Instálalo desde microsoft.com y reintenta.';
    }
    return `El motor local se cerró al arrancar (código ${codigo}).`;
  }

  async function iniciar() {
    if (!instalado) throw new ErrorLocal('sin-instalar', 'El modo local no está instalado. Instálalo en Ajustes.');
    if (servidor) return servidor;
    if (arrancando) return arrancando;
    arrancando = (async () => {
      const paquete = catalogo.paquetes[instalado.variante];
      if (paquete.tipo === 'parakeet') {
        servidor = await cargarParakeet(paquete);
        avisar();
        return servidor;
      }
      const { exe, modelo, gpu } = rutasInstaladas();
      await limpiarHuerfano(rutaPid);
      const puerto = await elegirPuerto();
      const args = ['-m', modelo, '-l', 'es', '-t', String(gpu ? 4 : hilos), '--host', '127.0.0.1', '--port', String(puerto), '-nt', '-sns'];
      const proceso = lanzar(exe, args, { cwd: path.dirname(exe), windowsHide: true, stdio: 'ignore' });
      proceso.salio = false;
      if (proceso.pid) { try { fs.writeFileSync(rutaPid, String(proceso.pid)); } catch { /* sin permiso: solo se pierde la limpieza */ } }
      proceso.on('error', () => { proceso.salio = true; proceso.codigo = -1; });
      proceso.on('exit', (codigo) => {
        proceso.salio = true;
        proceso.codigo = codigo;
        if (servidor && servidor.proceso === proceso) { servidor = null; avisar(); }
      });
      try {
        await esperarServidor(puerto, proceso);
      } catch (e) {
        try { proceso.kill(); } catch { /* ya terminó */ }
        throw e;
      }
      servidor = { proceso, puerto };
      avisar();
      return servidor;
    })();
    try {
      return await arrancando;
    } finally {
      arrancando = null;
    }
  }

  async function detener() {
    if (temporizadorInactivo) { cancelarProgramado(temporizadorInactivo); temporizadorInactivo = null; }
    const s = servidor;
    servidor = null;
    if (s) {
      if (s.proceso) {
        try { s.proceso.kill(); } catch { /* ya terminó */ }
        fs.rmSync(rutaPid, { force: true });
      }
      // Parakeet: soltar el reconocedor libera la memoria del modelo.
      avisar();
    }
  }

  function reiniciarTemporizador() {
    if (temporizadorInactivo) cancelarProgramado(temporizadorInactivo);
    temporizadorInactivo = programar(() => { temporizadorInactivo = null; detener(); }, inactivoMs);
    if (temporizadorInactivo && temporizadorInactivo.unref) temporizadorInactivo.unref();
  }

  // ---------- transcripción ----------
  async function pedirParakeet(s, wav) {
    const { muestras, hz } = muestrasWav(wav);
    const flujo = s.reconocedor.createStream();
    flujo.acceptWaveform({ sampleRate: hz, samples: muestras });
    await s.reconocedor.decodeAsync(flujo);
    return String(s.reconocedor.getResult(flujo).text || '').replace(/\s+/g, ' ').trim();
  }

  async function pedir(s, wav, pista, idioma) {
    if (s.tipo === 'parakeet') return pedirParakeet(s, wav);
    const form = new FormData();
    form.append('file', new Blob([wav], { type: 'audio/wav' }), 'audio.wav');
    form.append('response_format', 'json');
    form.append('language', idioma);
    form.append('temperature', '0.0');
    if (pista) form.append('prompt', pista);
    const res = await fetchFn(`http://127.0.0.1:${s.puerto}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(TIMEOUT_TRANSCRIPCION_MS) });
    if (!res.ok) throw new ErrorLocal('transcripcion', `El motor local respondió ${res.status}.`);
    const json = await res.json();
    if (json.error) throw new ErrorLocal('transcripcion', String(json.error).slice(0, 200));
    return String(json.text || '').replace(/\s+/g, ' ').trim();
  }

  async function transcribir({ wav, pista, idioma = 'es' }) {
    let s = await iniciar();
    try {
      try {
        return await pedir(s, wav, pista, idioma);
      } catch (e) {
        if (e instanceof ErrorLocal) throw e;
        // El servidor murió o dejó de contestar: se reinicia una vez.
        await detener();
        s = await iniciar();
        return await pedir(s, wav, pista, idioma);
      }
    } catch (e) {
      throw e instanceof ErrorLocal ? e : new ErrorLocal('transcripcion', `No se pudo transcribir en local: ${e.message}`);
    } finally {
      reiniciarTemporizador();
    }
  }

  return {
    estado,
    instalar,
    cancelarInstalacion,
    quitar,
    iniciar,
    detener,
    transcribir,
    instalado: () => !!instalado,
    paquetes: () => Object.values(catalogo.paquetes).map((p) => ({
      id: p.id,
      nombre: p.nombre,
      detalle: p.detalle,
      megas: Math.round((bytesDe(p) + catalogo.modelos[p.modelo].bytes) / 1e6),
    })),
  };
}

module.exports = { crearMotorLocal, detectarHardware, muestrasWav, ErrorLocal, PAQUETES, MODELOS };
