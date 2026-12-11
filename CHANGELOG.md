# Cambios

## 0.4.0

**Dos atajos nuevos (opcionales, se eligen en Ajustes → Atajos).**
- **Dictar y pegar traducido:** hablas en español y se pega en inglés (o portugués, francés, italiano o alemán; se elige en Ajustes).
- **Asistente:** lo que dices es una orden para la IA ("escribe un correo para pedir el viernes libre") y su respuesta se pega donde estás escribiendo. Con texto seleccionado lo cambia según lo que pidas; si preguntas *sobre* ese texto ("¿qué quiere decir esto?"), la respuesta sale en la tarjeta de Copiar en vez de pegarse encima. Opcional: mandar una captura de pantalla para que entienda "responde este correo".

**Modo local más rápido sin tarjeta gráfica: Parakeet.** Nuevo paquete en **Ajustes → Modo local** con el modelo Parakeet de NVIDIA (entiende español) sobre sherpa-onnx. Menos de un segundo por dictado en CPU (0,9 s para 8 s de audio, medido en un i7 de 13.ª generación), contra unos 3 s del paquete ligero de Whisper. Es el recomendado si no tienes NVIDIA. Descarga 496 MB, todo verificado con huella SHA-256.

**Pulido local (sin internet).** Nueva tarjeta en Ajustes para instalar un modelo de IA pequeño (Qwen3 4B, licencia Apache 2.0) que corre en tu computador con llama.cpp. Se usa cuando no hay key de Groq o no hay conexión, o siempre si activas **Pulir siempre en este computador**: así el texto tampoco sale de tu PC. Con tarjeta gráfica (NVIDIA, AMD o Intel, por Vulkan) o solo con el procesador (unos 2 a 4 segundos por dictado en un i7).

**El texto cae donde empezaste a dictar.** Si cambias de ventana mientras se procesa el dictado, la app vuelve a la ventana original antes de pegar.

**Menos frases inventadas.** La transcripción en la nube quita los tramos que el propio Whisper marca como silencio, así que "gracias por ver el video" y similares ya no se pegan aunque aparezcan al final de un dictado real. Y el pulido repite la instrucción al final del mensaje, para que la IA no *responda* lo que dictaste.

**Terminales.** En Windows Terminal, PowerShell, cmd, Alacritty, WezTerm, mintty y otras, se pega con Ctrl+Shift+V.

**Un espacio después de pegar**, para que el siguiente dictado no quede pegado al anterior (no se agrega a snippets, en terminales ni al reemplazar una selección). Se apaga en Ajustes.

**No se pierde el audio si la app se cierra.** Mientras grabas, el audio se va guardando en un respaldo; si la app se cierra o se cuelga a mitad de un dictado, al volver a abrirla queda en el Historial como **Recuperado** para reintentarlo.

**El micrófono se reabre al volver de suspensión** o al desbloquear el equipo (con "Micrófono siempre listo" a veces quedaba entregando silencio).

**Elige dónde va la pastilla en Ajustes → Pastilla**, además de arrastrándola.

