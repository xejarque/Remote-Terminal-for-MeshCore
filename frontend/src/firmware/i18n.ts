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
    // Storage may be unavailable; fall back to the browser language.
  }
  return /^(es|ca|gl|eu)/i.test(globalThis.navigator?.language ?? '') ? 'es' : 'en';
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
  bbsChoose: ['Elige una BBS', 'Choose a BBS'],
  bbsConnect: ['Entrar', 'Connect'],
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
  bbsNewMail: ['Texto del correo', 'Mail text'],
  bbsRecipient: ['Destinatario', 'Recipient'],
  bbsConfirmDelete: ['¿Borrar este correo?', 'Delete this mail?'],
  bbsPoll: ['Encuesta', 'Poll'],
  bbsOpponent: ['Rival', 'Opponent'],
  bbsNewChess: ['Nueva de ajedrez', 'New chess game'],
  bbsNewCheckers: ['Nueva de damas', 'New draughts game'],
  bbsChess: ['Ajedrez', 'Chess'],
  bbsCheckers: ['Damas', 'Draughts'],
  bbsYourTurn: ['Te toca', 'Your turn'],
  bbsMove: ['Jugar', 'Move'],
  bbsResign: ['Rendirse', 'Resign'],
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
