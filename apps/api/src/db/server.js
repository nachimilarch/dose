import { config } from '../config.js';

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

// Where the database server is, for every connection the app opens.
// MySQL 8 logins (caching_sha2_password) need the server's public key unless the connection uses TLS, and mysql2
// refuses to fetch it by default because someone on the network could swap it. On this same machine there is no
// network in between, so it is allowed there only. A database on another host needs TLS.
export const dbServer = {
  host: config.PLATFORM_DB_HOST,
  port: config.PLATFORM_DB_PORT,
  ...(LOOPBACK.has(config.PLATFORM_DB_HOST) ? { allowPublicKeyRetrieval: true } : {}),
};
