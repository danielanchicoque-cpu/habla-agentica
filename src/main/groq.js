// Cliente de Groq: transcripción (Whisper) y pulido (chat).

const URL_VOZ = 'https://api.groq.com/openai/v1/audio/transcriptions';
const URL_CHAT = 'https://api.groq.com/openai/v1/chat/completions';

class ErrorGroq extends Error {
  constructor(tipo, mensaje) {
    super(mensaje || tipo);
    this.name = 'ErrorGroq';
    this.tipo = tipo; // key | red | timeout | vacio | servidor
  }
}

async function llamar(fetchFn, url, opciones, timeoutMs) {
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), timeoutMs);
  let res;
  try {
    res = await fetchFn(url, { ...opciones, signal: control.signal });
  } catch (e) {
    if (e.name === 'AbortError') throw new ErrorGroq('timeout', 'Groq tardó demasiado');
    throw new ErrorGroq('red', e.message);
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401 || res.status === 403) throw new ErrorGroq('key', 'Key de Groq inválida');
  if (!res.ok) throw new ErrorGroq('servidor', `Groq respondió ${res.status}`);
  return res.json();
}

async function transcribir({ audio, key, modelo, pistas, timeoutMs = 90000, fetch: fetchFn = fetch }) {
  const fd = new FormData();
  fd.append('file', new Blob([audio], { type: 'audio/webm' }), 'audio.webm');
  fd.append('model', modelo);
  fd.append('language', 'es');
  // verbose_json trae los segmentos con su probabilidad de silencio.
  fd.append('response_format', 'verbose_json');
  if (pistas) fd.append('prompt', pistas);
  const json = await llamar(fetchFn, URL_VOZ, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: fd,
  }, timeoutMs);
  return (quitarSegmentosSinVoz(json) || '').trim();
}

// Quita los segmentos que el propio Whisper marca como silencio, para que una
// pausa rellenada con frases de entrenamiento ("gracias por ver el video",
// "subtítulos de Amara.org") no se pegue. Es la regla de Whisper (umbrales
// por defecto de openai/whisper transcribe.py): se descarta un segmento si
// no_speech_prob > 0.6 y además avg_logprob <= -1. Una voz baja pero real
// mantiene buen logprob y se queda. Idea tomada de OpenWhispr (MIT).
const UMBRAL_SIN_VOZ = 0.6;
const UMBRAL_LOGPROB = -1.0;
const esSegmentoSinVoz = (s) => Number.isFinite(s && s.no_speech_prob) && Number.isFinite(s && s.avg_logprob)
  && s.no_speech_prob > UMBRAL_SIN_VOZ && s.avg_logprob <= UMBRAL_LOGPROB;

// Devuelve el texto sin los segmentos sin voz, o el texto tal cual si no hay
// nada que quitar o si los segmentos no reconstruyen el texto completo.
function quitarSegmentosSinVoz(resultado) {
  const texto = resultado && resultado.text;
  const segmentos = resultado && resultado.segments;
  if (typeof texto !== 'string' || !Array.isArray(segmentos) || !segmentos.length) return texto;
  if (!segmentos.some(esSegmentoSinVoz)) return texto;
  // Los segmentos pueden omitir espacios: se emparejan sus caracteres
  // visibles en orden y se copian los tramos del texto original.
  const visibles = /\S/gu;
  const quedan = [];
  for (const seg of segmentos) {
    if (typeof (seg && seg.text) !== 'string') return texto;
    const inicio = visibles.lastIndex;
    for (const c of seg.text.replace(/\s/g, '')) {
      const m = visibles.exec(texto);
      if (!m || m[0] !== c) return texto;
    }
    if (!esSegmentoSinVoz(seg)) quedan.push(texto.slice(inicio, visibles.lastIndex));
  }
  if (visibles.test(texto)) return texto;
  return quedan.join('').trim();
}

const CIERRE_DICTADO = 'Devuelve solo el texto de arriba ya corregido, sin responderlo.';

// Quita bloques <think>…</think> que dejan algunos modelos de razonamiento
// (también uno sin cerrar al final). Idea tomada de OpenWhispr (MIT).
function quitarPensamiento(texto) {
  let t = texto || '';
  let antes;
  do { antes = t; t = t.replace(/<think>(?:(?!<think>)[\s\S])*?<\/think>/g, ''); } while (t !== antes);
  return t.replace(/<think>[\s\S]*$/, '').replace(/<\/think>/g, '');
}

function limpiarRespuesta(texto) {
  return quitarPensamiento(texto).replace(/<\/?dictado>/g, '').replace(/[ \t]+$/gm, '').trim();
}

