const LOCAL = ['localhost', '127.0.0.1', '::1', '[::1]'];

/**
 * For scripts that write test data: refuses a database that is not on this computer. The postgres driver also
 * takes the server from "?host=", which wins over the one in the address.
 */
export function assertLocalDatabase(url: string, script: string): void {
  const { hostname, searchParams } = new URL(url);
  const elsewhere = [hostname, ...searchParams.getAll('host')].find((h) => !LOCAL.includes(h));
  if (elsewhere !== undefined) {
    throw new Error(`${script} scrive solo su un database locale, non su ${elsewhere || 'un host non indicato'}.`);
  }
}
