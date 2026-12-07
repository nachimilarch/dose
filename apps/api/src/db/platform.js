import mysql from 'mysql2/promise';
import { config } from '../config.js';

export const platform = mysql.createPool({
  host: config.PLATFORM_DB_HOST,
  port: config.PLATFORM_DB_PORT,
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
    host: config.PLATFORM_DB_HOST,
    port: config.PLATFORM_DB_PORT,
    user: config.PROVISIONER_USER,
    password: config.PROVISIONER_PASSWORD,
    database,
    multipleStatements: true,
    charset: 'utf8mb4',
  });
}
