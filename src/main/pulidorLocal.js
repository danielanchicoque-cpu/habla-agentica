// Pulido local: un modelo de lenguaje pequeño corriendo en este computador
// con llama.cpp, para limpiar el dictado sin internet. La app descarga
// llama-server y el modelo (con huella SHA-256 fija), deja el servidor en
// 127.0.0.1 con el modelo cargado y le manda cada texto por HTTP.
// Idea tomada de OpenWhispr (MIT), que también usa llama.cpp.
//
// Todo lo que toca el sistema llega por parámetros para poder probarlo sin
// descargar nada.

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { puertoLibre, extraerConTar, buscarArchivo, cerrarServidorHuerfano, descargarVerificado } = require('./descargas');
const { quitarPensamiento } = require('./groq');

const LLAMA_CPP = 'https://github.com/ggml-org/llama.cpp/releases/download/b12608';
// Commit fijo del repositorio del modelo: el archivo no puede cambiar.
const MODELO_HF = 'https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/a06e946bb6b655725eafa393f4a9745d460374c9';

const MODELO = {
  nombre: 'Qwen3 4B Instruct (Apache 2.0)',
  archivo: 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
  url: `${MODELO_HF}/Qwen3-4B-Instruct-2507-Q4_K_M.gguf`,
  sha256: '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597',
  bytes: 2497281120,
};

const PAQUETES = {
  vulkan: {
    id: 'vulkan',
    nombre: 'Con tarjeta gráfica (NVIDIA, AMD o Intel)',
    detalle: 'Usa tu tarjeta gráfica. Un par de segundos por dictado.',
    motor: {
      archivo: 'llama-b12608-bin-win-vulkan-x64.zip',
      url: `${LLAMA_CPP}/llama-b12608-bin-win-vulkan-x64.zip`,
      sha256: '75c1e94af11c41781c285014209733c630c39c4a2cb6d18d9b4228f8ce24ab62',
      bytes: 38853774,
    },
    capasGpu: 99,
  },
  cpu: {
    id: 'cpu',
    nombre: 'Solo procesador (cualquier computador)',
    detalle: 'Funciona en cualquier PC, pero puede tardar varios segundos por dictado.',
    motor: {
      archivo: 'llama-b12608-bin-win-cpu-x64.zip',
      url: `${LLAMA_CPP}/llama-b12608-bin-win-cpu-x64.zip`,
      sha256: '7f83ea573f23eb3233ccea0ef4dbcb6eb84aec4b558034e39f08270989f4c3c6',
      bytes: 25009019,
    },
    capasGpu: 0,
  },
};

const INACTIVO_MS = 30 * 60 * 1000;
const ESPERA_ARRANQUE_MS = 120 * 1000;
const TIMEOUT_PULIDO_MS = 60 * 1000;
const NOMBRE_SERVIDOR = /llama-server\.exe/i;

class ErrorPulidoLocal extends Error {
  constructor(tipo, mensaje) {
    super(mensaje || tipo);
    this.name = 'ErrorPulidoLocal';
    this.tipo = tipo; // sin-instalar | arranque | pulido
  }
}