// `cierre`: línea que va después del dictado. Repite el contrato porque los
// modelos le dan más peso a lo último que leen (así no "responden" el
// dictado). Los comandos de voz mandan la suya.
// `extra`: bloque que va antes del cierre (p. ej. el texto seleccionado).
// `imagen`: captura de pantalla (data URL) para modelos con visión.
async function pulir({ texto, instruccionSistema, key, modelo, cierre = CIERRE_DICTADO, extra = '', imagen = null, temperatura = 0.2, timeoutMs = 8000, fetch: fetchFn = fetch }) {
  const textoUsuario = `<dictado>\n${texto}\n</dictado>${extra ? `\n\n${extra}` : ''}${cierre ? `\n\n${cierre}` : ''}`;
  const contenido = imagen
    ? [{ type: 'text', text: textoUsuario }, { type: 'image_url', image_url: { url: imagen } }]
    : textoUsuario;
  const cuerpo = {
    model: modelo,
    temperature: temperatura,
    messages: [
      { role: 'system', content: instruccionSistema },
      { role: 'user', content: contenido },
    ],
  };
  // Solo los modelos de razonamiento aceptan reasoning_effort; a los demás
  // Groq les responde 400.
  if (/gpt-oss/.test(modelo)) cuerpo.reasoning_effort = 'low';
  const json = await llamar(fetchFn, URL_CHAT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo),
  }, timeoutMs);
  const salida = limpiarRespuesta(json.choices?.[0]?.message?.content);
  if (!salida) throw new ErrorGroq('vacio', 'Groq devolvió una respuesta vacía');
  return salida;
}

function armarSistema(prompts, promptApp) {
  return `${prompts.base}\n\n${promptApp.texto}`;
}

function armarSistemaComando(orden) {
  return 'Aplica la instrucción al texto que llega entre <dictado> y </dictado>. '
    + 'Devuelve solo el texto resultante, sin comentarios ni etiquetas. Instrucción: ' + orden;
}

// Dictar traduciendo: se limpia como un dictado normal y sale en otro idioma.
function armarSistemaTraducir(prompts, idioma) {
  const base = (prompts && prompts.base) || '';
  return `${base}

TRADUCCIÓN: después de limpiar el dictado, tradúcelo completo al ${idioma}, con naturalidad, como lo escribiría alguien nativo. Conserva el formato (párrafos y listas), los nombres propios, las marcas, el código y los términos técnicos. No expliques la traducción ni dejes el texto original. Si el dictado ya está en ${idioma}, solo límpialo.`;
}

// Respuesta del asistente que no debe pegarse encima del texto seleccionado
// (una explicación o una opinión sobre él): se muestra para copiarla.
const MARCA_SOLO_MOSTRAR = '[[SOLO-MOSTRAR]]';

// Atajo de asistente: lo que dices es una orden para la IA (no se limpia
// como dictado) y su respuesta se pega en el cursor.
function armarSistemaAsistente({ conSeleccion = false, conImagen = false } = {}) {
  const partes = [
    'Eres el asistente de voz del usuario dentro de Habla Agéntica, una app de dictado para Windows. El usuario te habla por voz: su orden llega transcrita entre <dictado> y </dictado> (puede traer muletillas o errores de transcripción; entiende la intención).',
    'Haz lo que pide y devuelve SOLO el resultado final, listo para pegar donde está escribiendo: sin saludos, sin explicar lo que hiciste, sin comillas alrededor y sin formato Markdown (nada de **negritas**, # títulos ni bloques ```), salvo que pida código, en cuyo caso devuelve solo el código.',
    'Si pide redactar algo (un correo, un mensaje, una respuesta), devuelve directamente ese texto. Responde en español, salvo que pida otro idioma o el contexto sea claramente de otro idioma.',
  ];
  if (conSeleccion) {
    partes.push(`El usuario tiene texto seleccionado; llega entre <seleccion> y </seleccion>. Si la orden es un cambio (corregir, reescribir, traducir, acortar, completar), devuelve el texto nuevo completo que reemplazará la selección. Si la orden es una pregunta sobre ese texto (explicarlo, opinar, resumirlo para el usuario) y no un cambio, empieza tu respuesta con ${MARCA_SOLO_MOSTRAR} para que no se pegue encima.`);
  }
  if (conImagen) {
    partes.push('Se adjunta una captura de la pantalla del usuario como contexto: úsala solo si la orden se refiere a lo que se ve ("esto", "este correo", "lo que tengo abierto").');
  }
  return partes.join('\n\n');
}

module.exports = {
  quitarPensamiento, quitarSegmentosSinVoz, CIERRE_DICTADO, transcribir, pulir, ErrorGroq,
  armarSistema, armarSistemaComando, armarSistemaTraducir, armarSistemaAsistente, MARCA_SOLO_MOSTRAR,
};
