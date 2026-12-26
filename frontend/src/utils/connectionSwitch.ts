/**
 * Set while this tab is changing the radio connection, so the expected drop of
 * the old link is not reported as a failure.
 */
let switching = false;

export function setSwitchingConnection(value: boolean): void {
  switching = value;
}

export function isSwitchingConnection(): boolean {
  return switching;
}
