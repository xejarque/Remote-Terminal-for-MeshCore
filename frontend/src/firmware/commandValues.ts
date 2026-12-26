import type { FirmwareCommand } from './api';

/** Split the value a node reports into one input value per parameter. */
export function toParamValues(command: FirmwareCommand, value: string): Record<string, string> {
  const params = command.params;
  if (params.length === 0) return {};
  // How the node says there is nothing, or hides a secret: never to be written back.
  if (/^(\((none|set|not set)\)|No extra SF configured)$/.test(value.trim())) {
    return Object.fromEntries(params.map((param) => [param.key, '']));
  }
  if (params.length === 1) {
    const [param] = params;
    if (param.type === 'toggle') {
      const word = value
        .trim()
        .split(/[\s,(]/)[0]
        .toLowerCase();
      return { [param.key]: word === 'on' || word === '1' ? 'on' : word ? 'off' : '' };
    }
    if (param.type === 'int' || param.type === 'number') {
      // Units and notes follow the number: "10.0%", "3200 mV", "1 (sound+vib)".
      return { [param.key]: /^-?\d+(\.\d+)?/.exec(value.trim())?.[0] ?? '' };
    }
    if (param.type === 'choice') {
      return { [param.key]: value.trim().split(/[\s(]/)[0] };
    }
    return { [param.key]: value };
  }
  const parts = value.split(',').map((part) => part.trim());
  return Object.fromEntries(params.map((param, i) => [param.key, parts[i] ?? '']));
}

/** A command line's template turned into the text to suggest in the console. */
export function suggestionsFor(commands: FirmwareCommand[]): string[] {
  const lines = new Set<string>();
  for (const command of commands) {
    if (command.read) lines.add(command.read);
    if (command.write) lines.add(command.write.split('{')[0].trim());
  }
  return [...lines].sort();
}
