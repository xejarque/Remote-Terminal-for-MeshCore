/** BBS protocol lines pushed by the server, which never stores them. */
export interface BbsLine {
  public_key: string;
  line: string;
}

const listeners = new Set<(line: BbsLine) => void>();

export function publishBbsLine(line: BbsLine) {
  listeners.forEach((listener) => listener(line));
}

export function subscribeBbsLines(listener: (line: BbsLine) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
