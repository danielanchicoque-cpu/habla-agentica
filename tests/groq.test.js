import { describe, it, expect } from 'vitest';
import { transcribir, pulir, ErrorGroq, armarSistema, armarSistemaComando, quitarPensamiento, quitarSegmentosSinVoz, CIERRE_DICTADO } from '../src/main/groq.js';

const respuestaJson = (cuerpo, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } });

describe('transcribir', () => {
  it('manda el audio en multipart con idioma es y pistas', async () => {
    let llamada;
    const fetch = async (url, opts) => { llamada = { url, opts }; return respuestaJson({ text: ' hola ' }); };
    const texto = await transcribir({ audio: Buffer.from('abc'), key: 'k', modelo: 'whisper-large-v3-turbo', pistas: 'Avalom', fetch });
    expect(texto).toBe('hola');
    expect(llamada.url).toBe('https://api.groq.com/openai/v1/audio/transcriptions');
    expect(llamada.opts.headers.Authorization).toBe('Bearer k');
    const fd = llamada.opts.body;
    expect(fd.get('language')).toBe('es');
    expect(fd.get('model')).toBe('whisper-large-v3-turbo');
    expect(fd.get('prompt')).toBe('Avalom');
    expect(fd.get('file').name).toBe('audio.webm');
  });

  it('401 lanza ErrorGroq tipo key', async () => {
    const fetch = async () => respuestaJson({ error: {} }, 401);
    await expect(transcribir({ audio: Buffer.from('a'), key: 'k', modelo: 'm', pistas: '', fetch }))
      .rejects.toMatchObject({ name: 'ErrorGroq', tipo: 'key' });
  });

  it('un fallo de red lanza tipo red', async () => {
    const fetch = async () => { throw new TypeError('fetch failed'); };
    await expect(transcribir({ audio: Buffer.from('a'), key: 'k', modelo: 'm', pistas: '', fetch }))
      .rejects.toMatchObject({ tipo: 'red' });
  });
});

