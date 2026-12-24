import type { Logger } from 'pino';

/**
 * An error nobody caught leaves the process in an unknown state: it goes to the log, where secrets are removed (Node
 * would print it as it is), then the process stops and systemd starts a new one.
 */
export function exitOnCrash(
  logger: Pick<Logger, 'fatal'>,
  target: Pick<NodeJS.Process, 'on'> = process,
  exit: (code: number) => void = (code) => process.exit(code),
): void {
  const crash = (what: string) => (err: unknown) => {
    logger.fatal({ err }, what);
    exit(1);
  };
  target.on('uncaughtException', crash('errore non gestito'));
  target.on('unhandledRejection', crash('promise non gestita'));
}