function crearPulidorLocal({
  dir,
  fetchFn = fetch,
  extraer = extraerConTar,
  lanzar = spawn,
  elegirPuerto = puertoLibre,
  limpiarHuerfano = (rutaPid) => cerrarServidorHuerfano(rutaPid, NOMBRE_SERVIDOR),
  alCambiar = () => {},
  programar = setTimeout,
  cancelarProgramado = clearTimeout,
  inactivoMs = INACTIVO_MS,
  esperaArranqueMs = ESPERA_ARRANQUE_MS,
  catalogo = { paquetes: PAQUETES, modelo: MODELO },
}) {
  const rutaEstado = path.join(dir, 'estado.json');
  const rutaPid = path.join(dir, 'servidor.pid');
  const dirMotor = (id) => path.join(dir, 'motor', id);
  const rutaModelo = path.join(dir, 'modelos', catalogo.modelo.archivo);

  let instalado = null; // { variante }
  let instalando = null;
  let error = null;
  let servidor = null; // { proceso, puerto }
  let arrancando = null;
  let temporizador = null;

  try {
    const leido = JSON.parse(fs.readFileSync(rutaEstado, 'utf8'));
    if (leido && catalogo.paquetes[leido.variante]) instalado = { variante: leido.variante };
  } catch { /* sin instalar */ }

  const estado = () => ({
    instalado: !!instalado,
    variante: instalado ? instalado.variante : null,
    nombre: instalado ? catalogo.paquetes[instalado.variante].nombre : null,
    modelo: catalogo.modelo.nombre,
    instalando: !!instalando,
    etapa: instalando ? instalando.etapa : null,
    progreso: instalando ? instalando.progreso : 0,
    listo: !!servidor,
    error,
  });
  const avisar = () => alCambiar(estado());

  async function instalar(variante) {
    const paquete = catalogo.paquetes[variante];
    if (!paquete) throw new Error('Paquete desconocido');
    if (instalando) return estado();
    const control = new AbortController();
    instalando = { variante, etapa: 'motor', progreso: 0, abortar: () => control.abort() };
    error = null;
    avisar();
    try {
      const zip = path.join(dir, 'descargas', paquete.motor.archivo);
      const peso = paquete.motor.bytes + catalogo.modelo.bytes;
      const avance = (antes, parte) => (f) => { instalando.progreso = (antes + f * parte) / peso; avisar(); };
      await descargarVerificado({ ...paquete.motor, destino: zip }, avance(0, paquete.motor.bytes), control.signal, fetchFn);
      instalando.etapa = 'modelo';
      await descargarVerificado({ ...catalogo.modelo, destino: rutaModelo }, avance(paquete.motor.bytes, catalogo.modelo.bytes), control.signal, fetchFn);
      instalando.etapa = 'extrayendo';
      instalando.progreso = 1;
      avisar();
      await detener();
      fs.rmSync(dirMotor(variante), { recursive: true, force: true });
      await extraer(zip, dirMotor(variante));
      if (!buscarArchivo(dirMotor(variante), 'llama-server.exe')) throw new Error('El paquete descargado no trae llama-server.');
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

  function mensajeSalida(codigo) {
    if (codigo === 3221225781 || codigo === -1073741515) {
      return 'Al pulido local le falta "Microsoft Visual C++ Redistributable". Instálalo desde microsoft.com y reintenta.';
    }
    return `El pulido local se cerró al arrancar (código ${codigo}).`;
  }

  async function esperarServidor(puerto, proceso) {
    const limite = Date.now() + esperaArranqueMs;
    while (Date.now() < limite) {
      if (proceso.salio) throw new ErrorPulidoLocal('arranque', mensajeSalida(proceso.codigo));
      try {
        // /health responde 503 mientras carga el modelo y 200 cuando está listo.
        const r = await fetchFn(`http://127.0.0.1:${puerto}/health`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) return;
      } catch { /* todavía arrancando */ }
      await new Promise((res) => setTimeout(res, 250));
    }
    throw new ErrorPulidoLocal('arranque', 'El pulido local tardó demasiado en arrancar.');
  }

  async function iniciar() {
    if (!instalado) throw new ErrorPulidoLocal('sin-instalar', 'El pulido local no está instalado.');
    if (servidor) return servidor;
    if (arrancando) return arrancando;
    arrancando = (async () => {
      const paquete = catalogo.paquetes[instalado.variante];
      const exe = buscarArchivo(dirMotor(instalado.variante), 'llama-server.exe');
      if (!exe || !fs.existsSync(rutaModelo)) throw new ErrorPulidoLocal('sin-instalar', 'Faltan archivos del pulido local. Instálalo de nuevo en Ajustes.');
      await limpiarHuerfano(rutaPid);
      const puerto = await elegirPuerto();
      const args = ['-m', rutaModelo, '--host', '127.0.0.1', '--port', String(puerto), '-c', '4096', '-ngl', String(paquete.capasGpu), '--jinja', '--no-webui'];
      const proceso = lanzar(exe, args, { cwd: path.dirname(exe), windowsHide: true, stdio: 'ignore' });
      proceso.salio = false;
      if (proceso.pid) { try { fs.writeFileSync(rutaPid, String(proceso.pid)); } catch { /* solo se pierde la limpieza */ } }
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
    if (temporizador) { cancelarProgramado(temporizador); temporizador = null; }
    const s = servidor;
    servidor = null;
    if (s) {
      try { s.proceso.kill(); } catch { /* ya terminó */ }
      fs.rmSync(rutaPid, { force: true });
      avisar();
    }
  }

  function reiniciarTemporizador() {
    if (temporizador) cancelarProgramado(temporizador);
    temporizador = programar(() => { temporizador = null; detener(); }, inactivoMs);
    if (temporizador && temporizador.unref) temporizador.unref();
  }

  async function pedir(s, { texto, instruccionSistema, cierre, extra }) {
    const usuario = `<dictado>\n${texto}\n</dictado>${extra ? `\n\n${extra}` : ''}${cierre ? `\n\n${cierre}` : ''}`;
    const res = await fetchFn(`http://127.0.0.1:${s.puerto}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'system', content: instruccionSistema }, { role: 'user', content: usuario }],
        temperature: 0.2,
        max_tokens: 2048,
      }),
      signal: AbortSignal.timeout(TIMEOUT_PULIDO_MS),
    });
    if (!res.ok) throw new ErrorPulidoLocal('pulido', `El pulido local respondió ${res.status}.`);
    const json = await res.json();
    const salida = quitarPensamiento(json.choices?.[0]?.message?.content).replace(/<\/?dictado>/g, '').replace(/[ \t]+$/gm, '').trim();
    if (!salida) throw new ErrorPulidoLocal('pulido', 'El pulido local devolvió una respuesta vacía.');
    return salida;
  }

  // Mismas opciones que groq.pulir (texto, instrucción, cierre, extra).
  async function pulir(opciones) {
    let s = await iniciar();
    try {
      try {
        return await pedir(s, opciones);
      } catch (e) {
        if (e instanceof ErrorPulidoLocal) throw e;
        await detener(); // el servidor murió: se reinicia una vez
        s = await iniciar();
        return await pedir(s, opciones);
      }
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
    pulir,
    instalado: () => !!instalado,
    paquetes: () => Object.values(catalogo.paquetes).map((p) => ({
      id: p.id, nombre: p.nombre, detalle: p.detalle, megas: Math.round((p.motor.bytes + catalogo.modelo.bytes) / 1e6),
    })),
  };
}

module.exports = { crearPulidorLocal, ErrorPulidoLocal, PAQUETES: PAQUETES, MODELO };