describe('pulir', () => {
  it('envía el texto entre <dictado> con reasoning_effort low', async () => {
    let cuerpo;
    const fetch = async (url, opts) => {
      expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
      cuerpo = JSON.parse(opts.body);
      return respuestaJson({ choices: [{ message: { content: 'Hola.' } }] });
    };
    const r = await pulir({ texto: 'eh hola', instruccionSistema: 'SYS', key: 'k', modelo: 'openai/gpt-oss-120b', fetch });
    expect(r).toBe('Hola.');
    expect(cuerpo.reasoning_effort).toBe('low');
    expect(cuerpo.temperature).toBe(0.2);
    expect(cuerpo.messages[0]).toEqual({ role: 'system', content: 'SYS' });
    expect(cuerpo.messages[1].content).toBe(`<dictado>\neh hola\n</dictado>\n\n${CIERRE_DICTADO}`);
  });

  it('no manda reasoning_effort a modelos que no razonan y adjunta la imagen', async () => {
    let cuerpo;
    const fetch = async (_url, opts) => { cuerpo = JSON.parse(opts.body); return respuestaJson({ choices: [{ message: { content: 'Listo' } }] }); };
    await pulir({ texto: 'qué ves', instruccionSistema: 'S', key: 'k', modelo: 'meta-llama/llama-4-scout-17b-16e-instruct', imagen: 'data:image/jpeg;base64,AAA', extra: '<seleccion>\nx\n</seleccion>', cierre: 'FIN', fetch });
    expect(cuerpo.reasoning_effort).toBeUndefined();
    expect(cuerpo.messages[1].content[0]).toEqual({ type: 'text', text: '<dictado>\nqué ves\n</dictado>\n\n<seleccion>\nx\n</seleccion>\n\nFIN' });
    expect(cuerpo.messages[1].content[1]).toEqual({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAA' } });
  });

  it('quita bloques <think> de la respuesta', async () => {
    const fetch = async () => respuestaJson({ choices: [{ message: { content: '<think>a<think>b</think></think>Hola.' } }] });
    expect(await pulir({ texto: 'x', instruccionSistema: 'S', key: 'k', modelo: 'qwen', fetch })).toBe('Hola.');
  });
});

describe('quitarPensamiento', () => {
  it('quita un <think> sin cerrar al final y cierres sueltos', () => {
    expect(quitarPensamiento('Hola.</think> mundo<think>pensando')).toBe('Hola. mundo');
  });
});

describe('quitarSegmentosSinVoz', () => {
  const seg = (text, no_speech_prob, avg_logprob) => ({ text, no_speech_prob, avg_logprob });
  it('quita el relleno de una pausa y deja la voz real', () => {
    const r = { text: ' Compra pan. Gracias por ver el video.', segments: [seg(' Compra pan.', 0.1, -0.3), seg(' Gracias por ver el video.', 0.9, -1.4)] };
    expect(quitarSegmentosSinVoz(r)).toBe('Compra pan.');
  });
  it('conserva voz baja con buen logprob aunque no_speech_prob sea alto', () => {
    expect(quitarSegmentosSinVoz({ text: 'Hola.', segments: [seg('Hola.', 0.8, -0.4)] })).toBe('Hola.');
  });
  it('devuelve el texto tal cual si los segmentos no lo reconstruyen', () => {
    expect(quitarSegmentosSinVoz({ text: 'Hola mundo', segments: [seg('Otra cosa', 0.9, -2)] })).toBe('Hola mundo');
  });
  it('sin segmentos devuelve el texto', () => {
    expect(quitarSegmentosSinVoz({ text: 'Hola' })).toBe('Hola');
  });

  it('quita las etiquetas <dictado> si el modelo las repite', async () => {
    const fetch = async () => respuestaJson({ choices: [{ message: { content: '<dictado>\nHola.\n</dictado>' } }] });
    expect(await pulir({ texto: 'x', instruccionSistema: 's', key: 'k', modelo: 'm', fetch })).toBe('Hola.');
  });

  it('quita los espacios sobrantes al final de cada línea', async () => {
    const fetch = async () => respuestaJson({ choices: [{ message: { content: '1. Uno.  \n2. Dos.   ' } }] });
    expect(await pulir({ texto: 'x', instruccionSistema: 's', key: 'k', modelo: 'm', fetch })).toBe('1. Uno.\n2. Dos.');
  });

  it('respuesta vacía lanza tipo vacio', async () => {
    const fetch = async () => respuestaJson({ choices: [{ message: { content: '  ' } }] });
    await expect(pulir({ texto: 'x', instruccionSistema: 's', key: 'k', modelo: 'm', fetch }))
      .rejects.toMatchObject({ tipo: 'vacio' });
  });

  it('un servidor colgado lanza tipo timeout', async () => {
    const fetch = (url, opts) => new Promise((_, rej) => {
      opts.signal.addEventListener('abort', () => rej(Object.assign(new Error('abort'), { name: 'AbortError' })));
    });
    await expect(pulir({ texto: 'x', instruccionSistema: 's', key: 'k', modelo: 'm', timeoutMs: 50, fetch }))
      .rejects.toMatchObject({ tipo: 'timeout' });
  });

  it('500 lanza tipo servidor', async () => {
    const fetch = async () => respuestaJson({}, 503);
    await expect(pulir({ texto: 'x', instruccionSistema: 's', key: 'k', modelo: 'm', fetch }))
      .rejects.toBeInstanceOf(ErrorGroq);
  });
});

describe('armar instrucciones', () => {
  it('une la base con el prompt de la app', () => {
    expect(armarSistema({ base: 'B' }, { texto: 'A' })).toBe('B\n\nA');
  });
  it('el sistema de comando contiene la orden', () => {
    expect(armarSistemaComando('más formal')).toContain('más formal');
  });
});
