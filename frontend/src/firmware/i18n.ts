import { useCallback, useSyncExternalStore } from 'react';

/**
 * Spanish and English strings for the firmware features of this fork. The rest of
 * the app is English only, so this stays a small dictionary and no dependency.
 */
export type Lang = 'es' | 'en';

const STORAGE_KEY = 'remoteterm-firmware-lang';
const listeners = new Set<() => void>();

export function getLang(): Lang {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'es' || stored === 'en') return stored;
  } catch {
    // Storage may be unavailable; use the default.
  }
  return 'es';
}

export function setLang(lang: Lang) {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Not persisted; the listeners still update for this session.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const STRINGS = {
  language: ['Idioma', 'Language'],
  noCli: [
    'Esta radio no tiene consola local de firmware. Hace falta un companion con protocolo 14 o posterior (ZephtaCore) o un nodo Meshtacore.',
    'This radio has no local firmware console. It needs a companion on protocol 14 or later (ZephtaCore) or a Meshtacore node.',
  ],
  loading: ['Cargando…', 'Loading…'],
  read: ['Leer', 'Read'],
  readAll: ['Leer valores', 'Read values'],
  apply: ['Aplicar', 'Apply'],
  run: ['Ejecutar', 'Run'],
  view: ['Ver', 'View'],
  add: ['Añadir', 'Add'],
  remove: ['Quitar', 'Remove'],
  refresh: ['Actualizar', 'Refresh'],
  settings: ['Ajustes', 'Settings'],
  console: ['Consola', 'Console'],
  consoleEmpty: [
    'Escribe un comando. «help» muestra la ayuda del nodo.',
    'Type a command. "help" shows the node help.',
  ],
  confirmDanger: [
    'Este comando puede dejar el nodo inaccesible o borrar datos. ¿Ejecutarlo?',
    'This command can leave the node unreachable or erase data. Run it?',
  ],
  applied: ['Aplicado', 'Applied'],
  failed: ['El nodo ha respondido con un error', 'The node replied with an error'],
  search: ['Buscar comando', 'Search commands'],
  mtChannels: ['Canales Meshtastic', 'Meshtastic channels'],
  mtChannelsHelp: [
    'Los canales y sus claves viven en la radio. Quitar un canal borra su clave del nodo; el historial se conserva aquí.',
    'Channels and keys live on the radio. Removing a channel deletes its key from the node; the history is kept here.',
  ],
  mtNone: ['No hay canales Meshtastic.', 'No Meshtastic channels.'],
  mtName: ['Nombre (máx. 11)', 'Name (max 11)'],
  mtKey: ['Clave base64 (vacía = la pública)', 'Base64 key (empty = the public one)'],
  mtDefaultKey: ['clave pública', 'public key'],
  mtOwnKey: ['clave propia', 'own key'],
  mtConfirmRemove: [
    '¿Quitar el canal y borrar su clave del nodo?',
    'Remove the channel and delete its key from the node?',
  ],
  mtTrace: ['Traceroute Meshtastic', 'Meshtastic traceroute'],
  mtTraceResult: ['Ver la ruta', 'Show the route'],
  unsaved: ['Cambios sin guardar', 'Unsaved changes'],
  saveNode: ['Guardar en el nodo', 'Save on the node'],
  rawTunnel: ['Activar el túnel MeshCore', 'Enable the MeshCore tunnel'],
  rawTunnelConfirm: [
    'El nodo enviará a RemoteTerm las tramas MeshCore que oiga (feed, mapa y visualizador). Cambia un ajuste del nodo y lo guarda. ¿Continuar?',
    'The node will send RemoteTerm the MeshCore frames it hears (feed, map and visualizer). This changes a node setting and saves it. Continue?',
  ],
  panelsMissing: [
    'Para ver los paneles de ajustes, arranca el servidor con MESHCORE_MESHTACORE_WEB_DIR apuntando a la carpeta custom_builder_web de tu copia de Meshtacore.',
    'To show the settings panels, start the server with MESHCORE_MESHTACORE_WEB_DIR pointing at the custom_builder_web folder of your Meshtacore checkout.',
  ],
  clearList: ['Vaciar', 'Clear'],
  openSettings: ['Abrir ajustes', 'Open settings'],
  notZephtaCore: ['Este nodo no es ZephtaCore', 'This node is not ZephtaCore'],
  remoteAdmin: ['Administración remota', 'Remote administration'],
  remoteNode: ['Un nodo', 'One node'],
  remoteGroup: ['Grupo', 'Group'],
  remoteCommand: ['Comando, p. ej. CONFIG', 'Command, e.g. CONFIG'],
  remoteConfirm: [
    'Se enviará a ese nodo por la malla.',
    'It will be sent to that node over the mesh.',
  ],
  groupConfirm: [
    'Lo ejecutarán TODOS los nodos del grupo que lo oigan. No se puede saber de antemano cuántos son.',
    'EVERY node of the group that hears it will run it. There is no way to know in advance how many.',
  ],
  waitingReply: [
    'Esperando respuesta (puede tardar un minuto)…',
    'Waiting for a reply (up to a minute)…',
  ],
  bbsMessage: ['mensaje', 'message'],
  bbsMessages: ['mensajes', 'messages'],
  bbsHome: ['Inicio', 'Home'],
  bbsPlayMenu: ['Juegos', 'Play'],
  bbsBack: ['Volver', 'Back'],
  bbsRetry: ['Reintentar', 'Retry'],
  bbsReading: ['Leyendo…', 'Reading…'],
  bbsSending: ['Enviando…', 'Sending…'],
  bbsCancel: ['Cancelar', 'Cancel'],
  bbsPages: ['Páginas', 'Pages'],
  bbsText: ['Mensaje', 'Message'],
  bbsStation: ['Estación', 'Station'],
  bbsSignal: ['Señal', 'Signal'],
  bbsBattery: ['Batería', 'Battery'],
  bbsUnread: ['Correo sin leer', 'Unread mail'],
  bbsShared: ['Compartido con otras BBS', 'Shared with other BBSs'],
  bbsLatest: ['Buscar lo último', 'Look for the latest'],
  bbsLatestHelp: ['Una consulta corta por tablón', 'One short request per board'],
  bbsCommunity: ['Comunidad', 'Community'],
  bbsWallHelp: ['Lee el muro y firma en él', 'Read the wall and sign it'],
  bbsPollHelp: ['Vota y mira cómo va', 'Vote and see how it goes'],
  bbsRoomHelp: ['El chat de la sala de este nodo', 'The chat room of this node'],
  bbsDirectoryHelp: ['Quién usa esta BBS', 'Who uses this BBS'],
  bbsProfileHelp: [
    'Tu alias, biografía, idioma y avisos',
    'Your handle, bio, language and notices',
  ],
  bbsPinned: ['Fijado', 'Pinned'],
  bbsOpenBoard: ['Abrir el tablón', 'Open the board'],
  bbsWriteMail: ['Escribir correo', 'Write mail'],
  bbsInbox: ['Bandeja de entrada', 'Inbox'],
  bbsNew: ['Nuevo', 'New'],
  bbsFrom: ['De', 'From'],
  bbsWeather: ['El tiempo', 'Weather'],
  bbsTemperature: ['Temperatura', 'Temperature'],
  bbsHumidity: ['Humedad', 'Humidity'],
  bbsWind: ['Viento', 'Wind'],
  bbsRain: ['Lluvia', 'Rain'],
  bbsSolar: ['Propagación', 'Propagation'],
  bbsHeadlines: ['Titulares', 'Headlines'],
  bbsSignWall: ['Firmar en el muro', 'Sign the wall'],
  bbsRoomClosed: ['Esta sala pide contraseña para leer.', 'This room asks for a password to read.'],
  bbsHeardRoomsAsk: ['Preguntar qué salas oye', 'Ask which rooms it hears'],
  bbsReplyLanguageHelp: [
    'En qué idioma te contesta la BBS. El de esta pantalla se cambia en Aspecto.',
    'The language the BBS answers in. The one of this screen is under Appearance.',
  ],
  bbsNotifyHelp: [
    'Un aviso por radio cuando te llega correo o te toca jugar.',
    'A radio notice when mail arrives or it is your turn.',
  ],
  bbsNewGame: ['Nueva partida', 'New game'],
  bbsWaiting: ['espera', 'waiting'],
  bbsRankingHelp: ['Elige una clasificación para pedirla.', 'Pick a ranking to ask for it.'],
  bbsTypeMove: ['O escribe la jugada', 'Or type the move'],
  bbsDeleteLetter: ['Borrar letra', 'Delete letter'],
  bbsWordleHelp: [
    'Adivina la palabra de cinco letras en seis intentos.',
    'Guess the five-letter word in six tries.',
  ],
  bbsHangmanHelp: [
    'Adivina la palabra letra a letra antes de quedarte sin vidas.',
    'Guess the word letter by letter before you run out of lives.',
  ],
  bbsBlackjackHelp: [
    'Acércate a 21 más que el crupier, sin pasarte.',
    'Get closer to 21 than the dealer without going over.',
  ],
  bbsTriviaHelp: [
    'Una pregunta de radio con tres respuestas.',
    'A radio question with three answers.',
  ],
  bbsYouPlay: ['Tú', 'You'],
  bbsPickFile: ['Elegir archivo', 'Choose a file'],
  bbsNoRoute: ['sin ruta', 'no route'],
  bbsDirect: ['directo', 'direct'],
  bbsHop: ['salto', 'hop'],
  bbsHopsLower: ['saltos', 'hops'],
  bbsHeard: ['Oída hace', 'Heard ago:'],
  bbsDialing: ['Llamando', 'Calling'],
  bbsDialingAdvert: [
    'Enviamos nuestro anuncio, porque la BBS solo contesta a quien ha oído.',
    'Sending our advert first, as the BBS only answers nodes it has heard.',
  ],
  bbsDialingWait: ['Esperando a que conteste', 'Waiting for its answer'],
  bbsPrivate: ['BBS privada', 'Private BBS'],
  bbsAppearance: ['Aspecto', 'Appearance'],
  bbsTheme: ['Elige pantalla', 'Choose a screen'],
  bbsScreen: ['Pantalla', 'Screen'],
  bbsCrt: ['Efecto de tubo CRT', 'CRT effect'],
  bbsCrtHelp: ['Líneas de barrido y brillo', 'Scanlines and glow'],
  bbsSmooth: ['Letra lisa', 'Smooth font'],
  bbsSmoothHelp: [
    'Cambia la letra de píxeles por la del sistema',
    'The system font instead of the pixel one',
  ],
  bbsKeys1: ['1-5 secciones · Esc volver', '1-5 sections · Esc back'],
  bbsKeys2: ['R actualizar · T tema', 'R refresh · T theme'],
  bbsChoose: ['Elige una BBS', 'Choose a BBS'],
  bbsShowAll: ['Mostrar todos los nodos', 'Show every node'],
  bbsPassword: ['Contraseña de la BBS', 'BBS password'],
  bbsLogin: ['Iniciar sesión', 'Log in'],
  bbsBoards: ['Tablones', 'Boards'],
  bbsMail: ['Correo', 'Mail'],
  bbsDirectory: ['Directorio', 'Directory'],
  bbsBulletins: ['Boletines', 'Bulletins'],
  bbsNews: ['Noticias', 'News'],
  bbsWall: ['Muro', 'Wall'],
  bbsGames: ['Partidas', 'Games'],
  bbsSend: ['Enviar', 'Send'],
  bbsSent: ['Enviado', 'Sent'],
  bbsNewPost: ['Nuevo mensaje', 'New post'],
  bbsRecipient: ['Destinatario', 'Recipient'],
  bbsConfirmDelete: ['¿Borrar este correo?', 'Delete this mail?'],
  bbsPoll: ['Encuesta', 'Poll'],
  bbsChess: ['Ajedrez', 'Chess'],
  bbsCheckers: ['Damas', 'Draughts'],
  bbsYourTurn: ['Te toca', 'Your turn'],
  bbsMove: ['Jugar', 'Move'],
  bbsResign: ['Rendirse', 'Resign'],
  bbsNone: [
    'Todavía no se ha oído ninguna BBS. Aparece aquí cuando la radio recibe su anuncio, con un nombre que contiene «BBS». Si la tuya tiene otro nombre, marca «Mostrar todos los nodos».',
    'No BBS has been heard yet. One shows up here when the radio receives its advert, with a name that contains "BBS". If yours has another name, tick "Show every node".',
  ],
  bbsConnectHelp: [
    'Al entrar, tu radio envía antes un anuncio: la BBS solo contesta a nodos que ha oído.',
    'On connecting, your radio first sends an advert: the BBS only answers nodes it has heard.',
  ],
  bbsHangUp: ['Colgar', 'Hang up'],
  bbsEmpty: ['No hay nada aquí.', 'Nothing here.'],
  bbsPrevious: ['Página anterior', 'Previous page'],
  bbsNext: ['Página siguiente', 'Next page'],
  bbsWhatsNew: ['Novedades', "What's new"],
  bbsReply: ['Responder', 'Reply'],
  bbsConfirmDeletePost: ['¿Borrar tu publicación?', 'Delete your post?'],
  bbsNoPoll: ['No hay ninguna encuesta.', 'There is no poll.'],
  bbsVoted: ['Voto enviado', 'Vote sent'],
  bbsOldData: ['dato antiguo', 'old data'],
  bbsRoom: ['Sala', 'Room'],
  bbsRoomOff: ['Este nodo no tiene una sala abierta.', 'This node has no open room.'],
  bbsRoomPassword: ['Contraseña de la sala', 'Room password'],
  bbsHeardRooms: ['Salas que oye', 'Rooms it hears'],
  bbsDoors: ['Minijuegos', 'Mini games'],
  bbsWordle: ['Wordle', 'Wordle'],
  bbsHangman: ['Ahorcado', 'Hangman'],
  bbsBlackjack: ['Blackjack', 'Blackjack'],
  bbsTrivia: ['Trivia', 'Trivia'],
  bbsPlay: ['Nueva partida', 'New game'],
  bbsLives: ['Vidas', 'Lives'],
  bbsYou: ['Tú', 'You'],
  bbsDealer: ['Crupier', 'Dealer'],
  bbsHit: ['Otra carta', 'Hit'],
  bbsStand: ['Plantarse', 'Stand'],
  bbsRanking: ['Clasificación', 'Ranking'],
  bbsFiles: ['Archivos', 'Files'],
  bbsUpload: ['Subir archivo', 'Upload file'],
  bbsDownload: ['Guardar', 'Save'],
  bbsFileTitle: ['Título (opcional)', 'Title (optional)'],
  bbsFileHelp: [
    'Texto ANSI, BMP de 24 bits o WAV PCM, hasta 4 KB.',
    'ANSI text, 24-bit BMP or PCM WAV, up to 4 KB.',
  ],
  bbsFileSize: ['El archivo debe tener entre 1 y 4096 bytes.', 'The file must be 1 to 4096 bytes.'],
  bbsFileKind: [
    'Elige texto ANSI (.ans, .txt), un BMP de 24 bits sin compresión o un WAV PCM.',
    'Pick ANSI text (.ans, .txt), an uncompressed 24-bit BMP or a PCM WAV.',
  ],
  bbsNoPreview: ['No se puede previsualizar.', 'No preview available.'],
  bbsConfirmDeleteFile: ['¿Borrar este archivo de la BBS?', 'Delete this file from the BBS?'],
  bbsProfile: ['Tu perfil', 'Your profile'],
  bbsHandle: ['Tu alias', 'Your handle'],
  bbsNewHandle: ['Nuevo alias', 'New handle'],
  bbsBio: ['Biografía (vacía la borra)', 'Bio (empty clears it)'],
  bbsReplyLanguage: ['Idioma de la BBS', 'BBS language'],
  bbsNotify: ['Avisos de la BBS', 'BBS notices'],
  bbsOn: ['Activar', 'Turn on'],
  bbsOff: ['Desactivar', 'Turn off'],
  bbsNeighbors: ['Vecinos', 'Neighbors'],
  bbsHops: ['Saltos', 'Hops'],
  bbsUptime: ['Activo', 'Uptime'],
  bbsPendingTurns: ['Partidas en tu turno', 'Games on your turn'],
  bbsOpponentHelp: ['Rival: «bot» o un alias', 'Opponent: "bot" or a handle'],
  bbsSide: ['Tu color', 'Your side'],
  bbsWhite: ['Blancas', 'White'],
  bbsBlack: ['Negras', 'Black'],
  bbsBoard: ['Tablero', 'Board'],
  bbsWaitRival: ['Esperando al rival', 'Waiting for the opponent'],
  bbsCheck: ['¡Jaque! Defiende a tu rey', 'Check! Defend your king'],
  bbsWon: ['Has ganado', 'You won'],
  bbsLost: ['Has perdido', 'You lost'],
  bbsDraw: ['Tablas', 'Draw'],
  bbsFinished: ['terminada', 'finished'],
  bbsConfirmResign: ['¿Rendirte en esta partida?', 'Resign this game?'],
  backups: ['Copia de seguridad', 'Backup'],
  backupHelp: [
    'Exporta los ajustes del nodo, compáralos con un fichero y restaura solo lo que marques. Las regiones y la identidad del nodo se restauran con el flasher de ZephtaCore.',
    'Export the node settings, compare them with a file and restore only what you tick. Regions and the node identity are restored with the ZephtaCore flasher.',
  ],
  backupSecrets: [
    'Incluir secretos (contraseñas y clave privada)',
    'Include secrets (passwords and private key)',
  ],
  backupSecretsWarning: [
    'El fichero permitirá suplantar y administrar el nodo. ¿Exportar con secretos?',
    'The file will let anyone impersonate and administer the node. Export with secrets?',
  ],
  backupNoKey: [
    'La copia no incluye la clave privada. En el nodo local requiere MESHCORE_ENABLE_LOCAL_PRIVATE_KEY_EXPORT=true; un nodo remoto no la entrega.',
    'The backup lacks the private key. The local node needs MESHCORE_ENABLE_LOCAL_PRIVATE_KEY_EXPORT=true; a remote node never gives it.',
  ],
  backupExport: ['Exportar', 'Export'],
  backupCompare: ['Comparar con un fichero', 'Compare with a file'],
  backupSame: ['El nodo coincide con el fichero.', 'The node matches the file.'],
  backupRestore: ['Restaurar lo marcado', 'Restore ticked'],
  backupConfirmRestore: [
    'Se cambiarán ajustes del nodo, incluidos los de radio si los has marcado. ¿Restaurar?',
    'Node settings will change, radio ones included if ticked. Restore?',
  ],
  updatesCheck: [
    'Consultar en GitHub si hay firmware publicado',
    'Check GitHub for published firmware',
  ],
  updatesCurrent: [
    'Tu nodo tiene la última versión publicada.',
    'Your node runs the latest published version.',
  ],
  updatesPublished: ['Última versión publicada:', 'Latest published version:'],
  updatesFlasher: ['Abrir el flasher', 'Open the flasher'],
  instances: ['Otras instancias', 'Other instances'],
  instancesHelp: [
    'Un servidor RemoteTerm por radio. Añádelos aquí para saltar entre ellos desde la barra superior. La lista se guarda en este navegador.',
    'One RemoteTerm server per radio. Add them here to jump between them from the top bar. The list is kept in this browser.',
  ],
  instanceName: ['Nombre', 'Name'],
  meshtasticContact: ['Contacto Meshtastic', 'Meshtastic contact'],
  meshtasticChannel: ['Canal Meshtastic', 'Meshtastic channel'],
  meshcoreChannel: ['Canal MeshCore', 'MeshCore channel'],
  allNetworks: ['Todas', 'All'],
  group_meshtastic: ['Meshtastic', 'Meshtastic'],
  group_meshcore: ['MeshCore y servicios', 'MeshCore and services'],
  group_radio: ['Radio y CAD', 'Radio and CAD'],
  group_mesh: ['Repetición y anuncios', 'Relaying and adverts'],
  group_identity: ['Identidad', 'Identity'],
  group_clock: ['Reloj', 'Clock'],
  group_gps: ['GPS', 'GPS'],
  group_board: ['Placa y energía', 'Board and power'],
  group_ble_wifi: ['Bluetooth y WiFi', 'Bluetooth and WiFi'],
  group_security: ['Seguridad', 'Security'],
  group_regions: ['Regiones', 'Regions'],
  group_requests: ['Filtro de peticiones', 'Request filter'],
  group_diagnostics: ['Diagnóstico', 'Diagnostics'],
  group_system: ['Sistema', 'System'],
} as const satisfies Record<string, readonly [string, string]>;

export type StringKey = keyof typeof STRINGS;

export function translate(lang: Lang, key: StringKey): string {
  return STRINGS[key][lang === 'es' ? 0 : 1];
}

export function isStringKey(key: string): key is StringKey {
  return key in STRINGS;
}

export function useLang() {
  const lang = useSyncExternalStore(subscribe, getLang, getLang);
  const t = useCallback((key: StringKey) => translate(lang, key), [lang]);
  return { lang, t };
}
