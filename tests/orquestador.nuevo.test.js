// Mejoras traídas de OpenWhispr: ventana destino, terminales, espacio final,
// traducir, asistente, pulido local y recuperación del audio.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crearOrquestador, conEspacioFinal } from '../src/main/orquestador.js';
import { crearAlmacen } from '../src/main/almacen.js';
import { copiaFabrica } from '../src/main/promptsFabrica.js';
import { ErrorGroq, MARCA_SOLO_MOSTRAR } from '../src/main/groq.js';

let dir;
let almacen;
let log;
let pegados;
let llamadasPulir;
let deps;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orq-nuevo-'));
  almacen = crearAlmacen(dir);
  almacen.escribir('prompts', copiaFabrica());
  almacen.escribir('diccionario', { palabras: [], snippets: [{ id: 's', frase: 'mi correo', texto: 'yo@correo.com' }] });
  almacen.escribir('ajustes', { silenciarAudio: false });
  log = [];
  pegados = [];
  llamadasPulir = [];
  let n = 0;
  deps = {
    almacen,
    dirAudios: path.join(dir, 'audios'),
    generarId: () => `id${++n}`,
    ahora: () => new Date('2026-12-03T12:00:00Z'),
    secretos: { obtenerKey: async () => 'gsk_k' },
    sistema: {
      procesoActivo: async () => 'chrome',
      ventanaActiva: async () => '4242',
      activarVentana: async (v) => { log.push(`activar:${v}`); return true; },
      silenciar: async () => {},
      restaurarAudio: async () => {},
    },
    pegador: {
      pegar: async (t, op = {}) => { log.push(`pegar${op.terminal ? ':terminal' : ''}`); pegados.push(t); },
      copiarSeleccion: async () => '',
    },
    pastilla: { enviar: () => {} },
    groq: {
      transcribir: async () => 'hola mundo',
      pulir: async (op) => { llamadasPulir.push(op); return 'Hola, mundo.'; },
    },
  };
});

const crear = (extra = {}) => crearOrquestador({ ...deps, ...extra });

async function dictar(o, modo = 'dictado', sesion) {
  o.iniciar(modo);
  await o.detener();
  o.recibirAudio(Buffer.from('audio'), 3, undefined, sesion);
  await o.colaVacia();
}

describe('espacio final', () => {
  it('agrega un espacio al final para que el próximo dictado no quede pegado', async () => {
    await dictar(crear());
    expect(pegados).toEqual(['Hola, mundo. ']);
  });
  it('no lo agrega a un snippet (puede ir en un campo de correo)', async () => {
    deps.groq.transcribir = async () => 'mi correo';
    await dictar(crear());
    expect(pegados).toEqual(['yo@correo.com']);
  });
  it('se puede apagar', async () => {
    almacen.escribir('ajustes', { espacioFinal: false });
    await dictar(crear());
    expect(pegados).toEqual(['Hola, mundo.']);
  });
  it('conEspacioFinal respeta saltos de línea y escrituras sin espacios', () => {
    expect(conEspacioFinal('- uno\n- dos\n')).toBe('- uno\n- dos\n');
    expect(conEspacioFinal('你好')).toBe('你好');
    expect(conEspacioFinal('')).toBe('');
  });
});

describe('ventana destino y terminales', () => {
  it('vuelve a activar la ventana donde empezó el dictado antes de pegar', async () => {
    await dictar(crear());
    expect(log).toEqual(['activar:4242', 'pegar']);
  });
  it('en una terminal pega con Ctrl+Shift+V y sin espacio final', async () => {
    deps.sistema.procesoActivo = async () => 'WindowsTerminal';
    await dictar(crear());
    expect(log).toContain('pegar:terminal');
    expect(pegados).toEqual(['Hola, mundo.']);
  });
});

describe('dictar traduciendo', () => {
  it('pide la traducción al idioma elegido', async () => {
    almacen.escribir('ajustes', { idiomaTraduccion: 'francés' });
    await dictar(crear(), 'traducir');
    expect(llamadasPulir[0].instruccionSistema).toContain('tradúcelo completo al francés');
    expect(llamadasPulir[0].cierre).toContain('francés');
    expect(almacen.leer('historial', [])[0]).toMatchObject({ promptUsado: 'traducir', modo: 'traducir' });
  });
  it('sin IA avisa en vez de pegar el texto sin traducir', async () => {
    deps.secretos.obtenerKey = async () => null;
    deps.motorLocal = { instalado: () => true, transcribir: async () => 'hello' };
    deps.aWav = async (a) => a;
    almacen.escribir('ajustes', { motorVoz: 'local' });
    const estados = [];
    const o = crear();
    o.on('estado', (e, t) => estados.push(`${e}:${t || ''}`));
    await dictar(o, 'traducir');
    expect(pegados).toEqual([]);
    expect(estados).toContain('error:Traducir necesita la IA de Groq');
  });
});

