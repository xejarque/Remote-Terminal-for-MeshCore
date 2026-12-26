# ZephtaCore y Meshtacore en RemoteTerm

Lo que añade este fork al RemoteTerm original. Con cualquier radio, también un
companion MeshCore estándar, por defecto [se conservan sus canales y
contactos](#usar-la-radio-también-desde-otros-clientes). El firmware detectado y
sus capacidades se publican en `GET /api/health` (`radio_firmware`).

> En una placa real solo se ha probado un companion ZephtaCore (T1000-E) por USB.
> Meshtacore, la BBS y la administración remota solo se han probado con tests y
> radios simuladas.

## Conectar

| Nodo | Cómo se conecta |
|---|---|
| ZephtaCore (companion) | Igual que MeshCore: serie, TCP o BLE |
| Meshtacore | Protocolo Meshtastic: serie, TCP (puerto 4403) o BLE |

| Variable | Valores | Para qué |
|---|---|---|
| `MESHCORE_RADIO_PROTOCOL` | `auto` (por defecto), `meshcore`, `meshtastic` | Con `auto`, por serie prueba MeshCore y después Meshtastic; por TCP usa Meshtastic si el puerto es 4403. Por BLE hay que indicar `meshtastic`. |
| `MESHCORE_MESHTACORE_WEB_DIR` | ruta a `meshtacore-firmware/custom_builder_web` | Muestra los paneles de ajustes y la referencia de comandos de Meshtacore. No se copian a este repositorio. |

```bash
# Meshtacore por WiFi/Ethernet
MESHCORE_TCP_HOST=192.168.1.50 MESHCORE_TCP_PORT=4403 \
MESHCORE_MESHTACORE_WEB_DIR=../meshtacore-firmware/custom_builder_web \
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
```

BLE suele admitir un solo cliente: con el móvil conectado, usa USB o TCP.

## Usar la radio también desde otros clientes

El RemoteTerm original gestiona la radio por completo: al conectar guarda canales
y contactos en su base de datos, **vacía los canales de la radio** y decide qué
contactos quedan en ella. Así no tiene el límite de 40 canales del nodo, pero la
app del móvil deja de encontrar lo que tenía.

Este fork, por defecto (`MESHCORE_KEEP_RADIO_STATE=true`), deja a la radio lo
suyo:

- No se vacía ningún canal ni se borran o recargan contactos en bloque.
- Al enviar se usa el slot del canal; si no está en la radio, uno vacío. Nunca se
  sobrescribe; si no queda ninguno, el envío falla.
- Los canales que creas o borras aquí se crean o borran en la radio. Los de
  Meshtastic siguen con `mt.channel.add` y `mt.channel.remove`.
- Borrar un contacto aquí lo borra también de la radio, como siempre.

Con `MESHCORE_KEEP_RADIO_STATE=false` vuelve la gestión completa del original.
`MESHCORE_LOAD_WITH_AUTOEVICT` solo tiene efecto en ese caso.

Lo que sigue sin compartirse es el **historial**: la radio entrega cada mensaje
pendiente al primer cliente que lo pide, así que lo que lea RemoteTerm no llegará
después al móvil, y al revés. Además, los canales que añadas, muevas o
quites desde otro cliente aparecen aquí en el repaso de cada hora o al volver a
conectar; los contactos, al volver a conectar.

## ZephtaCore

- Los canales `#mt-*` y los contactos `(MT)` del nodo se importan y **nunca se
  vacían, reescriben ni retiran**. Los canales Meshtastic se dan de alta y de baja
  en *Settings → Firmware*, no desde la lista de canales.
- *Settings → Firmware*: consola local, ajustes con su valor actual, canales
  Meshtastic y copia de seguridad. Requiere companion v14 o posterior.
- Los repetidores y salas remotos con ZephtaCore tienen sus ajustes en el panel
  del repetidor, tras iniciar sesión.
- Los comandos peligrosos piden confirmación.

## Meshtacore

- Canales `MC:*` y Meshtastic, directos con ACK y contactos de las dos redes.
- El feed de paquetes, el mapa y el visualizador de la parte MeshCore necesitan el
  túnel JRAW. Se activa desde *Settings → Firmware*; cambia un ajuste del nodo.
- *Settings → Firmware*: consola `/mtcl` y `/mcl`, paneles, `VAULT DIFF` y
  `SAVE`. Los cambios sin `SAVE` se pierden al reiniciar el nodo.
- Administración de otros nodos y grupos con `/mtc-device` y `/mtc-group`.

## BBS

*BBS* en la sección *Tools* de la barra lateral (`#bbs`) abre una BBS de
ZephtaCore. Ofrece los contactos cuyo nombre contiene la palabra `BBS` o `ZBBS` y no
elige ninguno solo. El repetidor que aloja la BBS es otro contacto y no contesta.

Tiene el aspecto de `zephbbs-app`: su letra, sus siete temas y sus tableros. El icono
de pantalla cambia el tema, el efecto CRT, la letra y el idioma; de fábrica, Fósforo con
letra lisa, sin CRT y en español. Con teclado: `1` a `5`
cambian de sección, `R` actualiza, `T` cambia de tema y `Esc` vuelve.

| Sección | Qué permite |
|---|---|
| Tablones | Leer, publicar, borrar lo tuyo y *Novedades* de todos los tablones |
| Correo | Leer, responder, enviar y borrar |
| Boletines, Noticias, Directorio | Consultar |
| Muro | Leer, escribir y votar la encuesta |
| Sala | Leer y escribir en la sala del nodo, y ver las que oye |
| Partidas | Ajedrez y damas contra el bot u otra persona, tocando el tablero |
| Minijuegos | Wordle, ahorcado, blackjack, trivia y el ranking |
| Archivos | ANSI, BMP y WAV de hasta 4 KB, si el firmware incluye archivos |
| Tu perfil | Alias, biografía, idioma y avisos |
| Señal | Batería, SNR, RSSI, vecinos y tiempo activo del nodo |

- Al entrar, la radio envía un anuncio (a la malla si la BBS no es vecina directa):
  una BBS no contesta a quien no ha oído desde que arrancó.
- Cada sección se lee al abrirla y después solo con *Actualizar*, para no ocupar la radio.
  Contra el bot, el tablero vuelve a mirar solo unas pocas veces hasta ver su jugada.
- Publicar, enviar, jugar y borrar no se reintentan. Si falta la confirmación,
  comprueba si llegó antes de repetir.
- Borrar publicaciones ajenas como SysOp no se puede desde esta vista.
- Las líneas del protocolo no se guardan ni llegan al chat, a los bots, a MQTT ni
  a las notificaciones.

El cliente es `bbs-core` (MIT), copiado en `frontend/src/firmware/bbs/core`. Se
actualiza con:

```bash
scripts/firmware/sync_bbs_core.sh ../zephbbs-app
```

## Copias de seguridad (ZephtaCore)

Exporta, compara y restaura solo lo que marques, en el nodo local o en uno remoto.
Usa el formato `zephtacore-node-backup` v1: aquí se leen las copias del flasher
web; el flasher solo lee las de aquí si son de un repetidor o sala y llevan la
clave privada (exportación con secretos del nodo local).

- Contraseñas y clave privada quedan fuera salvo que las pidas. La clave privada
  del nodo local requiere además `MESHCORE_ENABLE_LOCAL_PRIVATE_KEY_EXPORT=true`,
  igual que el resto de RemoteTerm; con esa opción apagada, la consola tampoco la
  muestra.
- Las regiones y la identidad del nodo no se restauran desde aquí: usa el flasher.
- Por radio es lento (un comando por ajuste) y el nodo remoto no entrega su clave
  privada.

## Aviso de firmware

En *Settings → Firmware* se puede activar la consulta a GitHub Releases. Está
desactivada por defecto, la hace el navegador y no envía datos del nodo.

## Varias radios

Cada instancia de RemoteTerm maneja una radio. Levanta una por radio, cada una con
su puerto HTTP y su base de datos, y añade las demás en *Settings → Firmware →
Otras instancias*. El selector aparece en la barra superior.

Hay un ejemplo en `docker-compose.two-radios.example.yml`. Sin Docker:

```bash
MESHCORE_SERIAL_PORT=/dev/ttyUSB0 MESHCORE_DATABASE_PATH=data/zephtacore.db \
uv run uvicorn app.main:app --port 8000

MESHCORE_TCP_HOST=192.168.1.50 MESHCORE_TCP_PORT=4403 \
MESHCORE_DATABASE_PATH=data/meshtacore.db \
uv run uvicorn app.main:app --port 8001
```

El estado del otro servidor sale como desconocido (⚪) si pide autenticación o si
abres esta interfaz por HTTPS y la otra es HTTP.

## Mantenimiento

El código propio está en `app/ztc/`, `app/meshtacore/` y
`frontend/src/firmware/` para que integrar cambios de upstream sea fácil. El
catálogo de comandos de ZephtaCore se regenera con:

```bash
node scripts/firmware/sync_catalogs.mjs ../ZephtaCore
```
