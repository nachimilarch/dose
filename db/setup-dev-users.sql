-- DEV ONLY. In production use strong passwords and restrict the host to your app server.
-- platform app user: can only touch the platform database
CREATE DATABASE IF NOT EXISTS cipher_platform CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'cipher_platform_app'@'%' IDENTIFIED BY 'platformdev';
GRANT SELECT, INSERT, UPDATE, DELETE ON cipher_platform.* TO 'cipher_platform_app'@'%';

-- provisioner: creates company databases/users and runs migrations (never used for normal requests)
CREATE USER IF NOT EXISTS 'cipher_provisioner'@'%' IDENTIFIED BY 'provisionerdev';
GRANT ALL PRIVILEGES ON *.* TO 'cipher_provisioner'@'%' WITH GRANT OPTION;
FLUSH PRIVILEGES;
