import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { crearPulidorLocal, PAQUETES, MODELO } from '../src/main/pulidorLocal.js';

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const ZIP = Buffer.from('zip-falso-de-llama');
const GGUF = Buffer.from('modelo-falso');

const catalogo = {
  paquetes: {
    cpu: { id: 'cpu', nombre: 'CPU', detalle: 'x', capasGpu: 0, motor: { archivo: 'llama.zip', url: 'https://ejemplo.test/llama.zip', sha256: sha(ZIP), bytes: ZIP.length } },
  },
  modelo: { nombre: 'Falso', archivo: 'm.gguf', url: 'https://ejemplo.test/m.gguf', sha256: sha(GGUF), bytes: GGUF.length },
};

const respuesta = (buf) => new Response(buf, { status: 200, headers: { 'content-length': String(buf.length) } });

let dir;
let peticiones;
let procesos;
let listo;

function crearFetch({ zip = ZIP, contenido = '<think>x</think>Hola, mundo.' } = {}) {
  return async (url, opciones = {}) => {
    peticiones.push({ url, opciones });
    if (url.endsWith('llama.zip')) return respuesta(zip);
    if (url.endsWith('m.gguf')) return respuesta(GGUF);
    if (url.endsWith('/health')) {
      if (!listo) throw new Error('conexión rechazada');
      return new Response('{"status":"ok"}', { status: 200 });
    }
    if (url.endsWith('/v1/chat/completions')) return new Response(JSON.stringify({ choices: [{ message: { content: contenido } }] }), { status: 200 });
    throw new Error(`URL inesperada: ${url}`);
  };
}

function lanzarFalso({ saleAlArrancar = null } = {}) {
  return (exe, args) => {
    const p = new EventEmitter();
    p.pid = 777;
    p.exe = exe;
    p.args = args;
    p.kill = () => { p.killed = true; listo = false; setImmediate(() => p.emit('exit', 0)); };
    procesos.push(p);
    if (saleAlArrancar !== null) setImmediate(() => p.emit('exit', saleAlArrancar));
    else listo = true;
    return p;
  };
}

const extraerFalso = async (_zip, destino) => {
  fs.mkdirSync(destino, { recursive: true });
  fs.writeFileSync(path.join(destino, 'llama-server.exe'), 'exe');
};

function crear(extra = {}) {
  return crearPulidorLocal({
    dir, catalogo, fetchFn: crearFetch(), extraer: extraerFalso, lanzar: lanzarFalso(),
    elegirPuerto: async () => 6060, limpiarHuerfano: async () => {}, ...extra,
  });
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulidor-'));
  peticiones = [];
  procesos = [];
  listo = false;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('pulidorLocal', () => {
  it('el catálogo real tiene huellas SHA-256 y solo descarga de GitHub y Hugging Face', () => {
    for (const p of Object.values(PAQUETES)) {
      expect(p.motor.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(p.motor.url).toMatch(/^https:\/\/github\.com\/ggml-org\/llama\.cpp\/releases\/download\/b\d+\//);
    }
    expect(MODELO.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(MODELO.url).toMatch(/^https:\/\/huggingface\.co\/.+\/resolve\/[0-9a-f]{40}\//);
  });

  it('instala, arranca en 127.0.0.1 y pule quitando el bloque <think>', async () => {
    const p = crear();
    const e = await p.instalar('cpu');
    expect(e.error).toBe(null);
    expect(p.instalado()).toBe(true);
    const r = await p.pulir({ texto: 'eh hola mundo', instruccionSistema: 'SYS', cierre: 'FIN' });
    expect(r).toBe('Hola, mundo.');
    const args = procesos[0].args;
    expect(args[args.indexOf('--host') + 1]).toBe('127.0.0.1');
    expect(args[args.indexOf('-ngl') + 1]).toBe('0');
    const chat = peticiones.find((x) => x.url.endsWith('/v1/chat/completions'));
    const cuerpo = JSON.parse(chat.opciones.body);
    expect(cuerpo.messages[1].content).toBe('<dictado>\neh hola mundo\n</dictado>\n\nFIN');
  });

  it('no usa un archivo cuya huella no coincide', async () => {
    const p = crear({ fetchFn: crearFetch({ zip: Buffer.from('alterado') }) });
    const e = await p.instalar('cpu');
    expect(e.error).toMatch(/huella/);
    expect(p.instalado()).toBe(false);
  });

  it('recuerda la instalación entre arranques y se puede quitar', async () => {
    await crear().instalar('cpu');
    const otra = crear();
    expect(otra.instalado()).toBe(true);
    await otra.quitar();
    expect(otra.instalado()).toBe(false);
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('explica si falta Visual C++ al arrancar', async () => {
    const p = crear({ lanzar: lanzarFalso({ saleAlArrancar: 3221225781 }) });
    await p.instalar('cpu');
    await expect(p.pulir({ texto: 'x', instruccionSistema: 'S' })).rejects.toThrow(/Visual C\+\+/);
  });

  it('sin instalar falla con tipo sin-instalar', async () => {
    await expect(crear().pulir({ texto: 'x', instruccionSistema: 'S' })).rejects.toMatchObject({ tipo: 'sin-instalar' });
  });
});