Varias de estas ideas vienen de [OpenWhispr](https://github.com/OpenWhispr/openwhispr) (MIT).

**La pastilla tiene tres lugares fijos.** Abajo, a la izquierda o a la derecha, siempre centrada en ese borde. Arrástrala y suéltala: si la sueltas cerca de un costado va a ese lado (vertical); si no, abajo. Ya no se guarda en coordenadas: si cambias de pantalla o de resolución vuelve a ubicarse sola y no se puede perder fuera de la pantalla. Quien la tenía perdida la verá otra vez abajo al centro.

**Si no hay dónde pegar, te deja copiarlo.** Si dictas sin un campo de texto activo (por ejemplo, con el escritorio enfocado), aparece una tarjeta junto a la pastilla con el texto y un botón **Copiar**. Ante la duda la app pega como siempre; la tarjeta solo sale cuando está claro que no hay campo.

**El sonido de las demás apps ya no se corta del todo, y los tonos siempre se oyen.** Mientras dictas, la app solo toca el sonido de las otras apps, una por una (como el mezclador de volumen de Windows); nunca el suyo ni la salida completa del equipo. Así los tonos de empezar, terminar, cancelar y manos libres suenan siempre y al instante. Por defecto **baja el volumen de las demás apps al 15 %** en lugar de silenciarlas; en **Ajustes → Comportamiento** puedes elegir silenciarlas por completo o no tocarlas. Si una app ya estaba silenciada, se respeta; si cambias su volumen mientras dictas, no se pisa. Si algo falla y queda una app sin su sonido sin grabación en curso, se le devuelve sola a los dos segundos, y también al cerrar la app.

**Si la app se cierra a la fuerza, no deja apps calladas.** Windows recuerda el volumen de cada app (incluso al reabrirla), así que un cierre a mitad de un dictado podía dejarlas bajas o mudas para siempre. Ahora la app anota en disco lo que bajó y, al volver a abrirse, se lo devuelve a esas apps por el nombre del programa.

**Panel renovado.** Nueva tipografía (Geist, incluida en la app para que funcione sin internet), íconos de línea en lugar de símbolos de texto, colores más sobrios y una tarjeta en Inicio que muestra los atajos de dictar y de comando como teclas. El saludo cambia según la hora. La pastilla y la tarjeta de Copiar usan la misma letra.

**Arreglos.**
- Los botones ✕ y ✓ de la pastilla responden al clic aunque Windows no le entregue el clic a la ventana (se reconocen también desde el gancho global del mouse). Antes había que usar Esc.
- Con la pastilla a la derecha, los botones salían al revés que a la izquierda (✓ arriba, ✕ abajo), y era fácil cancelar un dictado queriendo terminarlo. Ahora ✕ queda siempre arriba y ✓ abajo, en los dos lados.

## 0.3.0

**Modo local: transcribir sin internet.**
- Nuevo ajuste **Transcripción** con tres opciones: en la nube (Groq, como siempre), en este computador, o automático (nube y, si no hay internet o Groq falla, local).
- El motor es whisper.cpp 1.9.2 con modelos de Whisper. Se instala desde **Ajustes → Modo local** con un paquete *Rápido* (tarjeta NVIDIA, 1,2 GB, menos de medio segundo por dictado medido en una RTX 4050) o *Ligero* (cualquier computador, 198 MB, unos 3 segundos). La app recomienda uno según tu equipo.
- Todo lo que se descarga se verifica con una huella SHA-256 fija en la app, y las direcciones apuntan a versiones inmutables. Si no coincide, no se usa.
- El motor queda cargado en segundo plano para que cada dictado sea inmediato, y se libera tras 30 minutos sin usarse. Si la app se cierra a la fuerza, al volver a abrirla se cierra el servidor que quedó huérfano.
- Sin key de Groq, o con **Pulir el texto con la IA de Groq** apagado, el texto se pega tal como sale de la transcripción (con tu diccionario). Los comandos de voz sobre texto seleccionado siguen necesitando Groq.
- Cada dictado del Historial indica si se hizo en local.

**Arreglos.**
- Ajustes podía dibujarse doble (y dejar marcada una sola de dos opciones) si se pedía abrir la pantalla dos veces seguidas. Las navegaciones ahora se hacen una tras otra.
- La barra lateral ya no dice "Falta la key de Groq" cuando usas solo el modo local.

## 0.2.0

**Se actualiza sola.** Desde esta versión la app busca versiones nuevas en GitHub, las descarga en segundo plano y avisa para reiniciar. También hay un botón en Ajustes → Actualizaciones. Quien tenga la 0.1.0 debe instalar la 0.2.0 a mano una vez; de ahí en adelante se actualiza sola.

**Aprende de tus correcciones.**
- Si después de pegar corriges una palabra en el mismo campo, la app lo nota y la agrega al diccionario (aparece marcada como "Aprendida"). Lee el texto del campo durante un minuto con UI Automation de Windows; no lo guarda, no lo envía a ningún lado y no mira campos de contraseña. Se puede apagar en Ajustes.
- La palabra correcta entra enseguida. El reemplazo automático de "mal → bien" solo entra cuando la misma corrección se repite, para que un cambio suelto no dañe una palabra común.
- Nuevo botón **Corregir** en el Historial: editas el dictado y la app aprende de la diferencia.
- Las palabras del diccionario con reemplazo ahora le llegan a Whisper escritas como deben quedar.

**Atajos.**
- Se puede usar una sola tecla como atajo (Ctrl derecho, Insert, Bloq Despl o Pausa). Fn no se puede usar: Windows no la ve, la procesa el teclado por dentro.
- AltGr + Shift ya no corta la grabación. Windows reporta AltGr como Ctrl izquierdo + Alt derecho, y ese Ctrl falso a veces aparecía como "suelto".
- Si presionas otra tecla mientras mantienes el atajo (por ejemplo Ctrl derecho + C), se cancela en silencio: era un atajo normal, no un dictado.

**Más rápido.**
- **Micrófono siempre listo** (Ajustes): el micrófono queda abierto entre dictados y la grabación empieza al instante. Solo graba mientras usas el atajo. Si usas audífonos Bluetooth, apágalo.
- Cada dictado guarda cuánto tardó la voz, el pulido y el pegado (⏱ en el Historial) para saber dónde está la demora.

**Mejor texto.**
- Las listas salen con viñetas ("anótame leche, huevos, pan, café") y los pasos u órdenes con números.
- Los dictados largos se separan en párrafos cortos.
- Quien no había editado el prompt base recibe las reglas nuevas solo; quien lo editó conserva el suyo.

**Arreglos.**
- Suena un tono al cancelar. Los tonos de terminar y cancelar ahora suenan después de devolver el audio del sistema; antes a veces no se oían.
- La pastilla ya no se corre hacia abajo al arrastrarla en pantallas con escala distinta de 100 %.

## 0.1.0

Primera versión: dictado por voz con Groq, historial, diccionario y snippets, estilos por app, comandos de voz, importación desde Wispr Flow y estadísticas.
