import { redactString, redactValue } from './redactor';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogSink {
  write(line: string): void;
}

export class SafeLogger {
  readonly lines: string[] = [];

  constructor(
    private readonly scope: string,
    private readonly sink: LogSink = { write: (l) => process.stderr.write(`${l}\n`) },
    private readonly keepInMemory = true,
  ) {}

  child(scope: string): SafeLogger {
    const c = new SafeLogger(`${this.scope}:${scope}`, this.sink, false);
    return c.withParentBuffer(this);
  }

  private parent?: SafeLogger;
  private withParentBuffer(parent: SafeLogger): this {
    this.parent = parent;
    return this;
  }

  log(level: LogLevel, message: string, meta?: unknown): void {
    const safeMessage = redactString(message);
    const safeMeta = meta === undefined ? '' : ` ${JSON.stringify(redactValue(meta))}`;
    const line = `${new Date().toISOString()} ${level.toUpperCase()} [${this.scope}] ${safeMessage}${safeMeta}`;
    this.sink.write(line);
    if (this.keepInMemory) {
      this.lines.push(line);
      if (this.lines.length > 2000) this.lines.shift();
    }
    this.parent?.record(line);
  }

  private record(line: string): void {
    if (this.keepInMemory) this.lines.push(line);
  }

  debug(message: string, meta?: unknown): void {
    this.log('debug', message, meta);
  }
  info(message: string, meta?: unknown): void {
    this.log('info', message, meta);
  }
  warn(message: string, meta?: unknown): void {
    this.log('warn', message, meta);
  }
  error(message: string, meta?: unknown): void {
    this.log('error', message, meta);
  }
}
