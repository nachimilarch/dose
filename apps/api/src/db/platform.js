import mysql from 'mysql2/promise';
import { config } from '../config.js';
import { dbServer } from './server.js';

export const platform = mysql.createPool({
  ...dbServer,
  user: config.PLATFORM_DB_USER,
  password: config.PLATFORM_DB_PASSWORD,
  database: config.PLATFORM_DB_NAME,
  connectionLimit: 10,
  dateStrings: true,
  charset: 'utf8mb4',
});

/** Short-lived connection for CREATE DATABASE / USER / GRANT and running tenant migrations. */
export async function provisionerConnection(database) {
  return mysql.createConnection({
    ...dbServer,
    user: config.PROVISIONER_USER,
    password: config.PROVISIONER_PASSWORD,
    database,
    multipleStatements: true,
    charset: 'utf8mb4',
  });
}