describe('asistente', () => {
  it('sin selección pega la respuesta de la IA en el cursor', async () => {
    deps.groq.pulir = async (op) => { llamadasPulir.push(op); return 'Aquí está el correo.'; };
    await dictar(crear(), 'asistente');
    expect(llamadasPulir[0].instruccionSistema).toContain('asistente de voz');
    expect(llamadasPulir[0].extra).toBe('');
    expect(pegados).toEqual(['Aquí está el correo. ']);
  });
  it('con selección la manda como contexto y reemplaza sin espacio extra', async () => {
    deps.pegador.copiarSeleccion = async () => 'texto viejo';
    deps.groq.pulir = async (op) => { llamadasPulir.push(op); return 'texto nuevo'; };
    await dictar(crear(), 'asistente');
    expect(llamadasPulir[0].extra).toBe('<seleccion>\ntexto viejo\n</seleccion>');
    expect(pegados).toEqual(['texto nuevo']);
  });
  it('una pregunta sobre la selección se muestra para copiar, no se pega encima', async () => {
    deps.pegador.copiarSeleccion = async () => 'texto';
    deps.groq.pulir = async () => `${MARCA_SOLO_MOSTRAR} Este texto habla de X.`;
    const copiar = [];
    await dictar(crear({ mostrarCopiar: (t) => copiar.push(t) }), 'asistente');
    expect(pegados).toEqual([]);
    expect(copiar).toEqual(['Este texto habla de X.']);
  });
  it('con captura usa el modelo con visión y, si falla, repite sin la imagen', async () => {
    almacen.escribir('ajustes', { capturaAsistente: true });
    deps.groq.pulir = async (op) => {
      llamadasPulir.push(op);
      if (op.imagen) throw new ErrorGroq('servidor');
      return 'Respuesta';
    };
    await dictar(crear({ capturarPantalla: async () => 'data:image/jpeg;base64,AAA' }), 'asistente');
    expect(llamadasPulir[0].modelo).toContain('llama-4');
    expect(llamadasPulir[1].imagen).toBeUndefined();
    expect(pegados).toEqual(['Respuesta ']);
  });
});

describe('pulido local', () => {
  const pulidorLocal = (respuesta = 'Hola desde local.') => ({ instalado: () => true, pulir: async () => respuesta });

  it('sin key pule en el computador si el pulido local está instalado', async () => {
    deps.secretos.obtenerKey = async () => null;
    deps.motorLocal = { instalado: () => true, transcribir: async () => 'hola' };
    deps.aWav = async (a) => a;
    almacen.escribir('ajustes', { motorVoz: 'local' });
    await dictar(crear({ pulidorLocal: pulidorLocal() }));
    expect(pegados).toEqual(['Hola desde local. ']);
    expect(almacen.leer('historial', [])[0].pulidoLocal).toBe(true);
  });
  it('si Groq falla, usa el pulido local como respaldo', async () => {
    deps.groq.pulir = async () => { throw new ErrorGroq('red'); };
    await dictar(crear({ pulidorLocal: pulidorLocal() }));
    expect(pegados).toEqual(['Hola desde local. ']);
  });
  it('con "pulir en este computador" activado no llama a Groq para pulir', async () => {
    almacen.escribir('ajustes', { pulirLocal: true });
    await dictar(crear({ pulidorLocal: pulidorLocal() }));
    expect(llamadasPulir).toEqual([]);
    expect(pegados).toEqual(['Hola desde local. ']);
  });
});

describe('respaldo del audio', () => {
  it('avisa cuando el dictado quedó guardado para borrar el respaldo', async () => {
    const procesados = [];
    await dictar(crear({ audioProcesado: (s) => procesados.push(s) }), 'dictado', 'sesion-1');
    expect(procesados).toEqual(['sesion-1']);
  });
  it('si algo inesperado falla, guarda el audio para reintentarlo', async () => {
    deps.groq.pulir = async () => 'ok';
    deps.sistema.activarVentana = async () => { throw new Error('boom'); };
    const procesados = [];
    await dictar(crear({ audioProcesado: (s) => procesados.push(s) }), 'dictado', 'sesion-2');
    const h = almacen.leer('historial', []);
    expect(h[0]).toMatchObject({ estado: 'error', audio: 'id1.webm' });
    expect(fs.existsSync(path.join(dir, 'audios', 'id1.webm'))).toBe(true);
    expect(procesados).toEqual(['sesion-2']);
  });
  it('recupera el audio que quedó tras un cierre inesperado', () => {
    const o = crear();
    expect(o.recuperarAudio(Buffer.from('audio'), 4)).toBe(true);
    const h = almacen.leer('historial', []);
    expect(h[0]).toMatchObject({ estado: 'error', motivo: 'Recuperado tras un cierre inesperado', duracionSeg: 4 });
    expect(o.recuperarAudio(Buffer.from('x'), 0.1)).toBe(false);
  });
});
