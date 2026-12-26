#!/usr/bin/env node
/**
 * Regenerate app/ztc/catalog.json.
 *
 *   node scripts/firmware/sync_catalogs.mjs ../ZephtaCore
 *
 * The extension commands (mt.*, mc.*, zc.*) and their Spanish/English help come
 * from ZephtaCore's web command reference (MIT, ZephCore contributors). The
 * common CLI commands and all typing and risk metadata are declared here, after
 * ZephtaCore's docs/CLI_commands.md.
 */
import { writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const zephtacore = resolve(process.argv[2] ?? '../ZephtaCore');
globalThis.window = {};
await import(pathToFileURL(resolve(zephtacore, 'custom_builder_web/js/commands-db.js')).href);
const source = globalThis.window.ZEPHTACORE_COMMANDS;

const BOTH = ['companion', 'repeater'];
const C = ['companion'];
const R = ['repeater'];

const toggle = (key = 'value') => ({ key, type: 'toggle' });
const choice = (key, options) => ({ key, type: 'choice', options: options.split('|') });
const int = (key, min, max) => ({ key, type: 'int', min, max });
const num = (key, min, max) => ({ key, type: 'number', min, max });
const text = (key = 'value', extra = {}) => ({ key, type: 'text', ...extra });
const secretText = (key = 'value') => text(key, { secret: true });

const t = (es, en) => ({ es, en });
const out = new Map();

function add(entry) {
  out.set(entry.id, {
    params: [],
    risk: 'read',
    secret: false,
    roles: BOTH,
    read: null,
    write: null,
    ...entry,
  });
}

/** A value read with `get key` and changed with `set key value`. */
function setting(group, key, param, title, { risk = 'change', roles = BOTH, secret = false, help } = {}) {
  add({
    id: key,
    group,
    kind: 'setting',
    read: `get ${key}`,
    write: `set ${key} {${param.key}}`,
    params: [param],
    risk,
    roles,
    secret,
    title,
    help: help ?? title,
  });
}

function report(group, command, title, roles = BOTH) {
  add({ id: command, group, kind: 'report', read: command, title, help: title, roles });
}

function action(group, command, title, { risk = 'change', roles = BOTH, params = [], id, secret = false } = {}) {
  const template = [command, ...params.map((p) => `{${p.key}}`)].join(' ');
  add({ id: id ?? command, group, kind: 'action', write: template, params, risk, roles, secret, title, help: title });
}

// ---------------------------------------------------------------- common CLI
report('system', 'ver', t('Versión del firmware', 'Firmware version'));
report('system', 'board', t('Placa', 'Board'));
report('system', 'power', t('Alimentación', 'Power sources'));
report('system', 'help', t('Ayuda', 'Help'));
report('system', 'zc.info', t('Resumen del nodo', 'Node summary'));
action('system', 'reboot', t('Reiniciar', 'Reboot'), { risk: 'danger' });
action('system', 'poweroff', t('Apagar', 'Power off'), { risk: 'danger' });
action('system', 'start dfu', t('Entrar en DFU', 'Enter DFU'), { risk: 'danger' });
action('system', 'start ota', t('Activar OTA', 'Start OTA'), { risk: 'danger' });
action('system', 'stop ota', t('Cerrar OTA', 'Stop OTA'));
action('system', 'erase', t('Borrado de fábrica', 'Factory erase'), { risk: 'danger' });

report('clock', 'clock', t('Hora del nodo', 'Node time'));
action('clock', 'time', t('Poner hora (epoch)', 'Set time (epoch)'), {
  params: [int('epoch', 1700000000, 4102444800)],
});
action('clock', 'clkreboot', t('Restablecer hora y reiniciar', 'Reset clock and reboot'), { risk: 'danger' });
setting('clock', 'meshtimesync', toggle(), t('Hora por la malla', 'Mesh time sync'));
setting('clock', 'tz.offset', num('value', -12, 14), t('Zona horaria', 'Time zone offset'));

setting('identity', 'name', text('value', { maxBytes: 31 }), t('Nombre del nodo', 'Node name'));
setting('identity', 'lat', num('value', -90, 90), t('Latitud', 'Latitude'));
setting('identity', 'lon', num('value', -180, 180), t('Longitud', 'Longitude'));
report('identity', 'get public.key', t('Clave pública', 'Public key'));
setting('identity', 'owner.info', text('value', { maxBytes: 120 }), t('Datos del propietario', 'Owner info'));
setting('identity', 'prv.key', secretText(), t('Clave privada', 'Private key'), { risk: 'danger', secret: true });
action('identity', 'advert', t('Anunciarse (flood)', 'Send flood advert'));
action('identity', 'advert.zerohop', t('Anunciarse (vecinos)', 'Send zero-hop advert'));
setting('identity', 'advert.loc', choice('value', 'none|share|prefs'), t('Posición en anuncios', 'Position in adverts'));

add({
  id: 'radio',
  group: 'radio',
  kind: 'setting',
  read: 'get radio',
  write: 'set radio {freq},{bw},{sf},{cr}',
  params: [
    num('freq', 150, 2500),
    choice('bw', '7.8|10.4|15.6|20.8|31.25|41.7|62.5|125|250|500'),
    int('sf', 5, 12),
    int('cr', 5, 8),
  ],
  risk: 'danger',
  title: t('Parámetros de radio', 'Radio parameters'),
  help: t('Frecuencia, ancho de banda, SF y CR. Un valor distinto al de la red deja el nodo aislado.',
    'Frequency, bandwidth, SF and CR. Values unlike the network leave the node isolated.'),
});
setting('radio', 'tx', int('value', -9, 30), t('Potencia TX (dBm)', 'TX power (dBm)'), { risk: 'danger' });
setting('radio', 'dutycycle', int('value', 10, 100), t('Duty cycle (%)', 'Duty cycle (%)'));
setting('radio', 'af', num('value', 0, 9), t('Factor de aire', 'Airtime factor'));
setting('radio', 'txdelay', text(), t('Retardo TX', 'TX delay'));
setting('radio', 'rxdelay', text(), t('Retardo RX', 'RX delay'));
setting('radio', 'direct.txdelay', text(), t('Retardo TX directo', 'Direct TX delay'));
setting('radio', 'path.hash.mode', int('value', 0, 2), t('Ancho del hash de ruta', 'Path hash mode'));
setting('radio', 'multi.acks', int('value', 0, 1), t('ACK múltiples', 'Multiple ACKs'));
setting('radio', 'loop.detect', text(), t('Detección de bucles', 'Loop detection'));
setting('radio', 'twin.guard', choice('value', 'on|off|default'), t('Filtro de copias dañadas', 'Twin guard'));
setting('radio', 'radio.rxgain', toggle(), t('Ganancia RX', 'RX boosted gain'));
setting('radio', 'radio.fem.rxgain', toggle(), t('Ganancia RX del FEM', 'FEM RX gain'));
setting('radio', 'rxduty', toggle(), t('Escucha por ciclos', 'RX duty cycle'));
setting('radio', 'agc.reset.interval', int('value', 0, 3600000), t('Reinicio del AGC (ms)', 'AGC reset (ms)'));
setting('radio', 'int.thresh', text(), t('Umbral de interferencia', 'Interference threshold'));
setting('radio', 'extra.sf', text(), t('SF adicionales', 'Extra SF'));
report('radio', 'get freqerr', t('Error de frecuencia', 'Frequency error'));
report('radio', 'get cad', t('Estado del CAD', 'CAD status'));
setting('radio', 'cad.auto', toggle(), t('CAD automático', 'Adaptive CAD'));
setting('radio', 'cad.offset', int('value', -8, 12), t('Desplazamiento CAD', 'CAD offset'));
setting('radio', 'cad.ceiling', int('value', 5, 59), t('Espera máxima CAD (s)', 'CAD ceiling (s)'));
setting('radio', 'cad.busycap', int('value', 0, 100), t('Límite de falsos ocupados (%)', 'CAD busy cap (%)'));
report('radio', 'get cad.stats', t('Estadísticas CAD', 'CAD statistics'));
report('radio', 'get lbt.stats', t('Estadísticas LBT', 'LBT statistics'));

setting('mesh', 'repeat', toggle(), t('Repetir MeshCore', 'Repeat MeshCore'));
setting('mesh', 'flood.max', int('value', 0, 64), t('Saltos máximos flood', 'Max flood hops'), { roles: R });
setting('mesh', 'flood.max.unscoped', int('value', 0, 64), t('Saltos máximos sin región', 'Max unscoped hops'), { roles: R });
setting('mesh', 'flood.max.advert', int('value', 0, 64), t('Saltos máximos de anuncios', 'Max advert hops'), { roles: R });
setting('mesh', 'advert.interval', int('value', 0, 100000), t('Anuncio a vecinos (min)', 'Zero-hop advert (min)'), { roles: R });
setting('mesh', 'flood.advert.interval', int('value', 0, 1000), t('Anuncio flood (h)', 'Flood advert (h)'), { roles: R });

report('gps', 'gps', t('Estado del GPS', 'GPS status'));
report('gps', 'get gps', t('Detalle del GPS', 'GPS details'));
report('gps', 'gps diag', t('Diagnóstico del receptor', 'Receiver liveness'));
report('gps', 'gps fix', t('Última posición', 'Last fix'));
action('gps', 'gps on', t('Encender GPS', 'GPS on'));
action('gps', 'gps off', t('Apagar GPS', 'GPS off'));
action('gps', 'gps once', t('Una posición ahora', 'Fix now'));
action('gps', 'gps sync', t('Sincronizar hora por GPS', 'Sync time from GPS'));
action('gps', 'gps setloc', t('Guardar posición actual', 'Store current position'));
setting('gps', 'gps duty', int('value', 0, 604800), t('Intervalo de posición (s)', 'Fix interval (s)'));
setting('gps', 'gps standby', int('value', 0, 604800), t('Umbral de reposo (s)', 'Standby threshold (s)'));

setting('board', 'leds', toggle(), t('LED', 'LEDs'));
setting('board', 'leds.radio', choice('value', 'tx|rx|all|off'), t('LED de radio', 'Radio LED'));
setting('board', 'leds.hb', choice('value', 'hb|unread|all|off'), t('LED de estado', 'Heartbeat LED'));
setting('board', 'leds.brightness', int('value', 0, 100), t('Brillo LED', 'LED brightness'));
setting('board', 'buzzer', int('value', 0, 3), t('Zumbador', 'Buzzer'));
setting('board', 'display.rotate', toggle(), t('Girar pantalla', 'Rotate display'));
setting('board', 'input.rotate', toggle(), t('Girar controles', 'Rotate input'));
setting('board', 'adc.multiplier', num('value', 0, 100), t('Calibración de batería', 'Battery calibration'));
setting('board', 'v.contact', toggle(), t('Contacto de avisos', 'Device notice contact'), { roles: C });
setting('board', 'v.batteryalert', text(), t('Aviso de batería (mV)', 'Battery alert (mV)'), { roles: C });
setting('board', 'autoshutdown', int('value', 0, 4200), t('Apagado por batería (mV)', 'Auto shutdown (mV)'), { risk: 'danger' });
report('board', 'get bootloader.ver', t('Versión del bootloader', 'Bootloader version'));
report('board', 'get pwrmgt.bootreason', t('Motivo del arranque', 'Boot reason'));
report('board', 'get mem', t('Memoria', 'Memory'));
report('board', 'get dc.restarts', t('Reinicios', 'Restarts'));

setting('ble_wifi', 'ble.name', text('value', { maxBytes: 31 }), t('Nombre Bluetooth', 'Bluetooth name'), { roles: C });
setting('ble_wifi', 'wifi.ssid', text('value', { maxBytes: 32 }), t('Red WiFi', 'WiFi network'), { roles: C });
setting('ble_wifi', 'wifi.pwd', secretText(), t('Contraseña WiFi', 'WiFi password'), { roles: C, secret: true });
setting('ble_wifi', 'wifi.enabled', int('value', 0, 1), t('WiFi activado', 'WiFi enabled'), { roles: C });
report('ble_wifi', 'get wifi.status', t('Estado WiFi', 'WiFi status'), C);
report('ble_wifi', 'get wifi.ip', t('Dirección IP', 'IP address'), C);
action('ble_wifi', 'set wifi.clear', t('Olvidar WiFi', 'Forget WiFi'), { roles: C });

report('diagnostics', 'stats-core', t('Estadísticas del núcleo', 'Core stats'));
report('diagnostics', 'stats-radio', t('Estadísticas de radio', 'Radio stats'));
report('diagnostics', 'stats-packets', t('Estadísticas de paquetes', 'Packet stats'));
action('diagnostics', 'clear stats', t('Borrar estadísticas', 'Clear stats'));
report('diagnostics', 'neighbors', t('Vecinos', 'Neighbors'), R);
action('diagnostics', 'discover.neighbors', t('Buscar vecinos', 'Discover neighbors'), { roles: R });
action('diagnostics', 'log start', t('Iniciar registro', 'Start packet log'), { roles: R });
action('diagnostics', 'log stop', t('Parar registro', 'Stop packet log'), { roles: R });
action('diagnostics', 'log erase', t('Borrar registro', 'Erase packet log'), { roles: R });

setting('security', 'guest.password', secretText(), t('Contraseña de invitado', 'Guest password'), { roles: R, secret: true });
setting('security', 'ro.password', secretText(), t('Contraseña de solo lectura', 'Read-only password'), { roles: R, secret: true });
action('security', 'password', t('Contraseña de administrador', 'Admin password'), {
  roles: R, risk: 'danger', params: [secretText('password')], secret: true,
});
report('security', 'get acl', t('Lista de accesos', 'Access list'), R);
action('security', 'setperm', t('Dar permisos', 'Set permissions'), {
  roles: R, risk: 'danger', params: [text('perms'), text('pubkey')],
});
report('regions', 'region', t('Mapa de regiones', 'Region map'), R);
action('regions', 'region put', t('Crear región', 'Create region'), { roles: R, params: [text('name')] });
action('regions', 'region remove', t('Borrar región', 'Remove region'), { roles: R, risk: 'danger', params: [text('name')] });
action('regions', 'region allowf', t('Permitir flood', 'Allow flood'), { roles: R, params: [text('name')] });
action('regions', 'region denyf', t('Denegar flood', 'Deny flood'), { roles: R, params: [text('name')] });
action('regions', 'region default', t('Región por defecto', 'Default region'), { roles: R, params: [text('name')] });
action('regions', 'region save', t('Guardar regiones', 'Save regions'), { roles: R });
report('requests', 'filter', t('Filtro de peticiones', 'Request filter'), R);
report('requests', 'filter dead', t('Pares sin respuesta', 'Dead pairs'), R);
action('requests', 'filter on', t('Activar filtro', 'Enable filter'), { roles: R });
action('requests', 'filter off', t('Desactivar filtro', 'Disable filter'), { roles: R });

// ---------------------------------------------------------- extension commands
const REPEATER_ONLY = /^(mc\.(room|bbs|fw|regions|hopstats|relays)|mt\.(fw|hopstats|relays|telemetry)|zc\.rescue)/;
const COMPANION_ONLY = /^(mt\.channel\.(add|remove)|zc\.autoshutdown)$/;
const DANGER = /(\.reset$|\.password$|feed\.psk$|reboot|^mt\.enable$)/;
const SECRET = /(password|psk|^mt\.channel(\.add)?$)/;
const GROUPS = { meshtastic: 'meshtastic', meshcore: 'meshcore', diagnostico: 'diagnostics', sistema: 'system' };

function typedParams(entry) {
  const spec = (entry.params || '').trim();
  if (!spec) return [];
  if (/^on\|off(\|1\|0)?$/.test(spec)) return [toggle()];
  const range = /^<?(\d+)-(\d+)>?$/.exec(spec);
  if (range) return [int('value', Number(range[1]), Number(range[2]))];
  if (/^[a-z_0-9]+(\|[a-z_0-9]+)+$/i.test(spec)) return [choice('value', spec)];
  const optional = spec.startsWith('[') || entry.type === 'report';
  return [text('value', { hint: spec, ...(optional ? { optional: true } : {}), ...(SECRET.test(entry.name) ? { secret: true } : {}) })];
}

const OVERRIDES = {
  'mt.role': [choice('value', 'client_mute|client|client_base|router|router_late|repeater')],
  'mt.fw.drop': [choice('rule', 'text|position|nodeinfo|telemetry|traceroute|other'), toggle()],
  'mc.fw.drop': [choice('rule', 'advert|request|text|group|ack|path|trace'), toggle()],
  'mt.channel.add': [text('name', { maxBytes: 11 }), secretText('key')],
  'mt.channel.remove': [text('name', { maxBytes: 11 })],
  'mt.neighbors': [text('value', { optional: true })],
  'mc.neighbors': [text('value', { optional: true })],
};

for (const entry of source) {
  const id = entry.name;
  if (out.has(id)) continue;
  const kind = entry.type === 'setting' ? 'setting' : entry.type === 'action' || entry.type === 'set' ? 'action' : 'report';
  let params = OVERRIDES[id] ?? typedParams(entry);
  if (id === 'mt.channel.add') params = [params[0], { ...params[1], optional: true }];
  const placeholders = params.map((p) => `{${p.key}}`).join(' ');
  const invocation = entry.type === 'get' && entry.example?.startsWith('get ') ? `get ${id}` : id;
  add({
    id,
    group: GROUPS[entry.category] ?? entry.category,
    kind,
    read: kind === 'action' ? null : invocation,
    write: kind === 'report' ? null : [id, placeholders].filter(Boolean).join(' '),
    params: kind === 'report' ? [] : params,
    risk: kind === 'report' ? 'read' : DANGER.test(id) ? 'danger' : 'change',
    secret: SECRET.test(id),
    roles: REPEATER_ONLY.test(id) ? R : COMPANION_ONLY.test(id) ? C : BOTH,
    title: t(id, id),
    help: t(entry.desc ?? '', entry.descEn ?? entry.desc ?? ''),
  });
}

const target = resolve(dirname(fileURLToPath(import.meta.url)), '../../app/ztc/catalog.json');
const commands = [...out.values()];
writeFileSync(target, JSON.stringify({ firmware: 'zephtacore', commands }, null, 1) + '\n');
console.log(`${commands.length} commands -> ${target}`);
